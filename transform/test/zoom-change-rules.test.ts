import { describe, test, expect } from "vitest";
import { deriveZoomCrop, classifyCells, BURST_LEAD_NS, BURST_TRAIL_NS } from "../src/zoom-change.js";
import { GRID_W, GRID_H } from "../src/frame-diff-rule.js";
import type { Changes } from "../src/changes.js";
import type { ZoomWindow } from "../src/zoom.js";
import type { Anchors } from "../src/types.js";

/**
 * STC-661: one fixture per case the change rules name (`zoom-change.ts`'s
 * header). Each is the same click and the same dialog, plus one distraction,
 * and the claim is about the crop: a rejected distraction leaves it EXACTLY
 * where it was.
 *
 * Built on the real 64x36 grid, at the real cadence: a frame when something
 * changes, and one hold frame a second when nothing does. A fixture sampled at
 * a steady rate cannot see the bug that made rules 1 and 3 time-based.
 */

const MS = 1_000_000;
const CLICK = 2000;
const END = 7000;
const TICK = 1000 / 60;

const anchors: Anchors = {
  version: 6, timebase: { numer: 1, denom: 1 }, t0Ns: "0",
  display: { id: 1, pixelWidth: 3840, pixelHeight: 2160, backingScale: 2, originX: 0, originY: 0, pointWidth: 1920, pointHeight: 1080 },
  capture: { width: 3840, height: 2160, codec: "h264", firstFrameNs: 0 },
  files: { display: "display.mp4" },
};

/** One click, top left: far from the dialog, so the change crop and the cursor crop cannot be confused. */
const window: ZoomWindow = {
  startNs: (CLICK - 300) * MS, endNs: (CLICK + 2500) * MS,
  events: [{ t: CLICK * MS, kind: "down", x: 200, y: 150, button: 0 }],
};

/** Something on screen: which cells it covers, and how much of each changed in the 1/60 s ending at `ms`. */
interface Source { cells: [number, number][]; at(ms: number): number }

const block = (c0: number, r0: number, w: number, h: number): [number, number][] =>
  Array.from({ length: w * h }, (_, i) => [c0 + (i % w), r0 + Math.floor(i / w)]);

/** changes at the given moments, once each */
const pulses = (cells: [number, number][], value: number, times: number[]): Source =>
  ({ cells, at: (ms) => times.some((t) => t > ms - TICK && t <= ms) ? value : 0 });
/** changes on every frame between `from` and `to` */
const during = (cells: [number, number][], value: number, from: number, to: number): Source =>
  ({ cells, at: (ms) => (ms >= from && ms <= to ? value : 0) });
const every = (period: number, phase: number) =>
  Array.from({ length: Math.ceil(END / period) + 1 }, (_, i) => phase + i * period);

function record(...sources: Source[]): Changes {
  const frames: Changes["frames"] = [];
  let last = -Infinity;
  for (let i = 0; i * TICK <= END; i++) {
    const ms = i * TICK;
    const cells = new Array<number>(GRID_W * GRID_H).fill(0);
    let changed = false;
    for (const s of sources) {
      const v = s.at(ms);
      if (v <= 0) continue;
      changed = true;
      for (const [c, r] of s.cells) cells[r * GRID_W + c] = Math.min(1, cells[r * GRID_W + c]! + v);
    }
    if (!changed && ms - last < 1000) continue; // a still screen delivers nothing but holds
    last = ms;
    frames.push({ t: Math.round(ms * MS), cells, changedFraction: cells.reduce((a, b) => a + b, 0) / cells.length });
  }
  return { version: 1, gridWidth: GRID_W, gridHeight: GRID_H, threshold: 0.08, frames };
}

const crop = (...s: Source[]) => deriveZoomCrop(window, record(...s), anchors, [0]);
const classOf = (cell: [number, number], ...s: Source[]) => {
  const c = record(...s);
  const inWindow = c.frames.filter((f) => f.t >= window.startNs && f.t <= window.endNs);
  return classifyCells(window, c, inWindow)[cell[1] * GRID_W + cell[0]];
};

/** The reaction: a dialog fading in over 300 ms, centred on cell (44, 24). */
const DIALOG = during(block(38, 20, 12, 8), 0.6, CLICK + 50, CLICK + 350);
const FRAMED = crop(DIALOG)!;
/** Cells in the corner farthest from the dialog. */
const FAR: [number, number] = [2, 33];

