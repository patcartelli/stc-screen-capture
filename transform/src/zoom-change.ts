import type { Anchors, SessionEvent } from "./types.js";
import type { Changes, ChangeFrame } from "./changes.js";
import type { ZoomWindow } from "./zoom.js";
import type { Rect } from "./spaces.js";
import { globalToCaptureUv } from "./spaces.js";
import { geometryAt } from "./display-geometry.js";
import { frameIndexAt } from "./time.js";
import { clampRectToFrame } from "./zoom-override.js";

/**
 * Auto-zoom stage 2 (STC-326): WHERE to zoom, once stage 1 (`zoom.ts`) has
 * already decided WHEN. `deriveZoomCrop` is the pure function the ticket
 * asks for — `(window, changes, anchors, frames) -> a crop in capture UV, or
 * null` — and it is the AUTOMATIC answer only: a manual override (STC-330,
 * `zoom-override.ts`) always wins over this, which is why `render.ts` calls
 * `resolvedCrop` first and falls back here only when a window has none.
 *
 * ## The change rules (STC-661)
 *
 * STC-319's deliverable, "the rules, as a list". A grid cell carries a crop
 * only if it passes all four, in this order. Each one names what it rejects,
 * and `zoom-change-rules.test.ts` holds a fixture per named case.
 *
 *   1. NOT CONTINUOUS. A cell changing for `AMBIENT_TIME_FRACTION` of the
 *      window's time is motion, not a reaction. Rejects: a video, a scroll, a
 *      spinner, an animated chart.
 *   2. MOSTLY NEAR A TRIGGER. At least `BURST_CONCENTRATION` of the cell's
 *      change falls between `BURST_LEAD_NS` before and `BURST_TRAIL_NS` after
 *      one. Rejects: a toast or badge that lands later, and the hover trail on
 *      the way to the click.
 *   3. MORE THAN CHANCE. That share beats the burst's own share of the
 *      window's time by `BURST_MARGIN`. Rejects: a blinking caret, a spinner
 *      too thin for rule 1, noise on a long merged window (STC-486).
 *   4. BIG ENOUGH TO MATTER. The cell's largest single-frame change near the
 *      trigger is at least `MIN_CELL_PEAK`, and at least `MIN_PEAK_RATIO` of
 *      the strongest passing cell's. Rejects: a clock tick or a stray pixel
 *      that happened to coincide. The crop is a bounding box, so without this
 *      ONE such cell in a far corner decided the whole framing.
 *
 * Rules 1 and 3 are measured in TIME, never in frames. ScreenCaptureKit
 * delivers a frame when the screen changes, plus about one hold frame a second
 * (`HoldFrameDecisions.swift`), so on a quiet screen nearly every frame in the
 * window belongs to the reaction itself. Counted in frames, a dialog fading in
 * was "active in 86% of the window" and thrown out as continuous.
 *
 * Rule 4 uses the PEAK, not the sum, so an animated reaction does not outweigh
 * an instant one by its number of frames.
 *
 * What the rules cannot tell apart: something unrelated and sizeable (a toast,
 * a badge) that lands inside the burst. By time and size it IS a reaction, and
 * often it really is one ("Saved"). It widens the crop; a manual override is
 * the answer. A hover highlight within `BURST_LEAD_NS` of the click is the
 * same case, but it sits beside the target.
 *
 * Every number is reasoned plus one real take (STC-405's Meet share), not
 * tuned. A Mac corrects them: `docs/STC-405-RUNBOOK.md`.
 *
 * ## Missing vs. uninformative vs. "don't zoom" are three different answers
 *
 * `changes` MISSING (no sidecar at all — true of every take today, since
 * the app does not write one yet) or UNINFORMATIVE (a
 * sidecar exists but has no frames covering this window — should not happen
 * in practice, but a document from a future build might cover only part of
 * a take) falls through to the cursor-clustering fallback the ticket names.
 * `changes` PRESENT and covering the window, but concluding nothing survives
 * (everything changed, nothing changed, or the union is barely tighter than
 * the full frame) is a TRUSTED "don't zoom" and returns null WITHOUT falling
 * back — the changes track had its say and its say was no.
 */

