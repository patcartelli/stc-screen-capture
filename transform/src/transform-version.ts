import { SIM_HZ, EXPORT_FPS } from "./time.js";
import { OMEGA, CHECKPOINT_INTERVAL } from "./cursor.js";
import { ZOOM_HOLD_NS, ZOOM_LEAD_NS, ZOOM_MERGE_GAP_NS, ZOOM_PRESETS } from "./zoom.js";
import {
  CURSOR_SHAPES, DEFAULT_CURSOR_SHAPE, OUTLINE_PT, CLICK_HIGHLIGHT_PT, CIRCLE_PT, artFor,
} from "./cursor-art.js";
import {
  BURST_LEAD_NS, BURST_TRAIL_NS, CELL_ACTIVE_FRACTION, AMBIENT_TIME_FRACTION, BURST_CONCENTRATION,
  BURST_MARGIN, MAX_FRAME_SPAN_NS, MIN_CELL_PEAK, MIN_PEAK_RATIO,
  MIN_ZOOM_DELTA_FRACTION, CROP_PAD_FRACTION, VIEWPORT_MIN_FRACTION, VIEWPORT_MAX_FRACTION,
  CURSOR_DEAD_ZONE_UV,
} from "./zoom-change.js";
import { PIP_SHADOW, DEFAULT_FRAMING, PIP_SNAP_MARGIN_PX } from "./pip-style.js";
import { PIP_MARGIN_REFERENCE_SHORT_PX } from "./spaces.js";
import {
  KEYCAST_HOLD_TICKS, KEYCAST_FADE_TICKS, KEYCAST_FONT_FAMILY, KEYCAST_FONT_WEIGHT,
  KEYCAST_FONT_FRACTION, KEYCAST_MIN_FONT_PX, KEYCAST_BOTTOM_FRACTION, KEYCAST_PAD_X_EM,
  KEYCAST_PAD_Y_EM, KEYCAST_SIDE_MARGIN_PX, KEYCAST_BG_ALPHA, KEYCAST_BG_RGB, KEYCAST_TEXT_COLOR,
  NAMED_KEYS, keyLabel, keycastText,
} from "./keycast.js";
import { FRAMING_PRESETS, DEFAULT_SOLID_COLOR, FRAMING_PADDING_MAX, FRAMING_RADIUS_MAX } from "./framing.js";
import { CAMERA_STALL_NS } from "./camera-gaps.js";
import { FOLLOW_DEAD_ZONE_FRACTION, FOLLOW_OMEGA } from "./zoom-follow.js";
import { ZOOM_AMOUNT_MIN, ZOOM_AMOUNT_MAX } from "./zoom-override.js";

