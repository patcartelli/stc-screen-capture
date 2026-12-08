import Foundation
import AppKit
import CoreGraphics
import AVFoundation

/// Long-running capture helper. Controlled over stdin; reports over stdout.
/// Increment 1: control plane, watchers, lifecycle. Capture lands in increment 2.
final class App {
    static let shared = App()
    enum State: String { case idle, starting, recording, stopping }
    private(set) var state: State = .idle
    private var sessionDir: URL?
    private var startedAtNs: UInt64 = 0
    private var statsTimer: DispatchSourceTimer?
    private var capture: CaptureSession?
    /// In-flight stills (STC-289), retained until each answers. A still never
    /// reads or writes `state`: it is not a recording and must not disturb one.
    private var stills: [ObjectIdentifier: StillCapture] = [:]
    /// Stats run off the main queue on purpose: telemetry must never compete with
    /// the control plane for the queue that dispatches commands.
    private let statsQueue = DispatchQueue(label: "stc.stats")
    private var sigSources: [DispatchSourceSignal] = []
    /// Guards `shutdown` itself, not just the wait inside one call of it.
    /// `SIGINT`/`SIGTERM`/`SIGHUP` handlers run on a CONCURRENT global queue
    /// (STC-304), so two signals arriving close together can call `shutdown`
    /// from two different threads at once. Without this, a second call would
    /// see `state` already `.stopping` from the first, take the immediate
    /// bye-and-exit path, and exit while the first call's stop — the one
    /// actually writing the sidecars — was still in flight: this fix's own
    /// invariant, broken by the fix itself under a double signal.
    private let shutdownLock = NSLock()
    private var shuttingDown = false
    /// Fired once, whenever `state` next becomes `.idle`, by whichever
    /// `stop()` teardown is CURRENTLY in flight (STC-376). Exists for a
    /// caller that finds a stop already running and has no completion of its
    /// own hooked into it — `shutdown()` is the one caller that needs this:
    /// calling `stop()` again while `state == .stopping` would hit its
    /// "not recording" guard and answer immediately, since `.stopping` is
    /// neither `.recording` nor `.starting`. `shutdown()`'s own body (the one
    /// caller of `addIdleWaiter`) is marshalled onto main now — see its own
    /// doc comment — so `notifyIdle()` (always called from `stop()`'s
    /// completion, also on main) never actually races `addIdleWaiter` in
    /// practice; this lock is kept anyway, cheaply, so neither is load-
    /// bearing on staying on main forever.
    private let idleWaitersLock = NSLock()
    private var idleWaiters: [() -> Void] = []

    func boot() {
        installSignalHandlers()
        startHeartbeat()
        Watchers.shared.start()
        Watchers.shared.onDisplayChange = { [weak self] _, _ in
            // STC-235: the take survives any display change it can. The
            // session debounces the burst CG sends, classifies it, and either
            // refits the stream into the same display.mp4 at its fixed size
            // or asks to be stopped (`onRefitFailed`, wired per session in
            // start). A change while `.starting`/`.stopping` is ignored, as
            // it always was. Watchers' own `display-reconfigured` warning
            // still goes out for every callback, recording or not.
            guard let self = self, self.state == .recording, let session = self.capture else { return }
            session.displayChanged()
        }
        // Found 2026-09-25 chasing a report that a mid-take mic unplug ended
        // the WHOLE recording: this callback existed and fired, but was never
        // assigned, so a mic disconnect had no reaction at all beyond the
        // generic, ambiguous `device-disconnected` IPC warning `Watchers`
        // itself already sends. `CaptureSession.handleMicDisconnected` is the
        // real fix — it tears down ONLY the mic subsystem and leaves video
        // running — this closure just routes a live disconnect to it, the
        // same shape `onDisplayChange` above already has for its own
        // subsystem. The camera got the identical fix the same day
        // (`handleCameraDisconnected`), once the mic one was found to have
        // no camera counterpart at all: this callback fires for EITHER
        // device, and each handler no-ops on a uid that isn't its own
        // subsystem's — `handleMicDisconnected` against `wantMicUid`,
        // `handleCameraDisconnected` against the camera's own
        // `currentDeviceUid()` (see that method's comment for why those two
        // checks can't be the same shape).
        Watchers.shared.onDeviceChange = { [weak self] action, uid, _ in
            guard let self = self, action == "disconnected", self.state == .recording else { return }
            self.capture?.handleMicDisconnected(uid: uid)
            self.capture?.handleCameraDisconnected(uid: uid)
        }
        IO.send("ready", ["pid": ProcessInfo.processInfo.processIdentifier,
                          "timebase": Clock.describe,
                          "protocol": 1])
        IO.readCommands { [weak self] cmd in self?.handle(cmd) }
    }

