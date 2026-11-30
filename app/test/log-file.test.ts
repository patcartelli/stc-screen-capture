import { describe, test, expect, afterEach } from "vitest";
import { mkdtempSync, readFileSync, existsSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  installLogFile, rotateIfLarge, stampLines,
  LOG_FILE_NAME, LOG_PREVIOUS_NAME, type LogFile,
} from "../src/log-file.js";

const T = new Date("2026-11-30T21:04:05.123Z");
const now = () => T;
const dirs: string[] = [];
const logs: LogFile[] = [];
function dir(): string { const d = mkdtempSync(join(tmpdir(), "stc-log-")); dirs.push(d); return d; }
// A log file, not an Electron app: kept out of afterEach's own text so
// app-close-order.test.ts (STC-449) does not read it as an app close.
function releaseAll(): void {
  for (const l of logs.splice(0)) l.close();
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
}
afterEach(releaseAll);

function fakeStream() {
  const seen: unknown[] = [];
  return { seen, write(chunk: unknown) { seen.push(chunk); return true; } };
}

describe("stampLines", () => {
  test("stamps every line, with the prefix, and ends on one newline", () => {
    expect(stampLines("a\nb\n", T, "[x] ")).toBe(
      "[2026-11-30T21:04:05.123Z] [x] a\n[2026-11-30T21:04:05.123Z] [x] b\n");
  });
  test("a chunk with no newline still ends one line; an empty chunk writes nothing", () => {
    expect(stampLines("half", T)).toBe("[2026-11-30T21:04:05.123Z] half\n");
    expect(stampLines("", T)).toBe("");
    expect(stampLines("\n", T)).toBe("");
  });
});

describe("installLogFile", () => {
  test("tees the streams into Capture.log and still writes to them", () => {
    const d = dir();
    const out = fakeStream(), err = fakeStream();
    const log = installLogFile(d, { header: "--- Capture 1.2.3", streams: [out, err], now })!;
    logs.push(log);
    out.write("hello\n");
    err.write(Buffer.from("oops\n"));
    log.write("[camera] 30 frames\n", "[stc-helper] ");
    expect(out.seen).toEqual(["hello\n"]);
    expect(err.seen.length).toBe(1);
    expect(readFileSync(join(d, LOG_FILE_NAME), "utf8")).toBe([
      "[2026-11-30T21:04:05.123Z] --- Capture 1.2.3",
      "[2026-11-30T21:04:05.123Z] hello",
      "[2026-11-30T21:04:05.123Z] oops",
      "[2026-11-30T21:04:05.123Z] [stc-helper] [camera] 30 frames",
      "",
    ].join("\n"));
  });

  test("close puts the streams back", () => {
    const d = dir();
    const s = fakeStream();
    const original = s.write;
    const log = installLogFile(d, { streams: [s], now })!;
    expect(s.write).not.toBe(original);
    log.close();
    expect(s.write).toBe(original);
    s.write("after\n");
    expect(readFileSync(join(d, LOG_FILE_NAME), "utf8")).toBe("");
  });

  test("appends to an existing log across launches", () => {
    const d = dir();
    writeFileSync(join(d, LOG_FILE_NAME), "earlier\n");
    const log = installLogFile(d, { header: "second launch", now })!;
    logs.push(log);
    expect(readFileSync(join(d, LOG_FILE_NAME), "utf8")).toBe("earlier\n[2026-11-30T21:04:05.123Z] second launch\n");
  });

  test("a log past the cap at launch becomes the previous log", () => {
    const d = dir();
    writeFileSync(join(d, LOG_FILE_NAME), "x".repeat(200));
    const log = installLogFile(d, { header: "fresh", maxBytes: 100, now })!;
    logs.push(log);
    expect(readFileSync(join(d, LOG_PREVIOUS_NAME), "utf8")).toBe("x".repeat(200));
    expect(readFileSync(join(d, LOG_FILE_NAME), "utf8")).toBe("[2026-11-30T21:04:05.123Z] fresh\n");
  });

  test("the cap holds while running: a long session never grows the file past it", () => {
    const d = dir();
    const log = installLogFile(d, { maxBytes: 400, now })!;
    logs.push(log);
    for (let i = 0; i < 100; i++) log.write(`line ${i}\n`);
    const current = readFileSync(join(d, LOG_FILE_NAME), "utf8");
    expect(Buffer.byteLength(current)).toBeLessThanOrEqual(400);
    expect(current).toContain("line 99");
    expect(existsSync(join(d, LOG_PREVIOUS_NAME))).toBe(true);
  });

  test("a folder that cannot be made gives no log, not a throw", () => {
    const d = dir();
    const file = join(d, "not-a-dir");
    writeFileSync(file, "");
    expect(installLogFile(join(file, "logs"))).toBeUndefined();
  });

  test("a write after the file is gone is dropped, not thrown", () => {
    const d = dir();
    const s = fakeStream();
    const log = installLogFile(d, { streams: [s], now })!;
    logs.push(log);
    rmSync(d, { recursive: true, force: true });
    expect(() => { s.write("still fine\n"); log.write("and this\n"); }).not.toThrow();
    expect(s.seen).toEqual(["still fine\n"]);
  });
});

describe("rotateIfLarge", () => {
  test("leaves a small log alone", () => {
    const d = dir();
    writeFileSync(join(d, LOG_FILE_NAME), "small");
    expect(rotateIfLarge(d, 100)).toBe(false);
    expect(existsSync(join(d, LOG_PREVIOUS_NAME))).toBe(false);
  });
});

describe("main wires it in", () => {
  const read = (p: string) => readFileSync(join(__dirname, p), "utf8");
  test("log-boot is main.ts's SECOND import, right after seams-boot", () => {
    const imports = read("../src/main.ts").split("\n").filter((l) => l.startsWith("import "));
    expect(imports[0]).toMatch(/^import "\.\/seams-boot\.js";/);
    expect(imports[1]).toMatch(/from "\.\/log-boot\.js";/);
  });
  test("log-boot installs only in a packaged build", () => {
    expect(read("../src/log-boot.ts")).toMatch(/if \(!app\.isPackaged\) return undefined;/);
  });
});