/**
 * Which transform made the pixels (STC-308).
 *
 * render() is a pure function of (project, session, t) — within one version
 * of the code. The constants that decide every cursor pixel (the spring's
 * stiffness, the checkpoint interval, the pointer artwork) are not in the
 * project document, so a take re-rendered after any of them changed produced
 * different pixels with no record of why, and an export manifest recorded a
 * hash without saying which transform computed it.
 *
 * This is the stamp: written into project.json on save and into every export
 * manifest, read back by parseProject. The number is bumped by hand, and the
 * fingerprint below is what makes that honest — a test pins it, so changing
 * anything that reaches the pixels fails until the version is bumped and the
 * history says what changed.
 *
 * ## Auto-zoom IS here, at version 3 — the deferral note is discharged
 *
 * The note this replaces said to wait: stage 2 is stubbed, the crop is the
 * whole frame, `composite` takes the same five-argument `drawImage`, no pixel
 * differs, and bumping would "claim a change that did not happen". That
 * reasoning is right about the PIXELS and wrong about what the stamp is for,
 * and #112 is what made the difference concrete.
 *
 * `project-4` carries `zoom.enabled`, `zoom.intensity` and `zoom.preset` now.
 * Two takes rendered by the same code with different presets are different
 * renders of the same session, and a version 2 stamp on both is a stamp that
 * cannot tell them apart — which is the question this file exists to answer.
 * The stamp is what code rendered an edit, not whether the last change to that
 * code happened to be visible.
 *
 * The second reason is the guard rather than the record. `transformFingerprint`
 * fails until a constant that reaches the render is declared to it, and the
 * window between "the derivation runs" and "STC-326 gives the crop a target"
 * is exactly the window in which leaving zoom's four constants out would
 * switch that guard off — someone could retune the presets, change what every
 * export's zoom does, and no test would notice.
 *
 * So version 3 says: the derivation runs, and a document can change it. It
 * does NOT claim the picture moved, and TRANSFORM_HISTORY says so in as many
 * words.
 *
 * ## Version 4 is the same guard, for the same stubbed window (STC-371)
 *
 * The three easing presets stopped being one spring run both ways: standard
 * and snappy now push in faster than they release (each preset's shipped
 * omega ×/÷ `Math.SQRT2`, picked by which way `createZoomSim`'s target is
 * pulling), and calm stays symmetric. `ZOOM_PRESETS` was already declared to
 * `transformFingerprint` for exactly this reason — the crop is still the
 * whole frame, so no export pixel moves, but the fingerprint changes the
 * moment the numbers inside that object do, and this file's own rule is
 * "never update the fingerprint alone."
 *
 * ## Version 5: the picture moves, for a window someone has TUNED (STC-330)
 *
 * STC-330's manual override table gives a WINDOW's crop a real target for
 * the first time — `zoom.crop` is no longer always the whole frame, and
 * `render()` now blends it toward that target as `zoom.amount` eases in and
 * out (`lerpRect`, spaces.ts). This is still not stage 2 (STC-326): nothing
 * DERIVES a target on its own, so an un-overridden window still crops to the
 * whole frame at every amount. But a take with even one manual override now
 * genuinely renders different pixels than one without, which version 4's own
 * promise ("still no export pixel moves") can no longer make. This landed as
 * a SEPARATE PR from STC-371's version 4 (both claimed "4" independently,
 * caught resolving the merge conflict rather than by any test — the same
 * shape of collision CLAUDE.md already records for STC-325) — version 5 is
 * what STC-330 actually ships as.
 *
 * ## Version 6: a window with no manual tuning can crop itself now (STC-326)
 *
 * Stage 2 supplies the automatic target version 3's own note deferred:
 * `zoom-change.ts`'s `deriveZoomCrop` reads `session.changes` (the
 * frame-difference sidecar, STC-322) when it covers a window, or falls back
 * to greedy dead-zone clustering of the window's own cursor positions when it
 * does not — true of every take today, since nothing here can run the
 * browser pass that writes `changes.json`. `render.ts` calls it only when a
 * window has no MANUAL override (STC-330 still wins), so this is the first
 * version where a take with no overrides at all can still show the picture
 * moving. Every threshold the classifier and the fallback use is declared to
 * `transformFingerprint` below — the same "declare now, not once STC-326
 * lands" reasoning version 3's own note already gave for `ZOOM_PRESETS`, now
 * paid off, because THIS is the version those constants start reaching real
 * pixels for a take with no overrides.
 *
 * ## Version 7: a window with no auto-zoom counterpart at all (STC-331)
 *
 * `overrides` may now carry a `kind: "manual"` entry — a window authored
 * from nothing, for when stage 1 correctly decided not to open one and the
 * user wants one anyway. Before this version such an entry was already
 * being WRITTEN by nothing (the UI did not exist) and would in any case
 * have been silently dropped on read (`trim.ts`'s `cleanOverrides` only
 * ever recognised `kind: "geometry"`) — a hand-authored `project.json`
 * naming one rendered exactly as if it said nothing. Now it renders a real
 * crop for a real span of time no derived window ever covered. No new
 * constant reaches the pixels (`manualWindows`/`resolvedCrop`/
 * `resolvedEasingName` in zoom-override.ts read the override's own
 * startNs/endNs/rect/easing, not a tunable of the code), so the
 * fingerprint below is UNCHANGED — this bump is the same kind version 5's
 * own note already drew out: a document can render differently under the
 * new code than under the old one, on the SAME session, which is the
 * question this stamp exists to answer, not "did a constant move".
 *
 * ## Version 8: the cursor goes through the crop too (STC-421)
 *
 * A bug fix, and it moves pixels on every zoomed take. Since version 5 the
 * compositor has drawn `zoom.crop` stretched over the canvas while `render()`
 * went on placing the cursor with `displayToOutput` alone — the map for a
 * capture that FILLS the canvas — so the moment a crop was active the
 * picture magnified and the pointer stayed where the un-zoomed frame would
 * have put it. Found validating auto-zoom against the Music Network take:
 * trigger right, framing right, pointer wrong. The cursor's position,
 * velocity and `pxPerPoint` now take the same step through the crop
 * (`spaces.ts`'s `throughCrop`/`throughCropVector`), and the whole-frame
 * case is the identity BY CONSTRUCTION, so a take with zoom off renders
 * exactly what version 7 did. No constant reaches the pixels for the first
 * time, so the fingerprint is unchanged; the bump records that every
 * export with a zoom in it now differs from the same document at 7.
 *
 * ## Version 9: the display can change under a take (STC-235)
 *
 * A v7 anchors document may now carry a `geometry` timeline
 * (`display-geometry.ts`): a refit's WHICH display and WHERE-in-the-frame,
 * keyed by the PTS of the frame it took effect on. `render()` looks up the
 * geometry for the frame actually being SHOWN at `t` (never `t` itself — the
 * held frame's geometry governs the seam the same way its pixels do) and maps
 * the cursor through it (`spaces.ts`'s generalised `displayToOutput`, now
 * taking an optional `contentRect`/`capture`). No constant reaches the
 * pixels, so the fingerprint below is unchanged. Every take with no `geometry`
 * — anchors v1-v6, and a v7 document with none — renders EXACTLY what version
 * 8 did: `contentRect` defaults to the full capture, its ratio into
 * `displayToOutput`'s scale is exactly 1, and `ox`/`oy` are exactly 0, so the
 * result is bit-identical rather than merely close. `render-refit.test.ts`'s
 * goldens, generated on the pre-STC-235 code, pin that claim.
 *
 * ## Version 13: the keycast (STC-419)
 *
 * events-3 may carry key events — keyboard COMMANDS only, never typing — and
 * `render()` now answers `keycast` (keycast.ts's `keycastAt`), which the one
 * compositor draws as a bottom-centre pill on the OUTPUT canvas, after the
 * crop, with a repeat count. project-14's `keycast.show: false` hides it. A
 * take with no key events, or with `keycast.show === false`, draws exactly
 * what version 12 did: `fs.keycast` is null and the cursor branch is
 * unchanged. The fingerprint moved because the keycast constants now reach
 * the pixels. (Built as 12; STC-420 merged version 12 and project-13 first.)
 *
 * ## Version 14: video framing (STC-396)
 *
 * project-15's optional `framing` insets the recording inside the chosen output
 * and draws a background, a shadow and rounded corners around it. `render()`
 * carries the layout in `FrameState.framing` and maps the cursor, click
 * highlight, pointer size, PiP and zoom crop into the inset rect; the one
 * compositor draws the chrome and clips the picture and pointer to it. A project
 * with no framing renders exactly what version 13 did. The fingerprint moved
 * because the framing presets and bounds now reach the pixels.
 *
 * ## Version 15: the styled PiP (STC-461)
 *
 * project-16's `pip.style` draws a clipped, optionally mirrored, bordered and
 * shadowed camera at an authored place and framing, placed in UV over the
 * content rect (the whole output when there is no framing, STC-396 rule 3).
 * A document with no style draws exactly what version 14 did (one
 * 5-argument `drawImage`). The fingerprint moved because `PIP_SHADOW` and `DEFAULT_FRAMING` reach the pixels.
 *
 * (Built as 14; STC-396 merged version 14 and project-15 first.)
 *
 * ## Version 16: no frozen PiP across a camera stall (STC-553, folding in STC-557)
 *
 * The PiP is hidden inside the camera track wherever the camera stalled: across each of
 * anchors-16's `camera.stalledSpans`, and across any gap in the camera's frame grid longer
 * than `CAMERA_STALL_NS` of recording time (paused time does not count, and the PiP is
 * never hidden inside a pause). camera-gaps.ts. A take whose camera never went 3 s without
 * a frame outside a pause draws exactly what version 15 did. The fingerprint moved:
 * `CAMERA_STALL_NS` reaches the pixels.
 *
 * ## Version 17: no PiP before the screen's first frame (STC-578)
 *
 * The camera is warmed during the countdown now, so on a take its first frame can land before
 * the display's (measured 7-56 ms ahead). An export starts at t = 0, the compositor paints
 * black while there is no screen frame, and the PiP was drawn over that black for up to three
 * output frames. render() now returns no PiP whenever the screen has no frame yet. A take whose
 * screen starts at or before its camera draws exactly what version 16 did. No constant moved,
 * so the fingerprint is unchanged.
 *
 * ## Version 18: a zoom block can follow the cursor (STC-617)
 *
 * project-19's `follow: true` on a geometry or manual override keeps the
 * block's rect size and moves its place with the pointer (zoom-follow.ts): it
 * opens centred on the cursor, holds while the pointer stays in the middle
 * `FOLLOW_DEAD_ZONE_FRACTION` of the crop, then pans on one critically damped
 * `FOLLOW_OMEGA` spring, inside the frame. A document with no following block
 * renders exactly what version 17 did. The fingerprint moved: the two follow
 * constants reach the pixels.
 *
 * ## Version 19: no zoom block stretches the picture (STC-629)
 *
 * The compositor stretches the crop to fill a frame-shaped output, so a crop
 * whose UV width differed from its UV height stretched the picture. Stage 2's
 * crops were already UV squares (STC-387), but a drawn or manual rect was any
 * shape, and the click-default box was square in PIXELS, which is 16:9-wrong
 * on a landscape take. render() now widens every tuned rect to a UV square
 * about its centre (zoom-override.ts's `frameShaped`), and the editor draws
 * only frame-shaped boxes. A document whose rects are all UV squares renders
 * exactly what version 18 did. No constant moved, so the fingerprint is
 * unchanged.
 *
 * ## Version 20: the PiP keeps a margin that scales with the output (STC-591)
 *
 * The PiP's buffer from the edge of the content rect is `pipMarginPx` (spaces.ts): the
 * project's `marginPx` (32 for every document written so far) read as pixels at a 1080-pixel
 * short side and scaled to the output, rounded to whole pixels. 1080p output is unchanged; 4K
 * gets 64. The fixed corner, the snap anchors and the placement clamp all use it, so even a
 * free drag, or a styled PiP saved flush against an edge, now stops at the margin. Applies to
 * every project: render() does not branch on `project.transform.version`. A document whose
 * output short side is 1080 and whose PiP sat at least the margin from every edge renders
 * exactly what version 19 did. The fingerprint moved: the margin constants reach the pixels.
 *
 * ## Version 21: a zoom region is held to the Amount limits (STC-653)
 *
 * A tuned zoom region could be any four finite numbers. A drag from the frame's edge outward
 * saved 0 x 0, a 15 px drag saved a 32x block, and at full zoom a zero-size crop rendered one
 * flat colour with no pointer. render() now holds every tuned rect so its longer side is between
 * 1/ZOOM_AMOUNT_MAX and 1/ZOOM_AMOUNT_MIN of the frame and it lies inside the frame
 * (zoom-override.ts's `withinZoomLimits`, applied in `resolvedCrop`); the loader holds a real
 * region the same way and refuses one that is not a region of the frame at all. Applies to every
 * project: render() does not branch on `project.transform.version`.
 *
 * The bump is for the documents older builds DID write outside the limits, because those render
 * differently now: a block under a quarter of the frame zooms 4x about its own centre instead of
 * further, and a whole-frame block (a drag across the full picture, which zoomed nowhere) zooms
 * 1.1x. A document whose tuned rects all sit inside the limits and the frame renders exactly what
 * version 20 did: `withinZoomLimits` hands such a rect back as the same object. The fingerprint
 * moved: the two Amount limits reach the pixels now.
 *
 * ## Version 22: only a click on the recording is a click (STC-654, STC-674)
 *
 * The event tap records every click on the machine. A press that began outside what the take
 * captured (another display, beside a recorded area or window) opened an auto-zoom whose crop
 * slid to the nearest corner, and the press that stopped the take opened one the take ended
 * inside. `loadSession` now turns both into plain moves (recorded-clicks.ts): a press whose
 * `down` is off `geometryAt`'s `shown` display, and a press whose `down` is within
 * `ZOOM_LEAD_NS` of `stop.t`. The pointer's path is unchanged; the press, its zoom window and
 * its click highlight are gone. This is a change to what `session.events` holds, not to
 * render(), so it applies to every take, old ones included: they open with fewer Auto zoom
 * blocks, and an override keyed on a block that no longer exists stops applying (the
 * standing behaviour for a window id that is gone). A take with no such press renders exactly
 * what version 21 did. No constant moved, so the fingerprint is unchanged. (Built as 21;
 * STC-653 took 21 first.)
 *
 * ## Version 23: the change rules, measured in time (STC-661)
 *
 * Stage 2's change classifier (zoom-change.ts) measures "continuous" and "more than chance" in
 * time instead of frames, and a cell needs a minimum peak change to steer the crop. No take
 * renders differently today: the app writes no changes.json, and the cursor fallback is
 * untouched. The bump lands before the sidecar does, so no document is ever stamped 22 with a
 * change-derived crop. The fingerprint moved: the new thresholds, and `BURST_MARGIN`, which it
 * had missed since STC-486.
 */