    private func handle(_ cmd: [String: Any]) {
        let seq = cmd["seq"] as? Int
        switch cmd["cmd"] as? String ?? "" {
        case "status":
            IO.send("status", seq: seq,
                    ["state": state.rawValue,
                     "session": sessionDir?.path as Any,
                     "elapsedMs": state == .recording ? (Clock.nowNs() - startedAtNs) / 1_000_000 : 0])
        case "devices":
            Watchers.enumerateDevices { IO.send("devices", seq: seq, $0) }
        case "camera-probe":
            // Status only — never opens a device. Opening one here would light
            // the camera LED on every `npm test` run.
            let auth: String
            switch AVCaptureDevice.authorizationStatus(for: .video) {
            case .authorized:    auth = "authorized"
            case .denied:        auth = "denied"
            case .restricted:    auth = "restricted"
            case .notDetermined: auth = "notDetermined"
            @unknown default:    auth = "unknown"
            }
            let devices = AVCaptureDevice.DiscoverySession(
                deviceTypes: [.builtInWideAngleCamera, .externalUnknown],
                mediaType: .video, position: .unspecified).devices.map { $0.localizedName }
            IO.send("camera-probe", seq: seq, ["auth": auth, "devices": devices])
        case "permissions":
            // STC-476: the app's permissions panel. Reads only; never prompts.
            IO.send("permissions", seq: seq, Permissions.report())
        case "request-permission":
            // STC-476/518: raises macOS's own prompt when it has never asked.
            // State-free, like `permissions`: it touches no take.
            let grant = cmd["grant"] as? String ?? ""
            // The reply waits for the answer: the microphone and camera
            // prompts are asynchronous, and a reply sent before the person
            // has chosen would report "notDetermined" for a grant they just gave.
            let known = Permissions.request(grant) {
                IO.send("permissions", seq: seq, Permissions.report())
            }
            if !known {
                IO.send("error", seq: seq, ["code": "bad-request", "detail": "unknown grant \(grant)"])
            }
        case "prime-capture":
            // STC-522: a throwaway stream so macOS's picker-bypass consent
            // comes up now, not inside the first take. Idle only: during a take
            // the consent has already been asked, and a second stream would be
            // a second recording indicator for nothing.
            guard state == .idle, !CapturePrime.running else {
                IO.send("error", seq: seq, ["code": "bad-state",
                                            "detail": "prime-capture needs an idle helper with no prime running"]); return
            }
            CapturePrime.run(holdMs: cmd["holdMs"] as? Int ?? CapturePrime.defaultHoldMs) { result in
                switch result {
                case .success(let o): IO.send("primed", seq: seq, o)
                case .failure(let e): IO.send("error", seq: seq, ["code": e.code, "detail": e.detail])
                }
            }
        case "camera-warm":
            // Opens the camera ahead of Record so it is already running at the
            // take's t0 (a cold open took 1.1 to 1.6 s). The app sends it when the
            // countdown begins. Idle only: a take that is starting or running
            // owns the camera. The reply waits for the open, which can take
            // seconds, so it is answered off the main thread's work.
            guard state == .idle else {
                IO.send("error", seq: seq, ["code": "bad-state", "detail": "camera-warm needs an idle helper"]); return
            }
            WarmCamera.shared.warmUp(deviceUid: cmd["deviceUid"] as? String,
                                     holdSeconds: (cmd["holdMs"] as? Double).map { $0 / 1000 } ?? WarmCamera.defaultHoldSeconds) { result in
                switch result {
                case .success(let o):
                    IO.send("camera-warmed", seq: seq, ["device": o.name, "uid": o.uid, "openMs": o.openMs])
                case .failure(let e):
                    let code = (e as? CameraError)?.code ?? (e as? CameraWarmError)?.code ?? "camera-failed"
                    IO.send("error", seq: seq, ["code": code, "detail": "\(e)"])
                }
            }
        case "camera-release":
            // The countdown was cancelled, or the camera was switched off: put the
            // warm camera away. Always answers; releasing nothing is not an error.
            WarmCamera.shared.release()
            IO.send("camera-released", seq: seq, [:])
        case "camera-preview-start":
            // STC-638: a live camera view as JPEG frames on the lossy channel,
            // for the Record options bar's camera menu and Settings > Camera.
            // Idle only; never a take. The reply waits for the session to run
            // (a cold open can take seconds); the first frame is a later event.
            if let refusal = previewStartRefusal(idle: state == .idle) {
                IO.send("error", seq: seq, ["code": refusal.code, "detail": refusal.detail]); return
            }
            CameraPreview.shared.start(deviceUid: cmd["deviceUid"] as? String) { result in
                switch result {
                case .success(let o):
                    IO.send("camera-preview-started", seq: seq, ["device": o.name, "uid": o.uid, "openMs": o.openMs])
                case .failure(let e):
                    let code = (e as? CameraError)?.code ?? (e as? CameraWarmError)?.code ?? "camera-failed"
                    IO.send("error", seq: seq, ["code": code, "detail": "\(e)"])
                }
            }
        case "camera-preview-stop":
            // Always answers; stopping nothing is not an error.
            let was = CameraPreview.shared.stop(reason: .stopped)
            IO.send("camera-preview-stopped", seq: seq, ["reason": PreviewStopReason.stopped.rawValue, "wasRunning": was])
        case "capture-still":
            captureStill(cmd, seq: seq)
        case "recognize-text":
            recognizeText(cmd, seq: seq)
        case "warm-text":
            // STC-572. State-free; a second while one runs answers at once.
            TextWarm.run { result in
                DispatchQueue.main.async {
                    switch result {
                    case .success(let o): IO.send("text-warmed", seq: seq, o)
                    case .failure(let e): IO.send("error", seq: seq, ["code": "warm-failed", "detail": "\(e)"])
                    }
                }
            }
        case "make-poster":
            // STC-671. State-free: a recording's Library picture, one frame as poster.jpg.
            Poster.run(cmd) { result in
                DispatchQueue.main.async {
                    switch result {
                    case .success(let o): IO.send("poster-made", seq: seq, o)
                    case .failure(let e): IO.send("error", seq: seq, ["code": "poster-failed", "detail": e.reason])
                    }
                }
            }
        case "copy-file":
            // STC-488. State-free, like export-still: copying a finished
            // render must never be refused because a take happens to be running.
            switch CopyFile.copy(cmd) {
            case .success(let o): IO.send("copied-file", seq: seq, o)
            case .failure(let e):
                let code = e.reason == "NSPasteboard refused the file" ? "pasteboard-failed" : "copy-refused"
                IO.send("error", seq: seq, ["code": code, "detail": e.reason])
            }
        case "pick-color":
            // STC-627. State-free (see ColorPick.swift). The reply waits for the
            // person, so it is answered from the sampler's callback.
            ColorPick.run { result in
                switch result {
                case .success(let o): IO.send("color-picked", seq: seq, o)
                case .failure(let e): IO.send("error", seq: seq, ["code": e.code, "detail": e.detail])
                }
            }
        case "pasteboard-files":
            IO.send("pasteboard-files", seq: seq, ["paths": CopyFile.files(), "changeCount": CopyFile.changeCount()])
        case "export-still":
            // The one way out (STC-293). Deliberately state-free, like
            // capture-still: exporting a still during a recording must not be
            // able to disturb the take, and refusing one because a take is
            // running would make the feature useless exactly when it is most
            // wanted.
            StillExport.run(cmd) { result in
                DispatchQueue.main.async {
                    switch result {
                    case .success(let o): IO.send("exported-still", seq: seq, o)
                    case .failure(let e): IO.send("error", seq: seq, ["code": e.code, "detail": e.description])
                    }
                }
            }
        case "wallpaper":
            // STC-628. State-free like capture-still: the still editor may ask
            // during a recording. A bad request is refused by its own code
            // before anything is read; any read that fails is one code.
            switch parseWallpaperRequest(cmd) {
            case .failure(let e):
                IO.send("error", seq: seq, ["code": e.code, "detail": e.description])
            case .success(let req):
                WallpaperVerb.run(req) { result in
                    DispatchQueue.main.async {
                        switch result {
                        case .success(let o): IO.send("wallpaper", seq: seq, o)
                        case .failure(let f):
                            IO.send("error", seq: seq, ["code": "wallpaper-unavailable", "detail": f.description])
                        }
                    }
                }
            }
        case "windows":
            WindowList.enumerate { result in
                DispatchQueue.main.async {
                    switch result {
                    case .success(let o): IO.send("windows", seq: seq, o)
                    case .failure(let e): IO.send("error", seq: seq, ["code": e.code, "detail": e.description])
                    }
                }
            }
        case "cursor-probe":
            // STC-309 increment 0: the spike, as a command, so it measures the
            // production sampler in the production process. Idle only — a
            // recording's own sampler already owns the tap thread.
            guard state == .idle else {
                IO.send("error", seq: seq, ["code": "bad-state", "detail": "cursor-probe needs an idle helper"]); return
            }
            let ms = cmd["ms"] as? Int ?? 20_000
            let onMain = cmd["onMain"] as? Bool ?? false
            let interval = (cmd["intervalMs"] as? Double).map { $0 / 1000 } ?? CaptureSession.cursorSampleIntervalSeconds
            CursorProbe.run(ms: ms, intervalSeconds: interval, onMain: onMain) { report in
                IO.send("cursor-probe", seq: seq, report)
            }
        case "start":
            start(cmd, seq: seq)
        case "stop":
            stop(seq: seq)
        case "pause":
            setPaused(true, seq: seq)
        case "resume":
            setPaused(false, seq: seq)
        case "quit":
            shutdown(reason: "quit", exitCode: 0, seq: seq)
        case let other:
            IO.send("error", seq: seq, ["code": "unknown-command", "cmd": other])
        }
    }

