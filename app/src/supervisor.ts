import { HelperClient, QUIT_GRACE_MS, type HelperLine, type SpawnOptions } from "./helper-client.js";
import type { SupervisorState } from "./supervisor-state.js";

/**
 * Keeps a helper process alive and makes its death legible.
 *
 * The helper holds the capture devices, so its death is never a neutral event:
 * if it dies mid-recording the recording is gone, and the UI must say so rather
 * than quietly returning to an idle-looking state that implies nothing was lost.
 */

// Re-exported from supervisor-state.ts (STC-375) so every existing import of
// `SupervisorState` from here keeps working — this file is still where the
// type conceptually belongs, just not where it is safe to physically live.
export type { SupervisorState };

/**
 * How long `recognize-text` is waited for (STC-572): longer than the default,
 * because the helper's own bound (`StillCapture.textTimeoutSeconds`, 60 s)
 * must answer first. `still-bounds.test.ts` holds the two together.
 */
export const TEXT_REQUEST_TIMEOUT_MS = 65_000;

export interface SupervisorOptions extends SpawnOptions {
  /** restarts tolerated inside `restartWindowMs` before giving up */
  maxRestarts?: number;
  restartWindowMs?: number;
}

type Handler = (payload: any) => void;

export class HelperSupervisor {
  state: SupervisorState = "starting";
  client: HelperClient | undefined;
  pid: number | undefined;

  private readonly handlers = new Map<string, Set<Handler>>();
  private restarts: number[] = [];
  private shuttingDown = false;
  private _recordingDir: string | undefined;

  /** The take a live recording is writing to, or undefined when idle. */
  get recordingDir(): string | undefined { return this._recordingDir; }
  private readyPromise!: Promise<void>;

  private constructor(private readonly bin: string, private readonly opts: SupervisorOptions) {}

  static start(bin: string, opts: SupervisorOptions = {}): HelperSupervisor {
    const s = new HelperSupervisor(bin, opts);
    s.launch();
    return s;
  }

  ready(): Promise<void> { return this.readyPromise; }

  on(ev: string, h: Handler): () => void {
    if (!this.handlers.has(ev)) this.handlers.set(ev, new Set());
    this.handlers.get(ev)!.add(h);
    return () => this.handlers.get(ev)?.delete(h);
  }

  async startRecording(dir: string, params: Record<string, unknown> = {}): Promise<HelperLine> {
    if (!this.client) throw new Error("helper is not running");
    const r = await this.client.request("start", { dir, ...params });
    this._recordingDir = dir;
    this.state = "recording";
    return r;
  }

  /**
   * What the helper can record from: displays (with their global origins),
   * cameras and mics. The helper bounds the enumeration itself and answers
   * `stalled: true` if CoreAudio is wedged, so this never hangs the UI.
   */
  async devices(): Promise<HelperLine> {
    if (!this.client) throw new Error("helper is not running");
    return this.client.request("devices");
  }

  /**
   * The on-screen windows a window shot can name (STC-290).
   *
   * Read fresh every time the overlay opens rather than cached: a window list
   * is stale the moment something is closed or moved, and the overlay is the
   * one place where showing the user a window that is no longer there would
   * hand the capture an id that cannot be honoured.
   */
  async listWindows(): Promise<HelperLine> {
    if (!this.client) throw new Error("helper is not running");
    return this.client.request("windows");
  }

  /**
   * One frame (STC-289). Deliberately NOT routed through the recording state:
   * a still is legal while a take is running, and the whole point of it is
   * that it disturbs nothing.
   */
  async captureStill(params: Record<string, unknown>): Promise<HelperLine> {
    if (!this.client) throw new Error("helper is not running");
    return this.client.request("capture-still", params);
  }

  /**
   * Capture Text (STC-572): `captureStill`'s scope, recognised in memory by
   * Vision. Writes nothing. State-free for the same reasons, and inside the
   * same `StillCapture.timeoutSeconds` bound.
   */
  async recognizeText(params: Record<string, unknown>): Promise<HelperLine> {
    if (!this.client) throw new Error("helper is not running");
    return this.client.request("recognize-text", params, { timeoutMs: TEXT_REQUEST_TIMEOUT_MS });
  }

