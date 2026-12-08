import Foundation
import AVFoundation

enum MicError: Error, CustomStringConvertible {
    case notAuthorized(AVAuthorizationStatus)
    case deviceNotFound(uid: String, available: [String])
    case formatUnavailable
    case deviceInputFailed(Error)
    case sessionRefusedInput
    case writerFailed(Error?)

    var description: String {
        switch self {
        case .notAuthorized(let s): return "microphone access is \(s.rawValue), not authorized"
        case .deviceNotFound(let uid, let available):
            let list = available.isEmpty ? "(none)" : available.joined(separator: ", ")
            return "no microphone with uid \(uid) — available: \(list)"
        case .formatUnavailable: return "the chosen microphone reports no active audio format"
        case .deviceInputFailed(let e): return "failed to create a capture input for the microphone: \(e)"
        case .sessionRefusedInput: return "the capture session refused the microphone input"
        case .writerFailed(let e): return "mic writer failed: \(String(describing: e))"
        }
    }

    var code: String {
        switch self {
        case .notAuthorized: return "mic-not-authorized"
        case .deviceNotFound: return "mic-not-found"
        case .formatUnavailable: return "mic-format-unavailable"
        case .deviceInputFailed: return "mic-device-input-failed"
        case .sessionRefusedInput: return "mic-input-refused"
        case .writerFailed: return "mic-writer-failed"
        }
    }
}

/// Microphone capture for one session, writing mic.m4a beside display.mp4
/// (STC-233).
///
/// PTS is used AS-IS, the same rule `CameraCapture` follows and for the same
/// reason: `CMSampleBufferGetPresentationTimeStamp` is already mach host time.
/// A recording session-relative time is `pts_ns - t0Ns`, with no timebase
/// conversion. Measured camera<->mic offset on real hardware: +1.8 ms median —
/// small enough that no correction term belongs here; introducing one would be
/// fitting noise.
///
/// UNLIKE the camera, there is no "pick the best device" ranking
/// (`pickCamera`). The settled decision (phase 0) is that this app must never
/// take the default audio input, or any input, without the user having named
/// it explicitly — auto-grabbing a Bluetooth mic once stalled capture and
/// wedged CoreAudio system-wide. So `start()` takes the device's `uniqueID`
/// and looks it up exactly; an id that does not match anything currently
/// enumerable is a refusal (`mic-not-found`), never a fallback to whatever
/// AVFoundation would otherwise pick.
final class MicCapture: NSObject, AVCaptureAudioDataOutputSampleBufferDelegate {
    private let dir: URL
    private let t0Ns: UInt64
    private let deviceUid: String
    private let queue = DispatchQueue(label: "stc.capture.mic")

    private var session: AVCaptureSession?
    private var writer: AVAssetWriter?
    private let gate = AudioWriterGate()
    private var deviceName = ""
    private var sampleRate: Double = 0
    private var channels = 0
    /// What the device itself reports as its active format — only ever shown
    /// in a warning, never used to configure anything (STC-485).
    private var nativeFormat: MicFormat?
    /// STC-485. Touched only on `queue` (the delegate's serial queue) after
    /// `start()` installs it.
    private var formatGuard: MicFormatGuard?

    /// The take's pause gate (STC-240). This one is the privacy property
    /// rather than symmetry: a pause that left mic.m4a recording would capture
    /// audio the user believes is off. The samples must never reach the file,
    /// not merely be cut from the export.
    private let pauseGate: PauseGate