    private func start(_ cmd: [String: Any], seq: Int?) {
        guard state == .idle else {
            IO.send("error", seq: seq, ["code": "bad-state", "detail": "cannot start while \(state.rawValue)"]); return
        }
        // STC-638: a take owns the camera. A running preview lets go of its output
        // first (the session stays: the take adopts or releases it).
        CameraPreview.shared.detachForTake()
        // STC-370: what to capture — the whole display (unchanged), a region
        // of one, or a window — is parsed once, the same way capture-still's
        // request is (parseStillRequest). Answers before touching
        // ScreenCaptureKit, so a malformed request costs no grant and no time.
        let request: StartRequest
        switch parseStartRequest(cmd) {
        case .failure(let e):
            IO.send("error", seq: seq, ["code": e.code, "detail": e.description]); return
        case .success(let r):
            request = r
        }
        let url = URL(fileURLWithPath: request.dir)
        // Noted before creating: a session dir we made and never wrote to gets
        // cleaned up on failure, so a denied grant does not litter the user's
        // recordings folder with empty takes. A pre-existing dir is never touched.
        let dirExistedBefore = FileManager.default.fileExists(atPath: url.path)
        do { try FileManager.default.createDirectory(at: url, withIntermediateDirectories: true) }
        catch { IO.send("error", seq: seq, ["code": "mkdir-failed", "detail": "\(error)"]); return }

        state = .starting
        sessionDir = url
        startedAtNs = Clock.nowNs()

        let session = CaptureSession(dir: url, t0Ns: startedAtNs)
        capture = session
        // STC-306: a stream that dies after `started` ends the take the way an
        // unrefittable display change does (`onRefitFailed`, below). Set per
        // session rather than once, because the session is per take; the
        // identity check keeps a stale session's late callback from stopping
        // a later take. `didStopWithError` has already sent the
        // `stream-stopped` warning by the time this runs.
        session.onStreamDied = { [weak self, weak session] _ in
            DispatchQueue.main.async {
                guard let self, let session,
                      self.state == .recording, self.capture === session else { return }
                self.stop(reason: "stream-stopped")
            }
        }
        // STC-370: a window-scope take's own window resizing or closing ends
        // the take the same way — through App.stop(), never through the
        // session's own stop() directly, for the identical reason onStreamDied
        // is wired this way rather than calling session.stop() from inside
        // CaptureSession: App.stop() is what resets App.state and sends the
        // client its "stopped" reply.
        session.onWindowChanged = { [weak self, weak session] reason in
            DispatchQueue.main.async {
                guard let self, let session,
                      self.state == .recording, self.capture === session else { return }
                self.stop(reason: reason)
            }
        }
        // STC-235: a display change the session could not refit — the
        // captured display gone, a region no longer inside it, a refit that
        // never produced a frame — ends the take through App.stop() with the
        // classifier's reason, the same way and for the same reason as the
        // two callbacks above. The identity check is what the display path
        // lacked before: a stale session's late refit cannot stop a later take.
        session.onRefitFailed = { [weak self, weak session] reason in
            DispatchQueue.main.async {
                guard let self, let session,
                      self.state == .recording, self.capture === session else { return }
                self.stop(reason: reason)
            }
        }
        // STC-527: the disk filled or the display writer failed. Same route
        // and same identity check as the three above; the reason
        // (`disk-full` / `error`) is decided in DiskDecisions.swift.
        session.onWriterStopped = { [weak self, weak session] reason in
            DispatchQueue.main.async {
                guard let self, let session,
                      self.state == .recording, self.capture === session else { return }
                self.stop(reason: reason)
            }
        }
        // STC-419: the keyboard layout is read HERE because this is main (every
        // command arrives via IO.readCommands' `DispatchQueue.main.async`) and
        // the Text Input Source APIs require it; `begin()` runs on
        // ScreenCaptureKit's callback queue. See KeyLayout.swift.
        let keyLayout = request.keys ? KeyLayoutSnapshot() : nil
        session.start(request: request, keyLayout: keyLayout) { [weak self] result in
            DispatchQueue.main.async {
                guard let self else { return }
                switch result {
                case .success(let info):
                    // A stop may have arrived while the async start was in
                    // flight (STC-305): `stop` answers seq 2 immediately
                    // against a session whose stream is still nil — nothing
                    // to tear down yet — sets state back to .idle, and only
                    // THEN does SCShareableContent's callback actually run,
                    // calling begin(): a real stream and event tap start for
                    // the first time, on the SAME session object, after the
                    // client was already told it was stopped. Silently
                    // returning here left seq 1 unanswered for the client's
                    // full 30 s timeout while that stream and tap kept
                    // running for the rest of the process's life — the tap
                    // thread holds `session` strongly inside CFRunLoopRun,
                    // so nothing ever frees it, and every subsequent mouse
                    // event is appended to a struct nothing will read again.
                    // Every request answers exactly once; this one still
                    // needs to, and the stream this branch just started
                    // still needs to be torn down. `session`, not
                    // `self.capture` (already nil, in the plain case below)
                    // — this closure's own strong reference is the only
                    // thing that still points at it.
                    //
                    // `self.capture === session`, not state alone: a stop
                    // that raced this SAME session can be followed by a
                    // fresh start on a DIFFERENT one before this stray
                    // success arrives. State alone reads `.starting` again
                    // for that new session and would wrongly promote this
                    // stale reply to "recording", then tear the new,
                    // legitimately-requested session down the moment ITS OWN
                    // success later found state already claimed. Checking
                    // identity keeps a stale session's completion from ever
                    // being mistaken for the one `self` is currently tracking.
                    guard self.state == .starting, self.capture === session else {
                        // Since `CaptureSession.stop()` coalesces, this returns the
                        // first stop's stats and tears nothing down. A stream that
                        // came up after that stop was already torn down inside the
                        // session (`abandonIfStoppedDuringStart`) before this success
                        // was sent. Kept for a stale session nothing has stopped yet.
                        session.stop(reason: "stopped-during-start") { _ in }
                        IO.send("error", seq: seq,
                                ["code": "stopped-during-start",
                                 "detail": "stop arrived before start finished"])
                        return
                    }
                    self.state = .recording
                    var o: [String: Any] = ["dir": url.path, "t0Ns": self.startedAtNs]
                    o.merge(info) { a, _ in a }
                    IO.send("started", seq: seq, o)
                case .failure(let err):
                    // A start that fails before the camera was ever adopted leaves the
                    // warm one running; nothing else would stop it for 20 s.
                    WarmCamera.shared.release()
                    let ce = err as? CaptureError
                    IO.send("error", seq: seq,
                            ["code": ce?.code ?? "start-failed",
                             "detail": ce.map { $0.description } ?? "\(err)"])
                    // Scoped to THIS closure's own `url`/`dirExistedBefore`, so it
                    // is correct regardless of which session is currently tracked.
                    if !dirExistedBefore { App.removeIfNothingWorthKeeping(url) }
                    // `self.capture === session`, not unconditional (STC-310,
                    // the sibling of STC-305's identical fix a few lines up):
                    // a stop-then-restart can leave THIS closure's session
                    // stale by the time its failure finally arrives — e.g. the
                    // 15 s `startTimeoutSeconds` backstop firing well after a
                    // newer session has since started and is actively
                    // recording. Resetting state unconditionally would tell
                    // `App` it is idle with no session while that newer one is
                    // still live and unreachable — the exact "leaked running
                    // capture" bug class STC-305 fixed in the `.success`
                    // branch, reached here through a stale `.failure` instead
                    // of a stale success.
                    guard self.capture === session else { return }
                    // Leave the helper usable: a denied permission must not
                    // wedge the process, it must be retryable after granting.
                    self.capture = nil
                    self.sessionDir = nil
                    self.state = .idle
                }
            }
        }
    }