const MS = 1_000_000;

/**
 * The window around a trigger event that counts as "near" it, for deciding
 * whether a cell's change is event-triggered rather than ambient. Leans
 * forward: a field updating or a dropdown opening happens mostly AFTER the
 * click, with only a small allowance before it for a hover state that was
 * already settling, or clock slop between the event tap and the frame grid.
 */
export const BURST_LEAD_NS = 100 * MS;
export const BURST_TRAIL_NS = 600 * MS;

/** A cell counts as "active" in a frame once this much of it changed. Below the per-pixel `changes.threshold` question — this is about a TILE, not a pixel. */
export const CELL_ACTIVE_FRACTION = 0.05;

/**
 * A cell active for at least this fraction of the window's TIME is AMBIENT
 * — continuous motion (video playing, a page scrolling, an animation) rather
 * than a discrete reaction to the trigger — and is excluded regardless of how
 * much of its weight happens to fall in a burst window. This is what makes
 * "everything changes" (Music Network, a video) correctly decide not to zoom.
 */
export const AMBIENT_TIME_FRACTION = 0.8;

/**
 * The longest a single changed frame can stand for. A frame's change happened
 * since the frame before it, but after a still second that is one instant, not
 * a second of motion. Above any continuous source's frame interval (10 fps).
 */
export const MAX_FRAME_SPAN_NS = 100 * MS;

/**
 * A cell counts as event-triggered once at least this fraction of its total
 * change-weight across the window falls inside SOME trigger's burst window.
 * Genuine reaction-to-a-click change concentrates almost entirely in the
 * burst; diffuse/uncorrelated noise spread evenly across a ~2.8s window does
 * not clear this unless the burst happens to cover most of the window.
 */
export const BURST_CONCENTRATION = 0.5;

/**
 * A cell's share of change inside a burst interval must also exceed that
 * interval's share of the window's time by this much. Without it, a long
 * window — every moment within 600 ms of SOME click — makes ANY cell that ever
 * changed look concentrated (STC-486: 4 of 4 windows on a real Meet take).
 * Uniform noise scores ~0 on this margin; a reaction scores up to 1 minus the
 * interval's time share.
 */
export const BURST_MARGIN = 0.25;

/**
 * Rule 4's absolute floor: how much of a cell must change in one frame. On a
 * 64x36 grid over a 4K capture a cell is 60x60 px, so this is 18 px. A 2x32 px
 * caret (0.018) clears it; a couple of stray pixels do not.
 */
export const MIN_CELL_PEAK = 0.005;

/** Rule 4's relative floor: a cell must reach this fraction of the strongest passing cell's peak. Relative, so a faint reaction is still framed when it is the only one. */
export const MIN_PEAK_RATIO = 0.1;

/**
 * The union of surviving cells is treated as "no zoom" once its SHORTER axis
 * already covers this much of the full frame — the "barely tighter than the
 * full frame" floor the ticket names as its own outcome, distinct from (and
 * checked before) the 0.5/0.7 viewport clamp below. A crop whose tight axis
 * is still 85%+ of the frame does not read as a zoom, it reads as jitter.
 */
export const MIN_ZOOM_DELTA_FRACTION = 0.85;

/** The union bbox is padded by this fraction of its own size on every side before clamping, so a single discrete element (a field, a button) gets breathing room rather than a crop hugging its exact pixels. */
export const CROP_PAD_FRACTION = 0.2;

/**
 * The crop's width and height are clamped into this range of the full
 * frame to ONE shared value (STC-387, see `finishCrop`) — BRIEF.md's locked "0.5 / 0.7 of the visible viewport"
 * bound, carried over from the cursor-clustering design stage 2 supersedes.
 * A floor so a crop never reads as an uncomfortably tight zoom on a tiny
 * element; a ceiling so a crop that would barely differ from the full frame
 * is still capped rather than drawn at (say) 95%.
 */
export const VIEWPORT_MIN_FRACTION = 0.5;
export const VIEWPORT_MAX_FRACTION = 0.7;