    private let lock = NSLock()
    /// Mirrors `CameraCapture`'s own guard: never hand the writer a
    /// non-increasing timestamp, independent of what the gate does with it.
    private var monotonicGuardPtsNs: Int64 = -1
    /// first/last describe only samples the gate actually APPENDED — the same
    /// reason `CameraCapture` tracks its own counters instead of trusting what
    /// was merely offered.
    private var firstPtsNs: Int64 = -1
    private var lastPtsNs: Int64 = -1
    private var appended = 0
    /// STC-530: called once, off the lock, when the first sample lands in the file —
    /// the moment this track's start time exists for `anchors.partial.json`. Set before
    /// `start()`; never changed after.
    var onFirstAppend: (() -> Void)?
    /// STC-590: where `start()`'s time went, in ms, and when the first buffer ARRIVED
    /// (relative to t0, stamped before any gate). Reported with `mic-started` and the
    /// first-sample log line so a late mic can be read as "slow open" or "slow first sample".
    private var openTimings: [String: Int] = [:]
    private var firstArrivalRelNs: Int64 = -1
    func timings() -> [String: Int] {
        lock.lock(); defer { lock.unlock() }
        var t = openTimings
        if firstArrivalRelNs >= 0 { t["firstArrivalRelMs"] = Int(firstArrivalRelNs / 1_000_000) }
        return t
    }
    /// The first appended sample's time relative to t0, or -1. Same value as `firstFramePtsNs`.
    func firstSampleRelNs() -> Int64 {
        lock.lock(); defer { lock.unlock() }
        return firstPtsNs
    }
    /// STC-528: called, off the lock, when a silent stretch reaches 10 s (a span now
    /// exists) and when it ends, so `anchors.partial.json` carries it if the helper dies.
    /// Set before `start()`; never changed after.
    var onSilenceChange: (() -> Void)?

    /// Set by `stop()` so the liveness watchdog below cannot warn about a take
    /// that has already ended.
    private var stopped = false
    /// Set when the STC-485 guard ends the mic track, so the watchdog below
    /// does not follow its `mic-format-mismatch` with a second, wrong reason
    /// (a guard that trips on the first buffer leaves `appended` at zero).
    private var formatTripped = false
    /// STC-528: the live level and the take's silent spans. Fed on `queue`, read by
    /// `track()` from any thread, so it lives under `lock` like the counters above.
    private var signal = MicSignalTracker()
    /// `STC_CAPTURE_FAULT=mic-silent`: the MEASURED level reads zero, so the pill's
    /// marker and the sidecar's span can be watched without muting a real mic. The
    /// audio written to mic.m4a is untouched — the fault is in the meter, not the take.
    private static let faultSilent = ProcessInfo.processInfo.environment["STC_CAPTURE_FAULT"] == "mic-silent"

    /// How long a mic may be RUNNING with zero samples before the user is told
    /// — the audio analogue of `CameraCapture.noFramesWarningSeconds` and the
    /// same STC-286 class of failure: a device that opens and reports its own
    /// name while silently delivering nothing looks exactly like success.
    static let noSamplesWarningSeconds: Double = 3

    init(dir: URL, t0Ns: UInt64, deviceUid: String, pauseGate: PauseGate) {
        self.dir = dir
        self.t0Ns = t0Ns
        self.deviceUid = deviceUid
        self.pauseGate = pauseGate
    }