    /// A failed start still leaves the writer's zero-byte display.mp4 behind,
    /// so "is the directory empty?" is not the right question — "does it hold
    /// anything worth keeping?" is. Only ever removes a directory we created
    /// whose contents are all empty files; a pre-existing one is never passed
    /// in. Shared by `start` and `capture-still`, so a denied grant litters
    /// neither the recordings folder nor a stills folder with empty takes.
    static func removeIfNothingWorthKeeping(_ url: URL) {
        let fm = FileManager.default
        guard let entries = try? fm.contentsOfDirectory(atPath: url.path),
              entries.allSatisfy({ name in
                  let attrs = try? fm.attributesOfItem(atPath: url.appendingPathComponent(name).path)
                  return (attrs?[.size] as? Int ?? 1) == 0
              })
        else { return }
        try? fm.removeItem(at: url)
    }

    /// `capture-still` (STC-289): one frame, its own directory, its own
    /// document. Allowed in EVERY state, recording included — that is the
    /// point — and it neither reads nor changes `state`. Validation answers
    /// before anything touches ScreenCaptureKit, so a bad request costs no
    /// grant and no time (ipc.test.ts covers those on a machine with neither).
    private func captureStill(_ cmd: [String: Any], seq: Int?) {
        let req: StillRequest
        switch parseStillRequest(cmd) {
        case .failure(let e):
            IO.send("error", seq: seq, ["code": e.code, "detail": e.description]); return
        case .success(let r):
            req = r
        }
        let url = URL(fileURLWithPath: req.dir)
        let dirExistedBefore = FileManager.default.fileExists(atPath: url.path)
        do { try FileManager.default.createDirectory(at: url, withIntermediateDirectories: true) }
        catch { IO.send("error", seq: seq, ["code": "mkdir-failed", "detail": "\(error)"]); return }

        let still = StillCapture(request: req, output: .shot(dir: url))
        stills[ObjectIdentifier(still)] = still
        still.run { [weak self] result in
            DispatchQueue.main.async {
                self?.stills[ObjectIdentifier(still)] = nil
                switch result {
                case .success(let o):
                    IO.send("still", seq: seq, o)
                case .failure(let e):
                    IO.send("error", seq: seq, ["code": e.code, "detail": e.description])
                    if !dirExistedBefore { App.removeIfNothingWorthKeeping(url) }
                }
            }
        }
    }