export const TRANSFORM_VERSION = 23;

/** What each version rendered. The last entry is TRANSFORM_VERSION. */
export const TRANSFORM_HISTORY: readonly { version: number; since: string; changed: string }[] = [
  { version: 1, since: "2026-08-24", changed: "placeholder circle cursor; 120 Hz spring, OMEGA 30, checkpoints every 1024 ticks" },
  { version: 2, since: "2026-09-02", changed: "macOS pointer artwork (arrow, I-beam, crosshair, pointing hand) drawn from events-2 cursor-shape events; circle kept as project.cursor.style \"circle\" (#65)" },
  { version: 3, since: "2026-09-09", changed: "auto-zoom stage 1 (STC-325): windows from clicks and held-button moves (300 ms lead, 2500 ms hold, 2500 ms merge) drive a critically damped 120 Hz spring, and project-4's zoom.enabled/intensity/preset choose whether and how hard. NO PIXEL MOVES at this version — the crop is the whole frame until STC-326 supplies a target — so the bump records that the derivation runs and that a document can now change it, not that the picture changed (#108, #112)" },
  { version: 4, since: "2026-09-14", changed: "asymmetric zoom shoulders (STC-371): standard and snappy push in at omega×√2 and release at omega÷√2 instead of one symmetric spring; calm is unchanged. Still no export pixel moves — the crop is still the whole frame until STC-326 — but the editor's Zoom lane curve (which samples render()'s own zoom.amount) already shows the new shape, and the fingerprint moved because ZOOM_PRESETS did" },
  { version: 5, since: "2026-09-14", changed: "manual zoom override, phase 1 (STC-330): project-6's overrides table gives a derived window a tuned crop rect and/or easing preset; render() blends the crop toward that target as zoom.amount eases (spaces.ts's lerpRect). Windows sharing a resolved easing are grouped and simmed independently, composed by max (zoom-override.ts). The FIRST version where the picture actually moves for a real take — a window with no override still crops to the whole frame, but one with an override now renders different pixels than the same take without it" },
  { version: 6, since: "2026-09-14", changed: "auto-zoom stage 2 (STC-326): a window with no manual override now derives its own crop via zoom-change.ts's deriveZoomCrop — the change track (session.changes) when it covers the window, greedy dead-zone cursor clustering otherwise (the fallback every take hits today, since no changes.json exists yet). A trusted null (everything changed, nothing did, or the union was barely tighter than the full frame) still crops to the whole frame; anything else blends toward a real target the same way a manual override does. The FIRST version where a take with NO overrides at all can render different pixels than the same take with auto-zoom off" },
  { version: 7, since: "2026-09-15", changed: "manual override, phase 2 (STC-331): project-6's overrides table gains a 'manual' variant — a window with no derived counterpart at all, authored with its own startNs/endNs/rect and a REQUIRED easing. Spliced into the same window list a derived window lives in (zoom-override.ts's manualWindows/CombinedZoomWindow) and resolved at the same first tier a geometry override is. nearestWindow (zoom-override.ts) and inWindow (zoom.ts) both moved from a sorted-disjoint bisect to a plain scan, since a manual window carries no promise of not overlapping a derived one or another manual one. No new constant reaches the pixels, so the fingerprint is unchanged; the bump records that a document can now render a span of time no derivation would ever have opened a window for" },
  { version: 8, since: "2026-09-19", changed: "the cursor follows the zoom crop (STC-421): render() now maps the pointer's position, velocity and pxPerPoint through zoom.crop (spaces.ts's throughCrop/throughCropVector) — the same crop the compositor stretches over the canvas — instead of placing it as if the whole capture filled the canvas. Since version 5 every zoomed frame had the picture magnified and the pointer left where the un-zoomed frame would have put it. Whole-frame crop is the identity by construction, so zoom-off pixels are unchanged; the fingerprint is unchanged because no constant moved" },
  { version: 9, since: "2026-09-27", changed: "the display can change under a take (STC-235): render() now maps the cursor through the SHOWN frame's own geometry — the display it was captured on and the contentRect it occupies within the capture frame — read from anchors v7's optional geometry timeline (display-geometry.ts's geometryAt), instead of always the top-level display filling the whole capture. spaces.ts's displayToOutput gained an optional contentRect/capture pair; its default is the full capture, which is bit-identical to the old two-argument call. No constant reaches the pixels, so the fingerprint is unchanged; every take with no refit renders exactly what version 8 did, pinned by render-refit.test.ts's goldens" },
  { version: 10, since: "2026-09-30", changed: "a region or window take maps through its scope (STC-471): anchors write the WHOLE display into `display` and only the scope into `capture`, and render() used to stretch the display across a frame holding a fraction of it, so the cursor was misplaced for the whole take. spaces.ts's scopedDisplay narrows the display to the scope's origin and point size, geometryAt hands it out as `shown`, and render(), zoom-change.ts's cursor fallback and legibility's effective width all read that. A take with no scope gets its display back as the same object, so every one renders exactly what version 9 did, pinned by render-refit.test.ts's goldens. No constant reaches the pixels, so the fingerprint is unchanged" },
  { version: 11, since: "2026-09-30", changed: "a window that moves mid-take keeps the cursor on target (STC-482): anchors v8's optional scope.window.track records the window's origin over the take, and session.ts's loader takes that displacement out of the cursor events (window-track.ts's stabiliseEvents) BEFORE the spring sees them, so the pointer stays where it was relative to the window through a title-bar drag instead of trailing off by how far the window went. Applied to the events, not per render, so the spring's lag does not turn into a pointer trailing its own window and auto-zoom's cursor fallback reads the same corrected events. A take with no track returns the very events array it was given, so every take that did not move a window renders exactly what version 10 did. No constant reaches the pixels, so the fingerprint is unchanged" },
  { version: 12, since: "2026-10-01", changed: "the click highlight is optional (STC-420): project-13's showClicks (absent = true) decides whether render() lets the compositor draw the CLICK_HIGHLIGHT_PT disc under a held button. It reaches the pixels through the project, never a live setting. Every document without showClicks:false renders exactly what version 11 did; no constant moved, so the fingerprint is unchanged" },
  { version: 13, since: "2026-10-02", changed: "the keycast (STC-419): events-3 key events (keyboard COMMANDS only — named non-printing keys and cmd/ctrl chords; typing is never recorded) render as one bottom-centre pill on the output canvas, after the crop, with a repeat count; 1.2 s hold, 200 ms fade, in sim ticks (keycast.ts). project-14's keycast.show:false hides it. A take with no keys, or with it hidden, draws exactly what version 12 did. The fingerprint moved: the keycast constants reach the pixels" },
  { version: 14, since: "2026-10-02", changed: "video framing (STC-396): project-15's optional framing insets the recording inside the chosen output and draws a background, a shadow and rounded corners around it. render() carries the layout in FrameState.framing and maps the cursor, click highlight, pointer size, PiP and zoom crop into the inset rect (spaces.ts's existing owners); the one compositor draws background, shadow, then the picture clipped to a rounded rect, with the PiP and pointer clipped to the picture. A project with no framing renders exactly what version 13 did: framing is null, the compositor takes its previous code path argument for argument, and every position is computed from the same numbers. The fingerprint moved: the framing presets and bounds reach the pixels" },
  { version: 15, since: "2026-10-02", changed: "the styled PiP (STC-461): project-16's pip.style — shape (rect/square/circle) and corner radius, an authored centre and width (UV over the content rect, i.e. the whole output when there is no framing), a framing crop of the camera, mirror, border in display points and one drop shadow, all resolved in render() and drawn by the one compositor. A document with no style draws exactly what version 14 did. The fingerprint moved: PIP_SHADOW and DEFAULT_FRAMING reach the pixels" },
  { version: 16, since: "2026-10-16", changed: "no frozen PiP across a camera stall (STC-553, folding in STC-557): inside the camera track, the PiP is hidden from one frame interval after the last real frame to the first real frame after, across each anchors-16 camera.stalledSpans span and across any camera frame-grid gap longer than CAMERA_STALL_NS (3 s) of recording time. Paused time does not count toward a gap, and the PiP is never hidden inside a pause (camera-gaps.ts). A take whose camera never went 3 s without a frame outside a pause draws exactly what version 15 did. The fingerprint moved: CAMERA_STALL_NS reaches the pixels" },
  { version: 17, since: "2026-10-26", changed: "no PiP before the screen's first frame (STC-578): the camera is warmed during the countdown, so its first frame can land before the display's, and the PiP was drawn over the black painted for 'no screen frame yet' for up to three output frames. render() now returns no PiP while the screen has no frame. A take whose screen starts at or before its camera draws exactly what version 16 did. No constant reaches the pixels, so the fingerprint is unchanged" },
  { version: 18, since: "2026-10-30", changed: "a zoom block can follow the cursor (STC-617): project-19's follow:true on a geometry or manual override keeps the block's rect SIZE and moves its place with the pointer (zoom-follow.ts). The crop opens centred on the cursor at the block's start, a goal centre moves only once the pointer leaves the middle FOLLOW_DEAD_ZONE_FRACTION (0.5) of the crop, and the crop chases it on one critically damped FOLLOW_OMEGA (8 rad/s) spring, clamped inside the frame and frozen after the block's end. Stepped per 120 Hz tick from the block's first tick with checkpoints, so a seek and a continuous run agree. A document with no following block renders exactly what version 17 did. The fingerprint moved: the follow constants reach the pixels" },
  { version: 19, since: "2026-11-02", changed: "no zoom block stretches the picture (STC-629): the compositor stretches the crop over a frame-shaped output, so only a UV-square crop keeps the picture's proportions. Stage 2's crops already were (STC-387); a drawn or manual rect was any shape, and the click-default box was square in pixels. render() now widens every tuned rect to a UV square about its centre, slid inside the frame (zoom-override.ts's frameShaped), Follow included, and the editor draws only frame-shaped boxes. A document whose rects are all UV squares renders exactly what version 18 did. No constant reaches the pixels, so the fingerprint is unchanged" },
  { version: 20, since: "2026-11-02", changed: "the PiP keeps a margin that scales with the output (STC-591): its buffer from the content rect's edge is pipMarginPx (spaces.ts) — marginPx read as pixels at a 1080-pixel short side, scaled and rounded, so 1080p is unchanged and 4K gets 64. The fixed corner, the snap anchors and the pipRect clamp share it, so a free drag or a styled PiP saved flush now stops at the margin. Applies to every project. The fingerprint moved: the margin constants reach the pixels" },
  { version: 21, since: "2026-11-13", changed: "a zoom region is held to the Amount limits (STC-653): render() holds every tuned rect so its longer side is between 1/4 and 1/1.1 of the frame and it lies inside the frame (zoom-override.ts's withinZoomLimits, in resolvedCrop), and a rect with no size becomes the smallest allowed square about its centre instead of a zero-size crop (one flat colour, no pointer). The loader holds a real region the same way and drops one that is not a region of the frame. A drag can no longer draw outside the limits. Documents older builds wrote outside them render differently: under a quarter of the frame is 4x about the same centre, a whole-frame block is 1.1x. A document whose rects are all inside the limits renders exactly what version 20 did. Applies to every project. The fingerprint moved: ZOOM_AMOUNT_MIN and ZOOM_AMOUNT_MAX reach the pixels" },
  { version: 22, since: "2026-11-13", changed: "only a click on the recording is a click (STC-654, STC-674): loadSession turns a press that began outside what the take captured (geometryAt's shown display: another display, or beside a recorded area or window), and a press that began within ZOOM_LEAD_NS of stop.t (the click that stopped the take), into plain moves (recorded-clicks.ts). Neither opens an auto-zoom window or draws a click highlight any more; the pointer's path is unchanged. Applies to every take, so an old one can open with fewer Auto zoom blocks. A take with no such press renders exactly what version 21 did. No constant reaches the pixels, so the fingerprint is unchanged" },
  { version: 23, since: "2026-12-22", changed: "the change rules (STC-661): zoom-change.ts judges 'continuous' and 'more than chance' by share of the window's TIME, not of its frames (ScreenCaptureKit delivers frames only when the screen changes, so a reaction on a quiet screen was thrown out as continuous), and a cell needs a minimum single-frame change, absolute and relative to the strongest, to steer the crop. A take with no changes.json, which is every take the app has written, renders exactly what version 22 did. The fingerprint moved: the new thresholds, and BURST_MARGIN, which it had missed" },
];