    func start() -> Result<String, Error> {
        let openT0 = Clock.nowNs()
        let status = AVCaptureDevice.authorizationStatus(for: .audio)
        guard status == .authorized else { return .failure(MicError.notAuthorized(status)) }

        let discovery = AVCaptureDevice.DiscoverySession(
            deviceTypes: [.microphone, .externalUnknown],
            mediaType: .audio, position: .unspecified)
        // Exact uid match ONLY — see this type's header. No "first", no
        // ranking: the app already asked the user which mic, and this is
        // where that answer either matches something real or is refused.
        guard let device = discovery.devices.first(where: { $0.uniqueID == deviceUid }) else {
            let available = discovery.devices.map { $0.uniqueID }
            return .failure(MicError.deviceNotFound(uid: deviceUid, available: available))
        }
        guard let asbd = CMAudioFormatDescriptionGetStreamBasicDescription(
            device.activeFormat.formatDescription)?.pointee else {
            return .failure(MicError.formatUnavailable)
        }
        lock.lock()
        deviceName = device.localizedName
        sampleRate = asbd.mSampleRate
        channels = Int(asbd.mChannelsPerFrame)
        nativeFormat = MicFormat(asbd)
        lock.unlock()
        formatGuard = MicFormatGuard(expected: Self.expectedFormat(sampleRate: asbd.mSampleRate,
                                                                   channels: Int(asbd.mChannelsPerFrame)))

        let discoveredNs = Clock.nowNs()
        let s = AVCaptureSession()
        s.beginConfiguration()
        let input: AVCaptureDeviceInput
        do {
            input = try AVCaptureDeviceInput(device: device)
        } catch {
            s.commitConfiguration()
            return .failure(MicError.deviceInputFailed(error))
        }
        guard s.canAddInput(input) else {
            s.commitConfiguration()
            return .failure(MicError.sessionRefusedInput)
        }
        s.addInput(input)

        let output = AVCaptureAudioDataOutput()
        // STC-485: ASK for the format rather than taking the device's. Left to
        // choose, the output delivered the Wave:3's native 24-bit packed
        // (3 bytes/frame), and the takes that came out as noise were 4-byte
        // frames read 3 at a time. Rate and channels stay the device's own, so
        // this is a sample-format conversion only, never a resample.
        output.audioSettings = [
            AVFormatIDKey: kAudioFormatLinearPCM,
            AVSampleRateKey: asbd.mSampleRate,
            AVNumberOfChannelsKey: Int(asbd.mChannelsPerFrame),
            AVLinearPCMBitDepthKey: 32,
            AVLinearPCMIsFloatKey: true,
            AVLinearPCMIsNonInterleaved: false,
            AVLinearPCMIsBigEndianKey: false,
        ]
        output.setSampleBufferDelegate(self, queue: queue)
        guard s.canAddOutput(output) else {
            s.commitConfiguration()
            return .failure(MicError.sessionRefusedInput)
        }
        s.addOutput(output)
        s.commitConfiguration()

        do { try setupWriter() } catch { return .failure(error) }

        lock.lock(); session = s; lock.unlock()
        let configuredNs = Clock.nowNs()
        s.startRunning()
        let ran = Clock.nowNs()
        lock.lock()
        openTimings = ["discoverMs": Int((discoveredNs - openT0) / 1_000_000),
                       "configureMs": Int((configuredNs - discoveredNs) / 1_000_000),
                       "startRunningMs": Int((ran - configuredNs) / 1_000_000)]
        lock.unlock()
        armNoSamplesWatchdog()
        return .success(deviceName)
    }

    /// Warns if the mic is running but has delivered nothing — the audio
    /// twin of `CameraCapture.armNoFramesWatchdog`, same reasoning: a device
    /// grabbed by another app, or one that vanished mid-open, looks identical
    /// to a healthy one until this fires.
    private func armNoSamplesWatchdog() {
        let device = { self.lock.lock(); defer { self.lock.unlock() }; return self.deviceName }()
        DispatchQueue.global().asyncAfter(deadline: .now() + Self.noSamplesWarningSeconds) { [weak self] in
            guard let self else { return }
            self.lock.lock()
            let seen = self.appended
            let ended = self.stopped || self.formatTripped
            self.lock.unlock()
            guard !ended, seen == 0 else { return }
            IO.send("warning", ["code": "mic-no-frames",
                                "device": device,
                                "detail": "the microphone opened but has not delivered audio after "
                                        + "\(Int(Self.noSamplesWarningSeconds))s; this take will have "
                                        + "no mic track. Another app holding the device is the usual cause"])
        }
    }