    /// `recognize-text` (STC-572): `capture-still`'s scope and capture, then
    /// Vision in memory. No directory, nothing written; state-free for the
    /// same reasons as a still.
    private func recognizeText(_ cmd: [String: Any], seq: Int?) {
        let req: StillRequest
        switch parseTextRequest(cmd) {
        case .failure(let e):
            IO.send("error", seq: seq, ["code": e.code, "detail": e.description]); return
        case .success(let r):
            req = r
        }
        let still = StillCapture(request: req, output: .text)
        stills[ObjectIdentifier(still)] = still
        still.run { [weak self] result in
            DispatchQueue.main.async {
                self?.stills[ObjectIdentifier(still)] = nil
                switch result {
                case .success(let o): IO.send("text-recognized", seq: seq, o)
                case .failure(let e): IO.send("error", seq: seq, ["code": e.code, "detail": e.description])
                }
            }
        }
    }

    /// `completion` fires after the stop has fully answered — after
    /// `IO.send("stopped", ...)`, not before — so a caller that needs to know
    /// the take is actually finished (shutdown, STC-304) has something to
    /// wait on. Every existing caller ignores it and behaves exactly as
    /// before.
    private func stop(seq: Int? = nil, reason: String = "user", completion: (() -> Void)? = nil) {
        guard state == .recording || state == .starting else {
            IO.send("error", seq: seq, ["code": "bad-state", "detail": "not recording"])
            completion?()
            return
        }
        state = .stopping
        let dir = sessionDir?.path
        let elapsed = (Clock.nowNs() - startedAtNs) / 1_000_000

        guard let session = capture else {
            IO.send("stopped", seq: seq, ["dir": dir as Any, "elapsedMs": elapsed, "reason": reason])
            sessionDir = nil; state = .idle
            completion?()
            notifyIdle()
            return
        }
        session.stop(reason: reason) { [weak self] stats in
            DispatchQueue.main.async {
                var o: [String: Any] = ["dir": dir as Any, "elapsedMs": elapsed, "reason": reason]
                o.merge(stats) { a, _ in a }
                IO.send("stopped", seq: seq, o)
                self?.capture = nil
                self?.sessionDir = nil
                self?.state = .idle
                completion?()
                self?.notifyIdle()
            }
        }
    }