/**
 * The dead zone a cursor-fallback cluster starts at, and the tolerance a
 * later point must clear before it grows the cluster — UV fraction of the
 * frame. A bare click (down and up at the same point, the common case) never
 * grows past this, so its cluster is exactly this size before padding.
 */
export const CURSOR_DEAD_ZONE_UV = 0.06;

/**
 * The three-tier floor/pad/clamp every candidate crop goes through, whether
 * it came from the change track or the cursor fallback — one place so the
 * two signals cannot silently apply different rules to the same numbers.
 *
 * Width and height are clamped to the SAME final value, not independently.
 * A UV rect's pixel aspect ratio is (uvWidth/uvHeight) times the frame's own
 * — so anything other than uvWidth === uvHeight is a crop whose proportions
 * differ from the frame's, and `compositor.ts` always stretches whatever
 * rect it is given to fill the full (frame-proportioned) output. A bare
 * click's dead zone and padding are symmetric, so this was invisible until a
 * real take's asymmetric cluster (a drag, or two clicks in different spots
 * merged into one window) produced a non-square UV rect and the picture
 * visibly squished. Using the LARGER of the two padded dimensions for both
 * axes keeps the bbox fully covered before the viewport clamp can still
 * crop it tighter, exactly as a single shared dimension already did.
 */
function finishCrop(bbox: Rect): Rect | null {
  if (Math.min(bbox.width, bbox.height) >= MIN_ZOOM_DELTA_FRACTION) return null;

  const padX = bbox.width * CROP_PAD_FRACTION;
  const padY = bbox.height * CROP_PAD_FRACTION;
  const padded: Rect = {
    x: bbox.x - padX, y: bbox.y - padY,
    width: bbox.width + 2 * padX, height: bbox.height + 2 * padY,
  };

  const cx = padded.x + padded.width / 2;
  const cy = padded.y + padded.height / 2;
  const size = Math.min(VIEWPORT_MAX_FRACTION,
    Math.max(VIEWPORT_MIN_FRACTION, Math.max(padded.width, padded.height)));
  const clamped: Rect = { x: cx - size / 2, y: cy - size / 2, width: size, height: size };

  return clampRectToFrame(clamped);
}

export type CellClass = "survivor" | "ambient" | "quiet" | "unconcentrated" | "faint";

/**
 * Why each grid cell was kept or dropped, for one window — the classifier
 * `deriveFromChanges` runs, exposed so STC-405's audit can say WHICH cells
 * carried a crop rather than only where it landed. Row-major, top-left
 * first, like `ChangeFrame.cells`.
 *
 *   ambient         active for most of the window's time (a video tile)
 *   quiet           nothing happened here
 *   unconcentrated  changed, but mostly away from the trigger events
 *   faint           passed those, but too small to steer the crop
 *   survivor        changed near a trigger, briefly and visibly: what frames the crop
 */