    private func setupWriter() throws {
        let url = dir.appendingPathComponent("mic.m4a")
        try? FileManager.default.removeItem(at: url)
        let w = try AVAssetWriter(outputURL: url, fileType: .m4a)
        w.movieTimeScale = 90_000
        // STC-394: matches display.mp4's own writer — see
        // `movieFragmentIntervalSec`'s comment (CaptureDecisions.swift). A
        // writer-level property, not per-input, so it applies the same way
        // regardless of media type.
        w.movieFragmentInterval = CMTime(seconds: movieFragmentIntervalSec, preferredTimescale: 1)
        let inp = AVAssetWriterInput(mediaType: .audio, outputSettings: [
            AVFormatIDKey: kAudioFormatMPEG4AAC,
            AVSampleRateKey: sampleRate,
            AVNumberOfChannelsKey: channels,
            AVEncoderBitRateKey: 128_000,
        ])
        inp.expectsMediaDataInRealTime = true
        // NOT `inp.mediaTimeScale = 1_000_000_000`, unlike Capture.swift's video
        // input. This line was copied from there verbatim and crashed the whole
        // helper on real hardware (2026-09-16): `mediaTimeScale` is a VIDEO-only
        // property — Apple documents it as applicable only to inputs whose media
        // type is video, since an audio input infers its own time scale from the
        // samples appended to it. Setting it on this audio input left the writer
        // unable to resolve a real backing helper for it
        // (`AVAssetWriterInputUnknownHelper`), and the very next property access
        // threw an uncaught NSException -> abort(), taking down the whole
        // process (camera+display included) rather than just failing the mic.
        // `retimed()` already stamps each sample buffer with an exact
        // nanosecond PTS before it reaches the gate, so the file's own sample
        // table is still exact regardless of the input's inferred time scale —
        // this property was never needed for audio the way it is for video.
        guard w.canAdd(inp) else { throw MicError.writerFailed(nil) }
        w.add(inp)
        guard w.startWriting() else { throw MicError.writerFailed(w.error) }
        w.startSession(atSourceTime: .zero)
        lock.lock(); writer = w; lock.unlock()
        gate.install(input: inp)
    }

    /// The format `audioSettings` asks for, and so the one the guard holds every
    /// buffer to. `STC_CAPTURE_FAULT=mic-format-mismatch` expects 3-byte frames
    /// instead, so the very first real buffer trips the guard and the warning
    /// path is watched end to end on the real binary rather than reasoned
    /// about — the trigger itself has never been reproduced on demand.
    static func expectedFormat(sampleRate: Double, channels: Int) -> MicFormat {
        let pinned = MicFormat.pinned(sampleRate: sampleRate, channels: channels)
        guard ProcessInfo.processInfo.environment["STC_CAPTURE_FAULT"] == "mic-format-mismatch" else { return pinned }
        IO.log("STC_CAPTURE_FAULT=mic-format-mismatch: the mic guard expects 3-byte frames")
        return MicFormat(sampleRate: sampleRate, formatID: pinned.formatID, flags: pinned.flags,
                         bytesPerFrame: UInt32(3 * channels), channels: pinned.channels, bitsPerChannel: 24)
    }

    /// Runs the STC-485 guard on one delivered buffer. False means do not write
    /// it; the first refusal is also the take's one `mic-format-mismatch`
    /// warning.
    private func passesFormatGuard(_ sb: CMSampleBuffer, ptsNs: Int64) -> Bool {
        guard var g = formatGuard,
              let desc = CMSampleBufferGetFormatDescription(sb),
              let asbd = CMAudioFormatDescriptionGetStreamBasicDescription(desc)?.pointee else { return false }
        let bytes = CMSampleBufferGetDataBuffer(sb).map { CMBlockBufferGetDataLength($0) } ?? 0
        let verdict = g.check(format: MicFormat(asbd), numSamples: CMSampleBufferGetNumSamples(sb),
                              dataBytes: bytes, ptsNs: ptsNs)
        formatGuard = g
        switch verdict {
        case .append: return true
        case .drop: return false
        case .trip(let fault):
            lock.lock()
            formatTripped = true
            signal.end()
            let device = deviceName
            let native = nativeFormat.map { $0.description } ?? "unknown"
            lock.unlock()
            IO.send("warning", ["code": "mic-format-mismatch", "device": device,
                                "atNs": Int(ptsNs),
                                "expected": g.expected.description, "native": native,
                                // Both formats IN the detail too: the toast shows only
                                // `detail`, and this is the trigger's only evidence.
                                "detail": fault.detail + " (expected \(g.expected); the device reports \(native)). "
                                        + "The mic track ends here rather than recording noise"])
            return false
        }
    }