/**
 * Every constant that reaches the pixels, hashed. Bit-exact within a version:
 * the same inputs give the same fingerprint on every machine, so the pinned
 * value in transform-version.test.ts is a promise about the code, not about a
 * renderer. FNV-1a, because it needs no async and no platform crypto.
 */
export function transformFingerprint(): string {
  const inputs = {
    SIM_HZ, EXPORT_FPS, OMEGA, CHECKPOINT_INTERVAL,
    OUTLINE_PT, CLICK_HIGHLIGHT_PT, CIRCLE_PT, DEFAULT_CURSOR_SHAPE,
    art: CURSOR_SHAPES.map((s) => [s, artFor(s).path]),
    // Auto-zoom's constants shape `zoom.amount` and reach the pixels for any
    // window a manual override or stage 2 supplies a target for.
    zoom: { ZOOM_LEAD_NS, ZOOM_HOLD_NS, ZOOM_MERGE_GAP_NS, ZOOM_PRESETS },
    // Stage 2's own thresholds (STC-326) — every one of them decides whether
    // and how a window with no manual override crops itself, for every take
    // rendered today (the cursor-clustering fallback needs no changes.json).
    zoomChange: {
      BURST_LEAD_NS, BURST_TRAIL_NS, CELL_ACTIVE_FRACTION, AMBIENT_TIME_FRACTION,
      BURST_MARGIN, MAX_FRAME_SPAN_NS, MIN_CELL_PEAK, MIN_PEAK_RATIO,
      BURST_CONCENTRATION, MIN_ZOOM_DELTA_FRACTION, CROP_PAD_FRACTION,
      VIEWPORT_MIN_FRACTION, VIEWPORT_MAX_FRACTION, CURSOR_DEAD_ZONE_UV,
    },
    pip: [PIP_SHADOW, DEFAULT_FRAMING],
    // STC-591: the PiP's buffer from the content rect's edge, scaled to the output.
    pipMargin: [PIP_SNAP_MARGIN_PX, PIP_MARGIN_REFERENCE_SHORT_PX],
    keycast: [KEYCAST_HOLD_TICKS, KEYCAST_FADE_TICKS, KEYCAST_FONT_FAMILY, KEYCAST_FONT_WEIGHT,
      KEYCAST_FONT_FRACTION, KEYCAST_MIN_FONT_PX, KEYCAST_BOTTOM_FRACTION, KEYCAST_PAD_X_EM,
      KEYCAST_PAD_Y_EM, KEYCAST_SIDE_MARGIN_PX, KEYCAST_BG_ALPHA, KEYCAST_BG_RGB, KEYCAST_TEXT_COLOR,
      NAMED_KEYS.map((k) => keyLabel(k, [])),
      // Every modifier glyph, and the repeat-count format.
      NAMED_KEYS.map((k) => keyLabel(k, ["ctrl", "opt", "shift", "cmd"])),
      keycastText({ label: "x", count: 2, opacity: 1 })],
    framing: { FRAMING_PRESETS, DEFAULT_SOLID_COLOR, FRAMING_PADDING_MAX, FRAMING_RADIUS_MAX },
    // STC-553: how long a camera gap must be before the PiP hides rather than freezes.
    cameraStall: CAMERA_STALL_NS,
    // STC-617: where a following zoom block's crop sits.
    zoomFollow: { FOLLOW_DEAD_ZONE_FRACTION, FOLLOW_OMEGA },
    // STC-653: the size limits render() holds every tuned zoom region to.
    zoomLimits: { ZOOM_AMOUNT_MIN, ZOOM_AMOUNT_MAX },
  };
  const text = JSON.stringify(inputs);
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, "0");
}