  /**
   * Pay Vision's first-call cost now (STC-572): ~40 s on a new binary, which
   * is every app update. Sent whenever a helper comes up; nothing waits on it.
   */
  async warmText(): Promise<HelperLine> {
    if (!this.client) throw new Error("helper is not running");
    return this.client.request("warm-text", {}, { timeoutMs: 3 * 60_000 });
  }

  /**
   * Encode a composited still and put it on disk, the pasteboard, or both
   * (STC-293). State-free for the same reason `captureStill` is: copying a
   * still is legal while a take is running, and refusing one because the user
   * happens to be recording would make it useless exactly when it is wanted.
   */
  async exportStill(params: Record<string, unknown>): Promise<HelperLine> {
    if (!this.client) throw new Error("helper is not running");
    return this.client.request("export-still", params);
  }

  /**
   * Write a recording's Library picture, `poster.jpg`, into its folder (STC-671).
   * State-free like `exportStill`: legal during a take. `durationMs` picks the frame.
   */
  async makePoster(dir: string, durationMs: number): Promise<HelperLine> {
    if (!this.client) throw new Error("helper is not running");
    return this.client.request("make-poster", { dir, durationMs });
  }

  /**
   * Put a finished file on the pasteboard as a file reference (STC-488).
   * State-free, like `exportStill`: a copy must not be refused because a take
   * is running.
   */
  async copyFile(path: string): Promise<HelperLine> {
    if (!this.client) throw new Error("helper is not running");
    return this.client.request("copy-file", { path });
  }

  /**
   * Read a display's wallpaper into `dir` as `file` (STC-628), for the still
   * editor's Wallpaper swatch on a shot that has none. State-free like
   * `captureStill`. Rejects with `wallpaper-unavailable` when it cannot.
   */
  async wallpaper(dir: string, displayId: number, file: string): Promise<HelperLine> {
    if (!this.client) throw new Error("helper is not running");
    return this.client.request("wallpaper", { dir, displayId, file });
  }

  /**
   * The system eyedropper loupe (STC-627). State-free, so a pick during a
   * take cannot disturb it. Waits as long as the person holds the loupe up.
   */
  async pickColor(): Promise<HelperLine> {
    if (!this.client) throw new Error("helper is not running");
    return this.client.request("pick-color", {}, { timeoutMs: 10 * 60_000 });
  }

  /** Screen Recording and Input Monitoring as the helper sees them (STC-476). Never prompts. */
  async permissions(): Promise<HelperLine> {
    if (!this.client) throw new Error("helper is not running");
    return this.client.request("permissions", {}, { timeoutMs: 5000 });
  }

  /** Raise macOS's own prompt for one grant, then report again (STC-476/518). */
  async requestPermission(grant: string): Promise<HelperLine> {
    if (!this.client) throw new Error("helper is not running");
    return this.client.request("request-permission", { grant }, { timeoutMs: 5000 });
  }

  /**
   * One throwaway ScreenCaptureKit stream, so macOS's picker-bypass consent
   * comes up now rather than inside the first take (STC-522). Answers
   * `primed` once the stream has stopped. The helper's own backstop is 10 s.
   */
  async primeCapture(): Promise<HelperLine> {
    if (!this.client) throw new Error("helper is not running");
    return this.client.request("prime-capture", {}, { timeoutMs: 15_000 });
  }

  /**
   * Open the camera now so it is already delivering frames when Record fires
   * (a cold open put the camera's first frame 1.1 to 1.6 s behind the screen's).
   * Answers `camera-warmed` once the session runs. Rejects with the helper's
   * code if there is no camera; the take then opens its own, as it always did.
   * The helper releases an unclaimed one itself after `holdMs` (default 20 s).
   */
  async warmCamera(deviceUid?: string, holdMs?: number): Promise<HelperLine> {
    if (!this.client) throw new Error("helper is not running");
    const params: Record<string, unknown> = {};
    if (deviceUid != null) params.deviceUid = deviceUid;
    if (holdMs != null) params.holdMs = holdMs;
    return this.client.request("camera-warm", params, { timeoutMs: 15_000 });
  }

  /** Put a warmed camera away (a cancelled countdown). Always answers. */
  async releaseCamera(): Promise<HelperLine> {
    if (!this.client) throw new Error("helper is not running");
    return this.client.request("camera-release", {}, { timeoutMs: 5_000 });
  }