    /// Pause and resume (STC-240).
    ///
    /// Deliberately NOT a new `State` case: a paused take is still
    /// `.recording`. Adding `.paused` would mean auditing every
    /// `state == .recording` site in this file, and that is precisely the
    /// mistake STC-376 cost a take its moov atom for — `shutdown()`'s guard
    /// read `.recording || .starting` and fell through neither once the state
    /// had reached `.stopping`.
    ///
    /// Idempotent. `changed` reports whether this call did anything, so a
    /// caller that cares can tell; the pill does not, because a double-click
    /// on a pause button is not an error worth a dialog.
    private func setPaused(_ want: Bool, seq: Int?) {
        guard state == .recording, let capture else {
            IO.send("error", seq: seq,
                    ["code": "bad-state",
                     "detail": "cannot \(want ? "pause" : "resume") while \(state.rawValue)"])
            return
        }
        let changed = want ? capture.pause() : capture.resume()
        IO.send(want ? "paused" : "resumed", seq: seq,
                ["paused": capture.isPaused, "changed": changed])
    }

    /// See `idleWaiters`'s own doc comment (STC-376).
    private func notifyIdle() {
        idleWaitersLock.lock()
        let waiters = idleWaiters
        idleWaiters = []
        idleWaitersLock.unlock()
        for w in waiters { w() }
    }

    private func addIdleWaiter(_ f: @escaping () -> Void) {
        idleWaitersLock.lock()
        idleWaiters.append(f)
        idleWaitersLock.unlock()
    }

