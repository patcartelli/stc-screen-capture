/**
 * A packaged build keeps a log file (tester readiness, 2026-11-30).
 *
 * Run from a terminal (`npm run app:start`) everything main says lands on
 * stdout/stderr. A packaged Capture opened from Finder has no terminal, so the
 * same lines went nowhere, and the helper's stderr was kept only as a 16 KiB
 * tail for when it dies. A tester reporting a problem had nothing to attach
 * but a screenshot of Show diagnostics.
 *
 * `installLogFile` tees main's stdout and stderr (so every `console.*` and the
 * `[process]` backstops) into `Capture.log` in the app's logs folder
 * (`~/Library/Logs/Capture` on macOS), and `write` takes anything else that
 * should be kept there, the helper's stderr included. Each line is stamped
 * with the wall-clock time, so it can be lined up with a `.ips` crash report.
 *
 * Bounded: when the file passes `LOG_MAX_BYTES` it becomes
 * `Capture.previous.log` (replacing the older one) and a fresh file starts,
 * at launch and while running. Writes are synchronous so the lines written in
 * the tick before a crash are on disk. A write that fails is dropped; logging
 * must never take the app down.
 *
 * Electron-free, so it is unit-tested without an app; `log-boot.ts` calls it.
 */
import * as fs from "node:fs";
import { join } from "node:path";

export const LOG_FILE_NAME = "Capture.log";
export const LOG_PREVIOUS_NAME = "Capture.previous.log";
export const LOG_MAX_BYTES = 5 * 1024 * 1024;

export interface LogFile {
  readonly path: string;
  /** Append text (any number of lines), each line stamped. */
  write(text: string, prefix?: string): void;
  /** Stop teeing and close the file. */
  close(): void;
}

interface Teeable {
  write: (...args: any[]) => boolean;
}

/** `[2026-11-30T21:04:05.123Z] ` — UTC, to the ms, like the `[tray]` lines (STC-624). */
function stamp(now: Date): string {
  return `[${now.toISOString()}] `;
}

/**
 * Prefix every line of `text` with a time stamp (and `prefix`, if any). A
 * trailing newline does not make an empty stamped line; a chunk with no
 * newline gets one, so two chunks never share a line in the file.
 */
export function stampLines(text: string, now: Date, prefix = ""): string {
  const body = text.endsWith("\n") ? text.slice(0, -1) : text;
  if (body.length === 0) return "";
  const s = stamp(now);
  return body.split("\n").map((l) => `${s}${prefix}${l}`).join("\n") + "\n";
}

function sizeOf(path: string): number {
  try { return fs.statSync(path).size; } catch { return 0; }
}

/** Move `Capture.log` aside if it has passed `maxBytes`. Returns whether it did. */
export function rotateIfLarge(dir: string, maxBytes = LOG_MAX_BYTES): boolean {
  const path = join(dir, LOG_FILE_NAME);
  if (sizeOf(path) < maxBytes) return false;
  try {
    fs.renameSync(path, join(dir, LOG_PREVIOUS_NAME));
    return true;
  } catch {
    return false;
  }
}

export interface InstallOptions {
  /** The first line written, e.g. the app's version and the OS. */
  header?: string;
  /** Streams to tee; main passes `process.stdout` and `process.stderr`. */
  streams?: Teeable[];
  maxBytes?: number;
  now?: () => Date;
}

export function installLogFile(dir: string, opts: InstallOptions = {}): LogFile | undefined {
  const maxBytes = opts.maxBytes ?? LOG_MAX_BYTES;
  const now = opts.now ?? (() => new Date());
  const path = join(dir, LOG_FILE_NAME);
  try {
    fs.mkdirSync(dir, { recursive: true });
  } catch {
    return undefined;
  }
  rotateIfLarge(dir, maxBytes);

  let fd: number | undefined;
  let bytes = 0;
  const open = (): void => {
    try {
      fd = fs.openSync(path, "a");
      bytes = sizeOf(path);
    } catch {
      fd = undefined;
    }
  };
  open();
  if (fd === undefined) return undefined;

  let writing = false;
  const append = (text: string, prefix = ""): void => {
    // Re-entrancy guard: nothing below logs, but a patched stream must never
    // be able to recurse into itself.
    if (fd === undefined || writing) return;
    const out = stampLines(text, now(), prefix);
    if (out.length === 0) return;
    writing = true;
    try {
      if (bytes + Buffer.byteLength(out) > maxBytes) {
        try { fs.closeSync(fd); } catch { /* already gone */ }
        fd = undefined;
        rotateIfLarge(dir, 0);
        open();
        if (fd === undefined) return;
      }
      fs.writeSync(fd, out);
      bytes += Buffer.byteLength(out);
    } catch {
      // Dropped. A full disk or a removed folder must not become a crash.
    } finally {
      writing = false;
    }
  };

  const restores: (() => void)[] = [];
  for (const stream of opts.streams ?? []) {
    const original = stream.write;
    stream.write = function (this: unknown, chunk: unknown, ...rest: unknown[]): boolean {
      try {
        const text = typeof chunk === "string" ? chunk
          : chunk instanceof Uint8Array ? Buffer.from(chunk).toString("utf8") : String(chunk);
        append(text);
      } catch { /* never let the tee break the write */ }
      return original.call(this, chunk, ...rest);
    } as Teeable["write"];
    restores.push(() => { stream.write = original; });
  }

  if (opts.header) append(opts.header);

  return {
    path,
    write: (text, prefix) => append(text, prefix),
    close: () => {
      for (const r of restores.splice(0)) r();
      if (fd !== undefined) {
        try { fs.closeSync(fd); } catch { /* already gone */ }
        fd = undefined;
      }
    },
  };
}