  /**
   * A live camera view (STC-638): the helper starts sending `camera-preview-frame`
   * lines on the lossy channel, which arrive here as `helper:camera-preview-frame`.
   * Answers `camera-preview-started` once the camera RUNS (a cold open can take
   * seconds, hence the long bound); the first picture is a later event. Rejects
   * with the helper's code: no Camera grant, no such camera, or a take running.
   */
  async startCameraPreview(deviceUid?: string | null): Promise<HelperLine> {
    if (!this.client) throw new Error("helper is not running");
    const params: Record<string, unknown> = {};
    if (deviceUid != null) params.deviceUid = deviceUid;
    return this.client.request("camera-preview-start", params, { timeoutMs: 20_000 });
  }

  /** Stop the live view. Always answers; stopping nothing is not an error. */
  async stopCameraPreview(): Promise<HelperLine> {
    if (!this.client) throw new Error("helper is not running");
    return this.client.request("camera-preview-stop", {}, { timeoutMs: 5_000 });
  }

  /** The file paths on the pasteboard right now: the copy purge's one check. */
  async pasteboardFiles(): Promise<HelperLine> {
    if (!this.client) throw new Error("helper is not running");
    return this.client.request("pasteboard-files", {});
  }

  async stopRecording(): Promise<HelperLine> {
    if (!this.client) throw new Error("helper is not running");
    const dir = this._recordingDir;
    const r = await this.client.request("stop");
    this._recordingDir = undefined;
    this.state = "idle";
    // Never promotes (STC-487): the take stays in temp storage until someone
    // decides on it at the panel. `take-ended` is how main hears about it —
    // `recording-ended` is only for a stop nobody asked for.
    if (dir) this.emit("take-ended", { dir, reason: "stopped" });
    return r;
  }

  private idleCheck: Promise<void> | undefined;

  /**
   * A heartbeat saying "idle" while we believe we are recording (STC-501).
   *
   * Not proof. The heartbeat rides stdout and `started` rides fd3, two pipes
   * with no ordering between them: a line the helper wrote while still idle,
   * before it handled `start`, can be read after `started` on a loaded
   * machine, and believing it ended a live take at 0:00. The reliable channel
   * IS ordered with `start`, so the question is put there; only an `idle` that
   * survives it is the desync the heartbeat exists to heal. An unanswered
   * `status` ends nothing: a helper too wedged to answer is the crash path's
   * to report, not a heartbeat's.
   */
  private confirmIdle(): Promise<void> {
    if (this.idleCheck) return this.idleCheck;
    const c = this.client;
    const dir = this._recordingDir;
    if (!c) return Promise.resolve();
    const check = c.request("status").then((r) => {
      // Still the same take, on the same helper: a stop or respawn while the
      // question was in flight has already settled the matter.
      if (this.client === c && this._recordingDir === dir && r.state === "idle") {
        return this.endRecording("helper-idle");
      }
    }).catch(() => {}).finally(() => { this.idleCheck = undefined; });
    this.idleCheck = check;
    return check;
  }

  /**
   * The recording is over without us asking. Distinct from `recording-lost`:
   * there the helper died and the take is gone, here it stopped cleanly and the
   * partial file is valid and playable.
   */
  private async endRecording(reason: string, line?: HelperLine): Promise<void> {
    if (this.state !== "recording") return;
    const dir = this._recordingDir;
    this._recordingDir = undefined;
    this.state = "idle";
    // Both events, in this order: `take-ended` is "a take is ready to decide
    // on" (every clean stop, asked for or not); `recording-ended` keeps its
    // old meaning — "the helper stopped without being asked" — for the pill,
    // the tray and the main window. `dir` is the TEMP directory in both.
    if (dir) this.emit("take-ended", { dir, reason });
    this.emit("recording-ended", { reason, dir, info: line });
  }