describe("the reaction itself", () => {
  test("a dialog on an otherwise still screen is framed, not called continuous", () => {
    expect(classOf([44, 24], DIALOG)).toBe("survivor");
    expect(FRAMED.x + FRAMED.width / 2).toBeCloseTo(44 / GRID_W, 2);
    expect(FRAMED.y + FRAMED.height / 2).toBeCloseTo(24 / GRID_H, 2);
  });

  test("the crop does not depend on how many frames the rest of the screen caused", () => {
    // A video in the corner makes every tick a frame; the dialog is the same dialog.
    expect(crop(DIALOG, during(block(0, 30, 6, 6), 0.7, 0, END))).toEqual(FRAMED);
  });

  test("an instant change is framed like an animated one", () => {
    expect(crop(pulses(DIALOG.cells, 0.6, [CLICK + 80]))).toEqual(FRAMED);
  });

  test("a faint reaction is still framed when it is the only one", () => {
    const c = crop(pulses([[44, 24]], 0.018, [CLICK + 80])); // a caret appearing: 2x32 px
    expect(c).not.toBeNull();
    expect(c!.x + c!.width / 2).toBeCloseTo(44.5 / GRID_W, 2);
  });
});

describe("rule 1: continuous change is not a reaction", () => {
  test("a spinner that was already turning", () => {
    const spinner = during([FAR], 0.2, 0, END);
    expect(classOf(FAR, DIALOG, spinner)).toBe("ambient");
    expect(crop(DIALOG, spinner)).toEqual(FRAMED);
  });
});

describe("rule 2: change away from the trigger is not a reaction", () => {
  test("a toast after the burst", () => {
    const toast = pulses(block(50, 0, 13, 4), 0.9, [CLICK + BURST_TRAIL_NS / MS + 100]);
    expect(classOf([55, 2], DIALOG, toast)).toBe("unconcentrated");
    expect(crop(DIALOG, toast)).toEqual(FRAMED);
  });

  test("the hover trail on the way to the click", () => {
    // Six rows light up and go out again, the last one before the lead.
    const lead = BURST_LEAD_NS / MS;
    const trail = Array.from({ length: 6 }, (_, i) =>
      pulses(block(0, 34 - 3 * i, 8, 1), 0.8, [CLICK - lead - 180 + 20 * i, CLICK - lead - 150 + 20 * i]));
    expect(crop(DIALOG, ...trail)).toEqual(FRAMED);
  });
});

describe("rule 3: no more than chance is not a reaction", () => {
  test("a caret blinking elsewhere, at any phase", () => {
    for (let phase = 0; phase < 530; phase += 35) {
      expect(crop(DIALOG, pulses([FAR], 0.018, every(530, phase))), `phase ${phase}`).toEqual(FRAMED);
    }
  });

  test("a spinner too thin for rule 1", () => {
    const thin = during([FAR], 0.03, 0, END);
    expect(classOf(FAR, DIALOG, thin)).toBe("unconcentrated");
    expect(crop(DIALOG, thin)).toEqual(FRAMED);
  });
});

describe("rule 4: too small to steer the crop", () => {
  test("the ticket's case: a 0.0005 blip in the far corner, inside the burst", () => {
    const blip = pulses([FAR], 0.0005, [CLICK + 300]);
    expect(classOf(FAR, DIALOG, blip)).toBe("faint");
    expect(crop(DIALOG, blip)).toEqual(FRAMED);
  });

  test("a clock that ticks once a second, at any phase", () => {
    for (let phase = 0; phase < 1000; phase += 25) {
      expect(crop(DIALOG, pulses([FAR], 0.05, every(1000, phase))), `phase ${phase}`).toEqual(FRAMED);
    }
  });

  test("a minute clock whose one tick lands in the burst", () => {
    const tick = pulses([FAR], 0.05, [CLICK + 200]);
    expect(classOf(FAR, DIALOG, tick)).toBe("faint");
    expect(crop(DIALOG, tick)).toEqual(FRAMED);
  });

  test("a stray blip alone is no reaction at all: don't zoom", () => {
    expect(crop(pulses([FAR], 0.0005, [CLICK + 300]))).toBeNull();
  });

  test("a second real reaction elsewhere still counts: the union, never just one", () => {
    // A total updating beside the dialog: a few digits, one frame.
    const total = pulses([[20, 24]], 0.15, [CLICK + 120]);
    expect(classOf([20, 24], DIALOG, total)).toBe("survivor");
    expect(crop(DIALOG, total)!.x).toBeLessThan(FRAMED.x);
  });
});

describe("what the rules cannot tell apart", () => {
  test("a toast INSIDE the burst passes as a reaction (a known limit, not a goal)", () => {
    const toast = pulses(block(50, 0, 13, 4), 0.9, [CLICK + 300]);
    expect(classOf([55, 2], DIALOG, toast)).toBe("survivor");
    expect(crop(DIALOG, toast)).not.toEqual(FRAMED);
  });
});