export function classifyCells(window: ZoomWindow, changes: Changes, framesInWindow: readonly ChangeFrame[]): CellClass[] {
  const { gridWidth, gridHeight } = changes;
  const cellCount = gridWidth * gridHeight;
  const span = coveredSpan(window, changes);
  const totalWeight = new Float64Array(cellCount);
  const activeNs = new Float64Array(cellCount);

  // Candidates: each burst interval alone, then all of them together. A cell
  // is event-triggered if its change concentrates in ANY candidate AND beats
  // what that candidate's share of the time would give it by chance.
  const intervals = burstIntervals(window);
  const K = intervals.length;
  const candWeight = new Float64Array((K + 1) * cellCount);
  const candPeak = new Float64Array((K + 1) * cellCount);
  const burstNs = new Float64Array(K);

  let prevT = -Infinity;
  for (const f of framesInWindow) {
    const frameNs = Math.min(f.t - prevT, MAX_FRAME_SPAN_NS);
    prevT = f.t;
    const k = intervals.findIndex(([lo, hi]) => f.t >= lo && f.t <= hi);
    if (k >= 0) burstNs[k]! += frameNs;
    for (let i = 0; i < cellCount; i++) {
      const v = f.cells[i]!;
      totalWeight[i]! += v;
      if (v >= CELL_ACTIVE_FRACTION) activeNs[i]! += frameNs;
      if (k < 0) continue;
      for (const c of [k * cellCount + i, K * cellCount + i]) {
        candWeight[c]! += v;
        if (v > candPeak[c]!) candPeak[c] = v;
      }
    }
  }

  const spanNs = span[1] - span[0];
  // A frame stands for the time since the one before it, so at a low frame rate
  // a burst collects change from slightly more time than its own length.
  const candShare = intervals.map((iv, k) => Math.max(timeShare(iv, span), burstNs[k]! / spanNs));
  candShare.push(candShare.reduce((a, b) => a + b, 0)); // disjoint, so they add
  const peak = new Float64Array(cellCount); // rule 4's measure, for cells that passed 1-3
  let strongest = 0;
  const out: CellClass[] = new Array(cellCount);
  for (let i = 0; i < cellCount; i++) {
    if (totalWeight[i]! <= 0) { out[i] = "quiet"; continue; } // nothing happened here
    if (activeNs[i]! >= AMBIENT_TIME_FRACTION * spanNs) { out[i] = "ambient"; continue; } // rule 1
    out[i] = "unconcentrated";
    for (let k = 0; k <= K; k++) {
      const share = candWeight[k * cellCount + i]! / totalWeight[i]!;
      if (share < BURST_CONCENTRATION || share - candShare[k]! < BURST_MARGIN) continue; // rules 2 and 3
      out[i] = "survivor";
      peak[i] = Math.max(peak[i]!, candPeak[k * cellCount + i]!);
    }
    strongest = Math.max(strongest, peak[i]!);
  }

  const floor = Math.max(MIN_CELL_PEAK, MIN_PEAK_RATIO * strongest); // rule 4
  for (let i = 0; i < cellCount; i++) if (out[i] === "survivor" && peak[i]! < floor) out[i] = "faint";
  return out;
}

/** The part of the window the change track covers: a window can run past either end of the take. */
function coveredSpan(window: ZoomWindow, changes: Changes): [number, number] {
  const first = changes.frames[0]?.t ?? Infinity, last = changes.frames[changes.frames.length - 1]?.t ?? -Infinity;
  return [Math.max(window.startNs, first), Math.min(window.endNs, last)];
}

/** How much of `span`'s time falls inside `interval`, 0..1. An empty span is all of it: nothing can stand out there. */
function timeShare([lo, hi]: readonly [number, number], [from, to]: readonly [number, number]): number {
  if (to <= from) return 1;
  return Math.max(0, Math.min(hi, to) - Math.max(lo, from)) / (to - from);
}

/** A trigger's burst window, [t - lead, t + trail]; overlapping ones merge, so a drag's many moves are ONE interval and two clicks a second apart are two. */
function burstIntervals(window: ZoomWindow): [number, number][] {
  const spans = window.events.map((e): [number, number] => [e.t - BURST_LEAD_NS, e.t + BURST_TRAIL_NS])
    .sort((a, b) => a[0] - b[0]);
  const out: [number, number][] = [];
  for (const s of spans) {
    const last = out[out.length - 1];
    if (last && s[0] <= last[1]) last[1] = Math.max(last[1], s[1]);
    else out.push([s[0], s[1]]);
  }
  return out;
}

/**
 * Whether the burst test can tell a reaction from noise on this window at
 * all: some interval must cover little enough of its time that a cell could
 * clear `BURST_MARGIN` over that share. When none can (one long drag whose
 * burst covers the whole window) the change track has said nothing — that is
 * UNINFORMATIVE, not "don't zoom", and the cursor gets the call.
 */
function burstIsInformative(window: ZoomWindow, changes: Changes): boolean {
  const span = coveredSpan(window, changes);
  return burstIntervals(window).some((iv) => timeShare(iv, span) <= 1 - BURST_MARGIN);
}

/**
 * The change-based signal: the union of the cells that pass the header's
 * four rules, or null if none survive
 * — which is itself a trusted "don't zoom" answer, not a reason to fall back.
 */