    /// Periodic stats make thermal throttling observable rather than inferred.
    /// Phase 0 saw 6K H.264 fade from 18.7 to 12.1 fps across a longer benchmark.
    /// Liveness + capture telemetry, from boot until exit. Deliberately not
    /// gated on recording: a parent that only hears from the helper while
    /// recording cannot distinguish a healthy idle helper from a wedged one.
    ///
    /// Lossy on purpose — IO.stat never blocks, so a stalled consumer cannot
    /// back-pressure the capture graph. Never IO.send from anywhere near here.
    private func startHeartbeat() {
        let ms = max(1, Self.statsIntervalMs)
        let t = DispatchSource.makeTimerSource(queue: statsQueue)
        t.schedule(deadline: .now() + .milliseconds(ms), repeating: .milliseconds(ms))
        // `state`, `startedAtNs` and `capture` are main-queue-owned (see
        // `shutdown`'s doc comment), so they are read on main, never here.
        // The hop is `async`: main never waits on `statsQueue`, but a `sync`
        // from here would still stall telemetry behind any busy main turn
        // for no reason. `capture.stats()` takes the session's own lock and
        // goes back to `statsQueue`, so main never pays for it.
        t.setEventHandler { [weak self] in
            DispatchQueue.main.async {
                guard let self else { return }
                var o: [String: Any] = ["state": self.state.rawValue]
                if self.state == .recording {
                    o["elapsedMs"] = (Clock.nowNs() - self.startedAtNs) / 1_000_000
                    o["paused"] = self.capture?.isPaused ?? false
                }
                let capture = self.capture
                self.statsQueue.async {
                    if let s = capture?.stats() { o.merge(s) { a, _ in a } }
                    IO.stat("stats", o)
                }
            }
        }
        t.resume()
        statsTimer = t
    }

    /// `--stats-interval-ms N`, read once at launch. Electron sets it at spawn.
    static let statsIntervalMs: Int = {
        let a = CommandLine.arguments
        guard let i = a.firstIndex(of: "--stats-interval-ms"), i + 1 < a.count,
              let v = Int(a[i + 1]) else { return 2000 }
        return max(1, v)
    }()

    /// Phase 0 §2a: being killed while holding a capture device wedged CoreAudio system-wide.
    /// Background queue on purpose — these must fire even if the main thread is blocked.
    /// Leaves a trace when the process is killed by a fault rather than asked to
    /// stop. SIGSEGV/SIGBUS/SIGILL/SIGABRT do not go through the graceful path,
    /// so without this the parent sees only a signal number — which is exactly
    /// what three CI crashes produced (STC-254).
    ///
    /// Deliberately minimal: only async-signal-safe work. `write(2)` to fd 2 is
    /// safe; anything that allocates, locks, or formats is not, and a crash
    /// handler that crashes tells you even less than none.
    private func installCrashHandlers() {
        // SIGTRAP is here because it is how a Swift runtime trap and a CoreFoundation
        // assertion arrive, and both STC-254 crash reports were EXC_BREAKPOINT/SIGTRAP
        // rather than SIGSEGV. Without it the helper died mute for the variant that
        // actually reached CI, which is the blindness this handler exists to remove.
        for sig in [SIGSEGV, SIGBUS, SIGILL, SIGFPE, SIGABRT, SIGTRAP] {
            signal(sig) { received in
                let name: StaticString
                // Every installed signal is named explicitly and the fallback says
                // it does not know. The previous `default: "SIGABRT"` would have
                // labelled any signal added above as SIGABRT — a diagnostic that
                // lies is worse than one that admits ignorance.
                switch received {
                case SIGSEGV: name = "SIGSEGV\n"
                case SIGBUS:  name = "SIGBUS\n"
                case SIGILL:  name = "SIGILL\n"
                case SIGFPE:  name = "SIGFPE\n"
                case SIGABRT: name = "SIGABRT\n"
                case SIGTRAP: name = "SIGTRAP\n"
                default:      name = "UNKNOWN\n"
                }
                let prefix: StaticString = "[helper] FATAL signal "
                prefix.withUTF8Buffer { _ = write(2, $0.baseAddress, $0.count) }
                name.withUTF8Buffer { _ = write(2, $0.baseAddress, $0.count) }
                // Restore the default and re-raise so the OS still writes a
                // crash report — the stack trace lives there, not here.
                signal(received, SIG_DFL)
                raise(received)
            }
        }
    }

    private func installSignalHandlers() {
        installCrashHandlers()
        for sig in [SIGINT, SIGTERM, SIGHUP] {
            signal(sig, SIG_IGN)
            let src = DispatchSource.makeSignalSource(signal: sig,
                        queue: DispatchQueue.global(qos: .userInitiated))
            src.setEventHandler { [weak self] in
                self?.shutdown(reason: "signal-\(sig)", exitCode: 128 + sig)
            }
            src.resume()
            sigSources.append(src)
        }
    }

    /// Margin above `CaptureSession.stopTimeoutSeconds`: that is the bound on
    /// `stop`'s OWN backstop, which writes the sidecars before it answers.
    /// Setting this shutdown backstop to the same number, not a larger one,
    /// is the exact trap CLAUDE.md already names elsewhere in this codebase —
    /// two bounds racing on the same nominal deadline mean the informative
    /// one can lose. This one exists only to catch `stop` never answering at
    /// all (both its own callback AND its own backstop silent); it must not
    /// be what usually fires.
    static let shutdownBackstopMarginSeconds: Double = 5