  /**
   * Deliberate teardown. Must not look like a crash.
   *
   * A recording in flight is STOPPED first, and waited for. The helper's own
   * `quit` does not wait for its stop to finish — it starts the teardown and
   * exits — and the 2 s grace below is far shorter than the helper's 20 s
   * stop bound, so quitting mid-take used to leave display.mp4 unfinalised
   * (no moov, unplayable) and the sidecars unwritten, with nothing to say so:
   * Cmd-Q during a recording lost the take silently. The request timeout
   * bounds the wait, the same bound every stop already has.
   */
  async shutdown(): Promise<void> {
    this.shuttingDown = true;
    const c = this.client;
    if (!c) { this.state = "stopped"; return; }
    if (this.state === "recording") await this.stopRecording().catch(() => {});
    const exited = c.waitForExit();
    await c.request("quit").catch(() => {});
    await Promise.race([exited, new Promise((r) => setTimeout(r, QUIT_GRACE_MS))]);
    c.kill();
    this.state = "stopped";
  }

  /** Test seams — a supervisor whose restart path is never exercised is untested. */
  killForTest(): void { this.client?.kill(); }
  markRecordingForTest(dir: string): void { this._recordingDir = dir; this.state = "recording"; }

  private launch(): void {
    const c = HelperClient.spawn(this.bin, this.opts);
    this.client = c;
    this.pid = undefined;
    this.readyPromise = c.ready().then((line) => {
      this.pid = line.pid as number;
      if (this.state !== "recording") this.state = "idle";
      this.emit("ready", line);
    });
    // A helper that dies before `ready` rejects this. Callers who asked
    // (`ready()`) still see the rejection; the death itself is reported
    // through `waitForExit` below. Without a handler here it is an unhandled
    // rejection on every launch nobody awaited — including every respawn.
    this.readyPromise.catch(() => {});

    c.on("*", (line) => this.emit(`helper:${line.ev}`, line));
    c.on("stats", (line) => {
      this.emit("stats", line);
      // The heartbeat carries the helper's own state, which makes it the
      // authority. Reconciling against it heals ANY desync, not just the one
      // we know about — including a `stopped` that never reached us because
      // it raced a respawn.
      if (this.state === "recording" && line.state === "idle") {
        void this.confirmIdle();
      }
    });

    // A stop nobody asked for: the helper decided — the captured display went
    // away, a region no longer fits it, or the stream died. A display change
    // it SURVIVES is a `display-refit` warning, not a stop (STC-235).
    c.on("stopped", (line) => {
      if (typeof line.seq === "number") return;   // answered a request; already handled
      void this.endRecording(String(line.reason ?? "helper-stopped"), line);
    });

    c.waitForExit().then((info) => {
      if (this.shuttingDown) return;

      const now = Date.now();
      const windowMs = this.opts.restartWindowMs ?? 10_000;
      this.restarts = this.restarts.filter((t) => now - t < windowMs);
      this.restarts.push(now);
      // Respawning forever would turn a reproducible crash into a busy loop
      // that looks like the app merely being slow.
      const givingUp = this.restarts.length > (this.opts.maxRestarts ?? 3);

      // The state moves BEFORE anything is emitted (STC-656). Every listener
      // below reconciles against `state` (the pill, the tray), so emitting
      // `recording-lost` while it still read "recording" made each of them a
      // no-op: after a give-up nothing ever moved it again, and the pill sat
      // on screen with a frozen timer and a Stop that refused.
      this.state = givingUp ? "failed" : "starting";

      // A recording in flight when the helper died is lost — the sidecars are
      // written on stop, which never happened. Say so loudly.
      if (this._recordingDir) {
        this.emit("recording-lost", {
          dir: this._recordingDir, ...info,
          // Whatever the helper managed to say on its way out — for a fault
          // signal that is "[helper] FATAL signal SIGSEGV" (STC-254).
          stderr: c.recentStderr.trim() || undefined,
        });
        this._recordingDir = undefined;
      }

      if (givingUp) {
        // With the helper's last words: a binary that could not be spawned
        // at all says so here ("spawn ENOENT"), and nowhere else.
        this.emit("gave-up", { restarts: this.restarts.length, ...info,
                               stderr: c.recentStderr.trim() || undefined });
        return;
      }

      this.launch();
      this.emit("respawned", { ...info, restarts: this.restarts.length });
    });
  }

  private emit(ev: string, payload: unknown): void {
    for (const h of this.handlers.get(ev) ?? []) h(payload);
  }
}