    /// STC-528: folds one buffer into the live level and the silent spans, and sends a
    /// reading when one is due. LOSSY only (`IO.stat`): this runs on the capture
    /// callback, and a meter must never be able to back-pressure the take.
    private func noteSignal(_ sb: CMSampleBuffer, ptsNs rel: Int64, paused: Bool) {
        let peak = Self.faultSilent ? 0 : Self.peak(sb)
        let dur = CMSampleBufferGetDuration(sb)
        let durNs = dur.isValid ? Self.ptsNs(dur) : 0
        lock.lock()
        let wasSilent = signal.silent
        let reading = signal.feed(ptsNs: rel, endNs: rel + max(0, durNs), peak: peak, paused: paused)
        let changed = signal.silent != wasSilent
        lock.unlock()
        if changed { onSilenceChange?() }
        guard let reading else { return }
        // Four decimals is 0.0001 linear, -80 dBFS: finer than the pill can draw.
        IO.stat("level", ["peak": (Double(reading.peak) * 10_000).rounded() / 10_000,
                          "silent": reading.silent])
    }

    /// The buffer's peak, read as the pinned float32 interleaved format (STC-485's guard
    /// has already refused anything else). Walks the block buffer's segments, since a
    /// `CMBlockBuffer` is not promised to be contiguous.
    static func peak(_ sb: CMSampleBuffer) -> Float {
        guard let bb = CMSampleBufferGetDataBuffer(sb) else { return 0 }
        let total = CMBlockBufferGetDataLength(bb)
        var offset = 0
        var m: Float = 0
        while offset < total {
            var len = 0
            var ptr: UnsafeMutablePointer<CChar>?
            guard CMBlockBufferGetDataPointer(bb, atOffset: offset, lengthAtOffsetOut: &len,
                                              totalLengthOut: nil, dataPointerOut: &ptr) == kCMBlockBufferNoErr,
                  let ptr, len > 0 else { break }
            let n = len / MemoryLayout<Float>.size
            ptr.withMemoryRebound(to: Float.self, capacity: n) {
                m = max(m, MicSignal.peak(UnsafeBufferPointer(start: $0, count: n)))
            }
            offset += len
        }
        return m
    }

    /// Exact PTS in nanoseconds — identical rule to `CameraCapture.ptsNs`.
    static func ptsNs(_ pts: CMTime) -> Int64 {
        CMTimeConvertScale(pts, timescale: 1_000_000_000, method: .roundHalfAwayFromZero).value
    }

    /// A copy of `sb`, retimed to session-relative ns. An audio
    /// `AVAssetWriterInput` is appended a whole `CMSampleBuffer` with its own
    /// embedded timing — there is no separate `(buffer, time)` append the way
    /// the pixel-buffer adaptor takes, so making the file's own sample table
    /// session-relative (the same convention `display.mp4`/`camera.mp4` use)
    /// means retiming the buffer itself before it reaches the gate. A single
    /// `CMSampleTimingInfo` entry applied to a multi-sample buffer is the
    /// standard way to shift a whole buffer's timeline by a constant amount:
    /// CoreMedia derives every later sample's presentation time from the
    /// first one plus its duration.
    ///
    /// Internal, not private: `SystemAudioCapture` (STC-418) appends its own
    /// audio buffers under exactly this rule, and a second copy would be the
    /// "one value, two copies" defect this repo keeps finding.
    static func retimed(_ sb: CMSampleBuffer, toNs relNs: Int64) -> CMSampleBuffer? {
        var timing = CMSampleTimingInfo(duration: CMSampleBufferGetDuration(sb),
                                        presentationTimeStamp: CMTime(value: relNs, timescale: 1_000_000_000),
                                        decodeTimeStamp: .invalid)
        var out: CMSampleBuffer?
        let status = CMSampleBufferCreateCopyWithNewTiming(
            allocator: nil, sampleBuffer: sb, sampleTimingEntryCount: 1,
            sampleTimingArray: &timing, sampleBufferOut: &out)
        return status == noErr ? out : nil
    }