function deriveFromChanges(window: ZoomWindow, changes: Changes, framesInWindow: readonly ChangeFrame[]): Rect | null {
  const { gridWidth, gridHeight } = changes;
  const classes = classifyCells(window, changes, framesInWindow);

  let minCol = Infinity, maxCol = -Infinity, minRow = Infinity, maxRow = -Infinity;
  for (let row = 0; row < gridHeight; row++) {
    for (let col = 0; col < gridWidth; col++) {
      if (classes[row * gridWidth + col] !== "survivor") continue;
      minCol = Math.min(minCol, col); maxCol = Math.max(maxCol, col);
      minRow = Math.min(minRow, row); maxRow = Math.max(maxRow, row);
    }
  }
  if (minCol > maxCol) return null; // no cell survived: everything changed, nothing did, or it was all diffuse or faint

  return finishCrop({
    x: minCol / gridWidth, y: minRow / gridHeight,
    width: (maxCol - minCol + 1) / gridWidth, height: (maxRow - minRow + 1) / gridHeight,
  });
}

function hasPosition(e: SessionEvent): e is Extract<SessionEvent, { x: number; y: number }> {
  return e.kind !== "cursor";
}

/**
 * The locked fallback: greedy dead-zone clustering of the window's own
 * trigger positions (BRIEF.md's original "movement decides where", demoted
 * to second-best signal by this ticket). Global points -> capture UV goes
 * through `globalToCaptureUv`, one sample at a time, each with the geometry
 * of the frame SHOWN at that sample's time (STC-235) — a refit mid-window
 * means the two ends of a drag can be mapped through two different display
 * blocks and content rects, and still land in the one shared capture UV
 * space this clustering operates in.
 *
 * Greedy dead-zone, precisely: the cluster starts as a small rect centred on
 * the first point; a later point already inside the current rect is
 * ignored — jitter that should not grow the target — and one outside it
 * grows the rect to just include it. A bare click's down/up land on the same
 * point and the cluster never grows past the starting dead zone; a drag's
 * held moves grow it to the drag's own bounding box.
 */
export function triggerPointsUv(window: ZoomWindow, anchors: Anchors, frames: readonly number[]): { x: number; y: number }[] {
  return window.events.filter(hasPosition).map((e) => {
    const fi = frameIndexAt(frames, e.t);
    const g = geometryAt(anchors, fi === null ? null : frames[fi]!);
    return globalToCaptureUv(e, g.shown, g.contentRect, anchors.capture);
  });
}

function deriveFromCursor(window: ZoomWindow, anchors: Anchors, frames: readonly number[]): Rect | null {
  const points = triggerPointsUv(window, anchors, frames);
  if (points.length === 0) return null;

  const z = CURSOR_DEAD_ZONE_UV;
  let rect: Rect = { x: points[0]!.x - z / 2, y: points[0]!.y - z / 2, width: z, height: z };
  for (const p of points) {
    if (p.x >= rect.x && p.x <= rect.x + rect.width && p.y >= rect.y && p.y <= rect.y + rect.height) continue;
    const x0 = Math.min(rect.x, p.x), y0 = Math.min(rect.y, p.y);
    const x1 = Math.max(rect.x + rect.width, p.x), y1 = Math.max(rect.y + rect.height, p.y);
    rect = { x: x0, y: y0, width: x1 - x0, height: y1 - y0 };
  }
  return finishCrop(rect);
}

/**
 * The one entry point `render.ts` calls once a window has no manual
 * override. `anchors` is `session.anchors` — the geometry timeline
 * (`anchors.geometry`, STC-235) a sample is mapped through per its own
 * frame, falling back to the bare top-level `display` over the whole
 * capture when there is no timeline at all; `frames` is `session.frames`;
 * `changes` is `session.changes`, absent on every take today.
 */
export function deriveZoomCrop(
  window: ZoomWindow, changes: Changes | undefined, anchors: Anchors, frames: readonly number[],
): Rect | null {
  if (changes) {
    const framesInWindow = changes.frames.filter((f) => f.t >= window.startNs && f.t <= window.endNs);
    if (framesInWindow.length > 0 && burstIsInformative(window, changes)) return deriveFromChanges(window, changes, framesInWindow);
  }
  return deriveFromCursor(window, anchors, frames);
}