    /// Before STC-304: this called `stop(reason:)` — asynchronous, answered
    /// via a `DispatchGroup.notify` or `CaptureSession`'s own 20 s backstop —
    /// and exited on the very next line. The process was gone before the
    /// sidecars it triggered were ever written: no `anchors.json`, no
    /// `events.json`, and `display.mp4` with no `moov`. The library called
    /// the result "not a recording". Reached by SIGTERM/SIGINT/SIGHUP,
    /// stdin closing because the parent died, or a `quit` from a client that
    /// did not stop first — the supervisor already stops before sending
    /// `quit` (#64), but nothing upstream of a bare signal or a dead parent
    /// can do that, which is why this is fixed here too.
    ///
    /// Answers exactly once, same shape as `CaptureSession.start`/`stop`:
    /// whichever of `stop`'s own completion or this backstop runs first
    /// wins. `stop` cannot legitimately take longer than
    /// `CaptureSession.stopTimeoutSeconds` to answer — it has that same
    /// bound on itself — so this backstop is not the normal path, only what
    /// keeps the process from hanging forever if `stop` is wedged badly
    /// enough that even ITS OWN backstop cannot run.
    ///
    /// **STC-376**: `state == .stopping` — a stop already in flight, started
    /// by something else (an explicit `stop` command, `onStreamDied`,
    /// `onWindowChanged`, `onRefitFailed`) — used to fall through
    /// the old two-way guard below as neither "recording/starting" (so it
    /// would have exited immediately, before that teardown had written
    /// anything) nor a case `stop()` itself would wait for if called again
    /// (`.stopping` is not `.recording`/`.starting` either, so a second call
    /// would hit `stop()`'s own "not recording" guard and answer at once).
    /// The exact shape that produces: a client sends `stop` and closes the
    /// pipe right behind it — `IO.readCommands` dispatches `handle(stop)`
    /// and the stdin-EOF shutdown onto main in immediate succession — and
    /// the process could exit with `anchors.json`/`events.json` never
    /// written, sometimes even before `display.mp4` got its `moov` atom.
    /// Reproduced live before this fix, not merely reasoned about.
    /// Now a THIRD case: wait on `idleWaiters` for whichever stop is already
    /// running, rather than starting a redundant second one.
    ///
    /// **Review on #139**: `state`/`sessionDir`/`capture` are main-queue-owned
    /// everywhere else — `IO.readCommands` already dispatches `handle(stop)`
    /// and the stdin-EOF shutdown onto main, and `stop()`'s own completions
    /// re-dispatch onto main before touching them. `installSignalHandlers`
    /// was the one caller that did not: SIGINT/SIGTERM/SIGHUP fire on their
    /// own `DispatchSourceSignal` queue, and the body below used to read
    /// `state` and (on the `else` branch) run `stop()`'s synchronous half —
    /// `state = .stopping`, `sessionDir`/`capture` reads and writes — from
    /// there, concurrently with whatever main was doing. Pre-existing (the
    /// code before this ticket called `stop(reason:completion:)` directly
    /// from here too, with the same lack of marshalling), but this ticket is
    /// already rewriting this exact body, so it is marshalled onto main now
    /// rather than left as the one remaining off-main writer.
    func shutdown(reason: String, exitCode: Int32, seq: Int? = nil) {
        IO.log("shutdown: \(reason)")
        shutdownLock.lock()
        let first = !shuttingDown
        shuttingDown = true
        shutdownLock.unlock()
        // A second overlapping call is silently absorbed by the first: this
        // process is exiting exactly once, on the first call's own terms.
        guard first else { return }

        DispatchQueue.main.async { [weak self] in
            guard let self else { return }
            guard self.state != .idle else {
                IO.send("bye", seq: seq, ["reason": reason])
                exit(exitCode)
            }

            let answerLock = NSLock()
            var answered = false
            let finish: () -> Void = {
                answerLock.lock()
                if answered { answerLock.unlock(); return }
                answered = true
                answerLock.unlock()
                IO.send("bye", seq: seq, ["reason": reason])
                exit(exitCode)
            }
            DispatchQueue.global().asyncAfter(
                deadline: .now() + CaptureSession.stopTimeoutSeconds + Self.shutdownBackstopMarginSeconds
            ) { finish() }

            if self.state == .stopping {
                self.addIdleWaiter(finish)
            } else {
                self.stop(reason: reason) { finish() }
            }
        }
    }
}

setbuf(stdout, nil)
IO.boot()
let app = NSApplication.shared
app.setActivationPolicy(.accessory)
App.shared.boot()
app.run()