    func captureOutput(_ output: AVCaptureOutput, didOutput sb: CMSampleBuffer,
                       from connection: AVCaptureConnection) {
        autoreleasepool {
            let ptsNs = Self.ptsNs(CMSampleBufferGetPresentationTimeStamp(sb))
            let rel = ptsNs - Int64(t0Ns)
            guard rel >= 0 else { return }          // arrived before the session began

            lock.lock()
            if firstArrivalRelNs < 0 { firstArrivalRelNs = rel }   // STC-590
            if monotonicGuardPtsNs >= 0, rel <= monotonicGuardPtsNs {
                lock.unlock(); return               // non-monotonic: drop, never offered to the gate
            }
            monotonicGuardPtsNs = rel
            lock.unlock()

            // Before the pause gate: the guard's pacing needs every delivered
            // buffer, and a paused stretch is still delivered.
            guard passesFormatGuard(sb, ptsNs: rel) else { return }

            // STC-528: before the pause gate too, because the tracker needs to see a
            // pause to close a span at it. Paused audio reads as zero on the meter.
            let paused = pauseGate.isPaused(atNs: rel)
            noteSignal(sb, ptsNs: rel, paused: paused)
            if paused { return }

            guard let retimed = Self.retimed(sb, toNs: rel) else { return }
            let outcome = gate.append(retimed)
            guard outcome == .appended else { return }

            lock.lock()
            let first = firstPtsNs < 0
            if first { firstPtsNs = rel }
            lastPtsNs = rel
            appended += 1
            lock.unlock()
            if first { onFirstAppend?() }
        }
    }

    /// Stops and reports what was captured. Answers exactly once, and is
    /// bounded, the same shape as `CameraCapture.stop` and for the same
    /// reason: neither `stopRunning` nor `finishWriting` promises to call
    /// back.
    ///
    /// Strictly SHORTER than `CaptureSession.stopTimeoutSeconds`, mirroring
    /// `CameraCapture`'s own ordering rule — both optional subsystems tear
    /// down concurrently, entered into the SAME `DispatchGroup` as the
    /// display, and if either ran past the display's own backstop the display
    /// side would give up first and report `<reason>-timeout` for a
    /// subsystem that was about to answer cleanly. Asserted in
    /// helper/test/stop-bounds.test.ts alongside the camera's.
    static let stopTimeoutSeconds: Double = 10

    func stop(completion: @escaping (MicTrack?) -> Void) {
        // `session` and `writer` are copied under the lock, as
        // `SystemAudioCapture.stop` does, so a stop racing `start` never
        // reads them half-published.
        lock.lock()
        stopped = true
        let s = session
        let w = writer
        lock.unlock()
        let answered = NSLock()
        var done = false
        let finish: (MicTrack?) -> Void = { track in
            answered.lock()
            if done { answered.unlock(); return }
            done = true
            answered.unlock()
            completion(track)
        }

        DispatchQueue.global().asyncAfter(deadline: .now() + Self.stopTimeoutSeconds) {
            finish(self.track())
        }

        s?.stopRunning()
        gate.closeAndMarkFinished()
        guard let w else { finish(track()); return }
        w.finishWriting { finish(self.track()) }
    }

    /// Also read live by CaptureSession for anchors.partial.json (STC-530); takes the lock.
    func track() -> MicTrack? {
        lock.lock(); defer { lock.unlock() }
        guard appended > 0, firstPtsNs >= 0, lastPtsNs >= firstPtsNs else { return nil }
        // STC-237: a tripped STC-485 guard ended this track early. Its last sample is the
        // last one before the trip, because nothing after it was appended.
        return MicTrack(present: true, device: deviceName,
                        sampleRate: Int(sampleRate.rounded()), channels: channels,
                        firstFramePtsNs: Int(firstPtsNs), lastFramePtsNs: Int(lastPtsNs),
                        endedBy: formatTripped ? "format-mismatch" : nil,
                        silentSpans: signal.spansSoFar())
    }
}
