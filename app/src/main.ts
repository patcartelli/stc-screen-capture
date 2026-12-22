import "./seams-boot.js"; // STC-657: FIRST, so nothing below ever sees an STC_* seam in a packaged build
import {
  app, BrowserWindow, ipcMain, dialog, shell, globalShortcut, screen, Menu, nativeImage, clipboard,
  powerMonitor, nativeTheme, type IpcMainInvokeEvent,
} from "electron";
import { readSettings, stripMainOnly, writeSettings, type Settings } from "./settings.js";
import { rememberArea, resolvePreviousArea, type ConnectedDisplay } from "./previous-area.js";
import {
  SHOT_ACTIONS, BINDABLE_ACTIONS, DEFAULT_SHORTCUTS, SHORTCUT_DEFAULTS_GENERATION, resetOfferText, resetToNewDefaults, planShortcuts, planOutcomeVariants, isShotAction,
  type Outcome, type OutcomeVariantReport,
  type ShotAction, type BindableAction, type ShortcutReport, type Shortcuts,
} from "./hotkeys.js";
import {
  closeSettingsWindow, isSettingsWindow, notifySettingsWindow, openSettingsWindow, sendToSettingsWindow, settingsWindowIsOpen,
} from "./settings-window.js";
import { installTray, type TrayHandle } from "./tray.js";
import {
  buildThumbMenu, type ThumbMenuContext, type ThumbMenuId,
} from "./thumbnail-menu.js";
import { playShutter } from "./shutter.js";
import {
  CLIPBOARD_SUBDIR, exportStill, plannedFileName, resolveExportOptions,
  type CompositedStill, type ExportTarget,
} from "./still-io.js";
import { colorSpaceFor, type ExportOptions } from "@transform/still-export.js";
import { parseShot, shotForWrite, type Decoration } from "@transform/shot.js";
import { applyLook, parseLookWrite, WALLPAPER_FILE, type LookWrite } from "@transform/backgrounds.js";
import {
  captureLook, displayOfWindow, isRememberedBackground, presentFlags, recordingLook, wantsWallpaper,
  WALLPAPER_NOTICE, WALLPAPER_TAKE_NOTICE, type WindowShotLook,
} from "./window-look.js";
import { rewriteShot, writeShotLook } from "./shot-write.js";
import { stillFrameNameAllowed } from "./still-frame-name.js";
import { CAPTURE_DOC_FILE } from "@transform/capture-doc.js";
import { isProjectVersion } from "@transform/project-version.js";
import { ZOOM_PRESET_NAMES } from "@transform/zoom.js";
import { isCompleteEasing, isEasingSpec } from "@transform/zoom-easing.js";
import { framingProblem } from "@transform/framing.js";
import { withTimeout } from "@transform/timeout.js";
import { RECOVERY_STOP_REASON } from "@transform/recover-anchors.js";
import { recoverTake, hasPartialAnchors } from "./recover-take.js";
import { takeEndedStopReason } from "./take-stop-reason.js";
import {
  autoSlug, DEFAULT_EMBED_TEMPLATE, embedSnippet, exportManifestName, planPublish,
  publicSrc, type PublishPlan,
} from "./share.js";
import { join, dirname, basename, extname } from "node:path";
import { fileURLToPath } from "node:url";
import { existsSync, readdirSync, mkdirSync, copyFileSync } from "node:fs";
import {
  startCopyRender, cancelCopyRender, cancelAllCopyRenders, copyRenderInFlight, copyRenderFormat,
} from "./copy-render-window.js";
import { GifCache } from "./gif-cache.js";
import { installTrashSeam, writeClipboardText } from "./machine-seams.js";
import { panelReason, panelAction, isHelperDecidedStop, stopCause, isStopActionId, trackLossLine, type StopAction } from "./stop-copy.js";
import {
  copyPathFor, editCopyPathFor, editGifCopyPathFor, gifCopyPathFor, savedGifName, PARTIAL_SUFFIX,
  copiesRoot, purgeDecision, COPY_PURGE_INTERVAL_MS, COPY_PURGE_FIRST_DELAY_MS,
} from "./recording-copy.js";
import { cleanExportType, looksLikeGif } from "./export-type.js";
import { cleanExportRate } from "@transform/export-rate.js";
import { cleanExportQuality } from "@transform/export-quality.js";
import { readOptionalTakeFile } from "./take-read.js";
import { readFile, writeFile, stat, open, copyFile, rm, mkdir, readdir, rename } from "node:fs/promises";
import { HelperSupervisor } from "./supervisor.js";
import type { HelperLine } from "./helper-client.js";
import { newTakeDir, takesRoot, setTakeLabel, insideTakesRoot, duplicateTake, renameCapture } from "./takes.js";
import { importImage, IMPORT_FILTER } from "./image-import.js";
import { OPEN_IMAGE_LABEL } from "./tray-menu.js";
import {
  tempTakesRoot, newTempTakeDir, insideTempTakesRoot, promoteTake,
  purgeStaleTempTakes, listTempTakes, migrateLegacyTempTakes, findOrphanedBundles,
  markOfferedForRecovery, type TempTakeInfo, type OrphanedBundle,
} from "./temp-takes.js";
import { recordRefusalText, stillNoticeText } from "./refusals.js";
import { reclaimPrompt, reclaimResult } from "./reclaim.js";
import { listTakes, listLibrary, THUMBNAIL_FILE, scanFinishedFilesAt, findBuriedExport,
         recordingDurationMs, recordingScopeLabel, GIF_EXTENSION, GIF_PROBE_MAX_BYTES } from "./library.js";
import { POSTER_FILE, type LibraryItem } from "./library-items.js";
import { PRODUCT_NAME, LEGACY_APP_DIR_NAME, productStamp } from "./product.js";
import {
  openOverlay, closeOverlay, overlayIsOpen, HIDE_SETTLE_MS, pushCameraPreviewFrame, noteCameraPreviewStopped,
} from "./overlay-session.js";
import { SettingsCameraPreview } from "./settings-camera-preview.js";
import { cancelCountdown, countdownIsOpen, runCountdown } from "./countdown-window.js";
import { ensureWallpaper, startWallpaperRead } from "./record-wallpaper.js";
import { clampCountdownMs, countdownFired, needsCountdown } from "./countdown.js";
import type { WindowInfo } from "./selection.js";
import type { OptionsState } from "./record-options.js";
import { recordTimeProject, defaultStyleForTake, type RecordTimeChoices } from "./take-project.js";
import { cleanPipStyle } from "@transform/pip-style.js";
import { cleanPeakLimit } from "@transform/peak-limit.js";
import {
  presentThumbnail, beforeCapture as hideThumbnailForCapture,
  afterCapture as showHiddenThumbnails, closeThumbnail, dismissThumbnail,
  unsavedTakeDirs, takeFor,
} from "./thumbnail-window.js";
import { promotes, trashStyle } from "./panel-actions.js";
import { quitDecision } from "./quit-guard.js";
import { editorIsOpen, fitEditorToContent, hideEditor, openEditor } from "./editor-window.js";
import { hideStillEditor, openStillEditor, stillEditorIsOpen } from "./still-editor-window.js";
import { decideIcons } from "./icon-placement.js";
import { discardPill, movePillTo, pillIsUp, pillStarted, preparePill } from "./pill-window.js";
import { libraryAroundTake, PILL_SPOTS, type LibraryAtTakeStart } from "./pill.js";
import type { MicInfo } from "./mic-devices.js";
import type { DeviceLike } from "./device-picker.js";
import { PendingTrash, TRASH_COMMIT_AT_QUIT_MS } from "./pending-trash.js";
import { showUndoToast, showMessageToast, hideToast, closeToastsForQuit } from "./toast-window.js";
import { noteAppQuitting, setBoundsUnlessClosing } from "./window-geometry.js";
import {
  libraryBounds, clampSize, LIBRARY_MIN_SIZE, type Rect,
} from "./window-size.js";
import { startQuitWindowLog, startWindowLog, WINDOW_LOG_ENV, WINDOW_LOG_AT_LAUNCH } from "./quit-window-log.js";
import { pickOutcome, pickFailure, type PickOutcome } from "./color-pick.js";
import { textOutcome, textFailure, READING_TEXT_TOAST, TEXT_SLOW_MS, type TextOutcome } from "./ocr-text.js";
import { TOAST_ACTION_URLS, isToastActionId, parseToastMessage, type ToastInput } from "./toast-message.js";
import {
  ensureCaptureId, readBundleId, captureIdRepairNotice, type CaptureIdRepair,
} from "./capture-identity.js";
import { resolveHelperPath } from "./helper-path.js";
import {
  blocksCapture, deviceGrantsPending, isGrant, isRowAction, parsePermissions, permissionsState, remember,
  SETTINGS_URLS, shouldPrimeCapture,
  type PermissionsMemory, type PermissionsReport, type PermissionsState, type WantedDevices,
} from "./permissions.js";

/**
 * Electron main process. Owns the helper: it is spawned as a CHILD of this
 * process, which is what gives it this app's TCC identity — one grant, against
 * the signed bundle the user recognises, rather than a second opaque helper
 * appearing in System Settings (PHASE-0 §6, demonstrated in increment 2).
 */

const here = dirname(fileURLToPath(import.meta.url));
// STC-658: a test's own folder in place of the Trash, before anything can trash.
installTrashSeam(shell);
/**
 * Unpackaged vs packaged resolution lives in `resolveHelperPath`
 * (STC-401) so it's unit-testable without Electron. Overridable via
 * STC_HELPER_BIN for the same reason STC_RECORDINGS_DIR is: the E2E suite
 * needs to drive the real start path against a stand-in, because the real
 * helper cannot record without a Screen Recording grant and CI has no way
 * to give one. Also useful for pointing the app at a debug build.
 */
const HELPER = resolveHelperPath({
  isPackaged: app.isPackaged,
  resourcesPath: process.resourcesPath,
  hereDir: here,
  override: process.env.STC_HELPER_BIN,
});

let win: BrowserWindow | undefined;
let sup: HelperSupervisor | undefined;
// STC-638 slice 3: Settings > Camera's live view, on the helper's one preview (settings-camera-preview.ts).
const settingsPreview = new SettingsCameraPreview({
  port: {
    start: async (uid) => { await sup!.startCameraPreview(uid); },
    stop: async () => { await sup?.stopCameraPreview(); },
  },
  uid: () => readSettings(app.getPath("userData")).cameraDeviceUid,
  blocked: () => !sup || sup.state !== "idle" || overlayIsOpen(),
  onView: (view) => sendToSettingsWindow("settings:camera-preview", view),
});
ipcMain.on("settings:camera-preview-wanted", (e, on: unknown) => {
  if (!isSettingsWindow(e.sender)) return;
  settingsPreview.request(on === true);
});
// The message toast's ✕ (STC-412 final review, C1). `hideToast` is
// idempotent and always acts on the one toast that is up, so this needs no
// argument and cannot close the wrong window.
ipcMain.on("toast:dismiss", () => hideToast());
ipcMain.on("toast:message", (_e, message: unknown) => {
  // A string or a `{ title?, body, action? }` — anything else is dropped,
  // including an action id this build does not know (STC-457).
  const m = parseToastMessage(message);
  if (m) showNotice(m);
});
// The message toast's button. The page names an action by id; what it opens
// is `toast-message.ts`'s table, so a renderer cannot ask for an address.
// "reveal-saved-gif" (STC-395) is main's own: it shows the file main itself
// last saved, never a path the page supplies.
ipcMain.on("toast:action", (_e, id: unknown) => {
  if (!isToastActionId(id)) return;
  if (id === "reveal-saved-gif") {
    if (lastSavedGif) shell.showItemInFolder(lastSavedGif);
    hideToast();
    return;
  }
  const url = TOAST_ACTION_URLS[id];
  if (url) void shell.openExternal(url);
  hideToast();
});

/**
 * The message toast, from MAIN — what the window's `alertUser` reaches over
 * `toast:message`, callable with no window at all. The menu-bar item and the
 * global hotkeys have no renderer waiting on their answer (STC-465 review),
 * and this is how their refusals reach the user instead of `console.error`.
 */
function showNotice(message: ToastInput | undefined): void {
  if (!message) return;
  showMessageToast(message, {
    corner: readSettings(app.getPath("userData")).thumbnail.corner,
    dist: here, rendererDir: join(here, "..", "renderer"),
  });
}

/**
 * Every `ensureCaptureId` call's `onRepair` (STC-436): a corrupt
 * `capture.json` that could not be salvaged costs the user a second tile,
 * and stderr is invisible in a packaged app.
 */
const noticeCaptureIdRepair = (r: CaptureIdRepair): void => showNotice(captureIdRepairNotice(r));
/**
 * The take each WINDOW may currently read, set only by preview:open.
 *
 * Keyed by `sender.id` rather than a single variable (STC-373): with the
 * editor as its own window, the main window's library and the editor can
 * both be alive at once, and a single `openTake` would let either one clobber
 * the other's idea of what is open. Entries are removed when their sender is
 * destroyed, so a closed window cannot leave a stale entry for a later
 * `webContents.id` to inherit.
 */
const openTakes = new Map<number, string>();
const cleanedUpSenders = new WeakSet<Electron.WebContents>();

function getOpenTake(e: IpcMainInvokeEvent): string | undefined {
  return openTakes.get(e.sender.id);
}

function setOpenTake(e: IpcMainInvokeEvent, dir: string): void {
  openTakes.set(e.sender.id, dir);
  if (!cleanedUpSenders.has(e.sender)) {
    cleanedUpSenders.add(e.sender);
    const id = e.sender.id;
    e.sender.once("destroyed", () => {
      // STC-616: a window closed mid-Copy takes its render with it.
      const dir = openTakes.get(id);
      openTakes.delete(id);
      if (dir) void cancelCopyRender(dir);
    });
  }
}

function clearOpenTake(e: IpcMainInvokeEvent): void {
  openTakes.delete(e.sender.id);
}

let tray: TrayHandle | undefined;
let shortcuts: Shortcuts = { ...DEFAULT_SHORTCUTS };
let shortcutReport: ShortcutReport[] = [];
/**
 * A capture is in flight. Not derived from `overlayIsOpen()`: a full-display
 * shot opens no overlay, and the window between the request and the helper's
 * reply is exactly when a second hotkey press would arrive.
 */
let capturing = false;
/**
 * Whether the overlay/countdown currently on screen belongs to a RECORD flow.
 *
 * ⌃⌥⇧⌘4 cancels its own flow but must NOT cancel a shot's overlay or a
 * self-timer's countdown — ending someone's self-timer with the Record key is
 * not what "Record toggles" means, and that possibility is new (STC-388 makes a
 * latent hazard reachable: nothing could interrupt an in-flight capture from a
 * hotkey before).
 */
let recordFlowActive = false;
/**
 * The last still THIS process wrote, for `still:reveal` (STC-293).
 *
 * Remembered here rather than passed back through the renderer because a
 * destination folder is by definition outside the recordings root, so
 * `recorder:reveal`'s "inside the recordings folder" guard correctly refuses
 * it — and widening that guard to accept a renderer-supplied path would hand
 * the sandboxed renderer the ability to open anything. A path the main process
 * produced itself needs no guard at all.
 */
let lastStillFile: string | undefined;
/** STC-395: the GIF `panel:save` last wrote — what the "Show in Finder" toast reveals. Same reasoning as above. */
let lastSavedGif: string | undefined;

/**
 * Inside the library root OR the temp root (STC-393).
 *
 * An unsaved capture's own panel still needs to read its frame, redact it,
 * reveal it or discard it while it sits in temp — `insideTakesRoot` alone
 * would refuse all of that the moment captures stopped landing in the
 * library immediately. Handlers that only ever operate on an ALREADY-saved
 * take (the library grid, the editor, duplicate) keep using
 * `insideTakesRoot` unwidened: a temp take has no business reaching them.
 */
function insideCaptureRoot(env: NodeJS.ProcessEnv, saveFolder: string | null, dir: string): boolean {
  return insideTakesRoot(env, saveFolder, dir) || insideTempTakesRoot(env, dir);
}

/**
 * Deletions the ✕ has promised but not yet committed (STC-392 Task 6). One
 * instance for the whole process, the same reason `openTakes` and `tray`
 * above are module-level rather than per-window — a promised deletion
 * outlives the panel it was pressed from.
 */
const pendingTrash = new PendingTrash();

/** How often to check for a promise whose undo window has elapsed. Small
 * enough that the toast's own bar (driven by the identical `UNDO_WINDOW_MS`)
 * and the moment the file actually moves cannot drift far apart. */
const TRASH_SWEEP_INTERVAL_MS = 1_000;
// STC-488: how long quit waits for a cancelled copy render to finish removing
// its partial; an in-flight write is one buffer, so a few seconds is generous.
const COPY_CANCEL_AT_QUIT_MS = 5_000;

// The renderer is sandboxed and cannot read files. It gets bytes over IPC and
// never names a path: it may ask for one of a few fixed filenames, and only
// from the take the main process deliberately opened.
//
// A custom protocol was the first attempt and cannot work here — the window is
// loaded from file://, and Chromium refuses cross-origin fetches from a file
// origin to any non-http scheme. Serving the app itself over a custom scheme
// would fix that, but IPC removes the origin question altogether.
const TAKE_FILES = new Set(["anchors.json", "events.json", "display.mp4", "camera.mp4", "mic.m4a", "system.m4a", "project.json", WALLPAPER_FILE]);

function send(channel: string, payload: unknown): void {
  if (win && !win.isDestroyed()) win.webContents.send(channel, payload);
}

/**
 * `promoteTake`, plus telling the library window (STC-519). Every promotion
 * outside quit adds a take to the library the window is showing, and the grid
 * only rescans on a chip click or `still:captured` — so a recording saved from
 * its panel stayed invisible under the selected chip until the user changed it.
 */
function promoteIntoLibrary(saveFolder: string | null, dir: string): Promise<string> {
  return promoteTake(process.env, saveFolder, dir, libraryChanged);
}

/**
 * Tell the library window its folder gained an item (STC-519, STC-489). Sent
 * AFTER the file is in place, so the rescan it causes finds it: a promotion,
 * a GIF saved beside it, an editor export. The window rescans on nothing else
 * that main writes, so a write that skips this stays invisible until some
 * unrelated rescan.
 */
function libraryChanged(): void {
  send("library:changed", undefined);
}

/**
 * The still editor, and the one way to open it (STC-672). An edit drops the
 * shot's cached thumbnail but says nothing, so the library kept the picture it
 * already had. It is told once, when the editor lets go of the shot, and not
 * per edit: each rescan redraws the tile and caches the result, and a slow
 * draw from an earlier edit could land after a later one and stay.
 */
let stillEdited = false;
function editStill(dir: string): void {
  openStillEditor({
    dir, dist: here, rendererDir: join(here, "..", "renderer"),
    onLeft: () => {
      if (!stillEdited) return;
      stillEdited = false;
      libraryChanged();
    },
  });
}

/** A shot's look or redactions were just written. A write that outlives the window tells the library itself. */
function noteStillEdited(): void {
  if (stillEditorIsOpen()) stillEdited = true;
  else libraryChanged();
}

/**
 * The library's traffic lights at Capture SK 016's place (STC-584): 20px in,
 * 22px down, the same as the Settings window. `index.html`'s `--title-left`
 * starts "Library" clear of the cluster; a change to one is a change to both.
 */
const TRAFFIC_LIGHT_X_PX = 20;
const TRAFFIC_LIGHT_Y_PX = 22;

/** The display a window with no remembered place opens on: the one under the pointer. */
function workAreaUnderPointer(): Rect {
  return screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).workArea;
}

/** Where the library goes (STC-560): where it last was, if that is still on a display. */
function libraryPlace(fallback: Rect): Rect {
  return libraryBounds(
    readSettings(app.getPath("userData")).libraryWindow,
    screen.getAllDisplays().map((d) => d.workArea),
    fallback,
  );
}

function createWindow(): void {
  // STC-560: where it last was, clamped to the display.
  const area = workAreaUnderPointer();
  const bounds = libraryPlace(area);
  const min = clampSize(LIBRARY_MIN_SIZE, area);
  win = new BrowserWindow({
    ...bounds, minWidth: min.width, minHeight: min.height, title: PRODUCT_NAME,
    // STC-375 chose "hidden" over fully frameless so the library could
    // collapse to a 26px pill. The pill has its own window since STC-550; the
    // chrome stays as STC-432 tuned it.
    titleBarStyle: "hidden",
    // Aligned to the title bar rather than left at the OS default — see the
    // constants above.
    trafficLightPosition: { x: TRAFFIC_LIGHT_X_PX, y: TRAFFIC_LIGHT_Y_PX },
    // Always dark (STC-584), so no white flash before the page paints.
    backgroundColor: "#0c0c0c",
    webPreferences: { preload: join(here, "preload.cjs"), contextIsolation: true, nodeIntegration: false },
  });
  // The glass title bar turns opaque under Reduce Transparency, as Settings'
  // does (`settings-window.ts`): read here, because Chromium may not report it.
  win.loadFile(join(here, "..", "renderer", "index.html"), {
    query: { reduceTransparency: nativeTheme.prefersReducedTransparency ? "1" : "0" },
  });
  const w = win;
  const pushReduce = () => {
    if (!w.isDestroyed()) w.webContents.send("library:reduced-transparency", nativeTheme.prefersReducedTransparency);
  };
  nativeTheme.on("updated", pushReduce);
  w.on("closed", () => nativeTheme.removeListener("updated", pushReduce));
  // STC-560: remember where the library was. Normal bounds, so a window closed
  // while full screen or zoomed reopens at the size it had before that.
  w.on("close", () => {
    if (w !== win) return;
    writeSettings(app.getPath("userData"), { libraryWindow: w.getNormalBounds() });
  });
  reconcileIcons();
}

/**
 * Whether the library goes back on screen when this take is over (STC-550).
 * Set by `hideLibraryForTake`, read once by `showLibraryAfterTake`.
 */
let libraryReturnsAfterTake = false;

/**
 * The library steps out of the way of a take (STC-550, `pill.ts`'s
 * `libraryAroundTake`): hidden with `hide()` if it is on screen, never
 * minimized, resized or restyled, so its bounds are exactly what they were.
 * A minimized library is not touched at all (STC-538), and none is made if
 * there is none (STC-524 used to make one, to collapse into the pill).
 *
 * The app hidden with ⌘H has to be unhidden for the pill to show, which would
 * bring the library back mid-take; it is hidden first so it stays out.
 * Answers whether anything went off screen, so the caller can wait for the
 * window server before the take's first frame.
 *
 * `atFlowStart` is the library as Record found it, before the overlay: the
 * overlay activates the app, and activating an app hidden with ⌘H unhides the
 * library with it (found on hardware, 2026-10-15). Read only at take start, a
 * library ⌘H'd away looked open, and came back after the take.
 */
function hideLibraryForTake(atFlowStart: LibraryAtTakeStart): boolean {
  const now = libraryNow();
  const plan = libraryAroundTake(atFlowStart);
  // Whatever is on screen NOW goes, whatever the flow-start state said: the
  // overlay may have brought it back.
  const hide = now.exists && !now.minimized && (now.visible || now.appHidden);
  libraryReturnsAfterTake = plan.showAfter;
  if (hide) win!.hide();
  // STC-581: Settings was a sheet in the library and went with it. As its own
  // window it would be in the take, so it closes (every change is already saved).
  const settingsWent = settingsWindowIsOpen();
  closeSettingsWindow();
  // STC-556: `app.show()` restores EVERY window hidden with the app, so the
  // editors go off screen first, as the library did. They were not on screen
  // when the take started, so nothing brings them back after it.
  let hiddenEditors = false;
  if (now.appHidden) {
    hiddenEditors = hideEditor();
    hiddenEditors = hideStillEditor() || hiddenEditors;
    app.show();
  }
  return hide || hiddenEditors || settingsWent;
}

/** The library window's state right now, for `libraryAroundTake`. */
function libraryNow(): LibraryAtTakeStart {
  const exists = win !== undefined && !win.isDestroyed();
  return {
    exists,
    appHidden: process.platform === "darwin" && app.isHidden(),
    visible: exists && win!.isVisible(),
    minimized: exists && win!.isMinimized(),
  };
}

/**
 * A library (and any editor) hidden with the app (⌘H) is taken off screen for real before the
 * overlay opens, so the overlay activating the app cannot bring it back. It
 * stays that way after the take, which is what ⌘H already meant.
 */
function keepHiddenLibraryHidden(atFlowStart: LibraryAtTakeStart): void {
  if (!atFlowStart.appHidden) return;
  if (atFlowStart.exists && !atFlowStart.minimized) win!.hide();
  // STC-556: the overlay's activation unhides every window hidden with the
  // app, not only the library. The editors go the same way, here, before it
  // opens; by `hideLibraryForTake` the app is no longer hidden.
  hideEditor();
  hideStillEditor();
  // STC-581: Settings is a window of its own and would come back with them.
  // It closes at take start anyway, and every change in it is already saved.
  closeSettingsWindow();
}

/**
 * The take is over (or never began): the library comes back if it was up,
 * unfocused, and the Dock icon goes back to what the preference says — the
 * pill's window hid it to float over fullscreen apps (`pill-window.ts`).
 */
function showLibraryAfterTake(): void {
  const returns = libraryReturnsAfterTake;
  libraryReturnsAfterTake = false;
  if (quitting) return;
  // `showInactive`, so the take's panel stays in front and keeps the keyboard.
  if (returns && win && !win.isDestroyed()) win.showInactive();
  reconcileIconsSoon();
}

/**
 * The work area of the display a take is about to record, for its pill
 * (STC-550): the display picked on the overlay, or the one holding the picked
 * window. "Automatic" (a display that vanished, STC-433) falls back to the
 * one under the pointer, the countdown's rule.
 */
function pillWorkArea(startParams: Record<string, unknown>, windows: WindowInfo[]): Electron.Rectangle {
  if (typeof startParams.windowId === "number") {
    const w = windows.find((x) => x.id === startParams.windowId);
    if (w) return screen.getDisplayMatching(w.bounds).workArea;
  }
  if (typeof startParams.displayId === "number") {
    const d = screen.getAllDisplays().find((x) => x.id === startParams.displayId);
    if (d) return d.workArea;
  }
  return screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).workArea;
}

/**
 * The Dock icon follows the "Show icon in" preference (STC-502), not whether a
 * window happens to be open. `icon-placement.ts` is the rule; `reconcileIcons`
 * is the one caller that applies it.
 *
 * The exception is "Menu bar only": macOS lists an app in Cmd-Tab only if it
 * has a Dock icon, so there the icon is shown while a document window (the
 * library, the editor, the still editor) is open and goes when the last one
 * closes. Before STC-502 that slide-in/slide-out was every user's behaviour
 * (STC-292); now only that setting has it.
 *
 * With no Dock icon and no menu-bar item `app.on("activate")` could never
 * fire and the hotkeys would be the only way back in, which is why there is no
 * setting for neither.
 */
function setDockVisible(visible: boolean): void {
  if (process.platform !== "darwin") return;
  try {
    if (visible) void app.dock?.show();
    else app.dock?.hide();
  } catch {
    /* an activation-policy change is never worth a crash */
  }
}

/**
 * STC-582's one-time question: keys still on a superseded default can move to
 * the new ones. Asked once per set of defaults (`shortcutsOffered` holds the
 * last `SHORTCUT_DEFAULTS_GENERATION` asked, STC-645), whatever the answer, and
 * only when there is something to move. Per key — a key the user changed stays.
 */
async function offerNewShortcutDefaults(): Promise<void> {
  const dir = app.getPath("userData");
  const settings = readSettings(dir);
  if (settings.shortcutsOffered >= SHORTCUT_DEFAULTS_GENERATION) return;
  const offer = resetOfferText(settings.shortcuts);
  // Nothing to move: no question, and no write either — a launch that changes
  // nothing must not create `settings.json`.
  if (!offer) return;
  const { response } = await dialog.showMessageBox({
    type: "question",
    buttons: ["Reset to new defaults", "Keep mine"],
    defaultId: 0,
    cancelId: 1,
    message: offer.message,
    detail: offer.detail,
  });
  // One write for either answer, so "asked" and "reset" cannot disagree.
  const saved = writeSettings(dir, {
    shortcutsOffered: SHORTCUT_DEFAULTS_GENERATION,
    ...(response === 0 ? { shortcuts: resetToNewDefaults(settings.shortcuts) } : {}),
  });
  if (response === 0) applyShortcuts(saved.shortcuts);
}

/**
 * The menu bar's "Open Latest in Editor" (STC-582): the newest library item in
 * the editor for its kind. The editor has no default hotkey, so this and the
 * post-capture panel are its doors. An empty library opens the library instead
 * of doing nothing.
 */
async function openLatestInEditor(): Promise<void> {
  const { saveFolder } = readSettings(app.getPath("userData"));
  const { items } = await listLibrary(process.env, saveFolder);
  const latest = items.find((i) => i.dir !== undefined);
  if (!latest?.dir) return openLibrary();
  const rendererDir = join(here, "..", "renderer");
  if (latest.kind === "still") editStill(latest.dir);
  else openEditor({ dir: latest.dir, name: basename(latest.dir), dist: here, rendererDir });
}

/**
 * "Open Image…" (STC-575): pick a png/jpg, import it as a NEW shot (a copy; the
 * original is never edited, see `image-import.ts`) and open that in the still
 * editor. A cancelled picker does nothing; a file the app cannot read says so.
 */
async function openImageInEditor(): Promise<void> {
  app.focus({ steal: true });
  const { canceled, filePaths } = await dialog.showOpenDialog({
    title: OPEN_IMAGE_LABEL, properties: ["openFile"], filters: [IMPORT_FILTER],
  });
  const file = filePaths[0];
  if (canceled || !file) return;
  const { saveFolder } = readSettings(app.getPath("userData"));
  try {
    const dir = await importImage(process.env, saveFolder, file, async (f) => {
      const img = nativeImage.createFromPath(f);
      const { width, height } = img.getSize();
      if (width < 1 || height < 1) throw new Error(`“${basename(f)}” could not be read as an image.`);
      return extname(f).toLowerCase() === ".png" ? { width, height } : { width, height, png: img.toPNG() };
    });
    editStill(dir);
  } catch (e: any) {
    await dialog.showMessageBox({ type: "warning", message: "Couldn’t open that image", detail: String(e?.message ?? e) });
  }
}

/**
 * Puts the menu-bar item up with whatever state the app is in now. Called at
 * launch and again whenever the "Show icon in" preference brings the item back
 * (STC-502), so the rebuilt menu says Stop if a take is live.
 */
function mountTray(): TrayHandle {
  const ctx = { shortcuts, busy: capturing, recording: sup?.state === "recording" };
  return installTray(ctx, (id) => {
    if (id === "library") return openLibrary();
    if (id === "editor") return void openLatestInEditor().catch((e) => console.error("[editor] open latest failed:", e));
    if (id === "open-image") return void openImageInEditor().catch((e) => console.error("[editor] open image failed:", e));
    if (id === "quit") return app.quit();
    // The same door the overlay bar's Settings control uses (STC-551).
    if (id === "settings") return openSettings();
    if (id === "about") { app.focus({ steal: true }); return app.showAboutPanel(); }
    // STC-576: Move Pill, the pill's keyboard path.
    const spot = PILL_SPOTS.find((s) => id === `pill:${s.spot}`);
    if (spot) return movePillTo(spot.spot);
    const action = BINDABLE_ACTIONS.find((a) => id === `action:${a}`);
    if (!action) return;
    if (action === "record") {
      if (sup?.state === "recording") { void onRecordHotkey(); return; }
      // `recordAndAnnounce` logs and toasts a refusal itself; the catch is for
      // anything it throws on the way, since a bare `void` has no caller to
      // reject to (STC-468).
      void recordAndAnnounce("menu-bar").catch((e) => console.error("[record] menu-bar record failed:", e));
      return;
    }
    // Through `captureAndAnnounce`, like the hotkey: a menu-bar shot used to
    // call `captureStill` bare, so its refusal was dropped AND an open window
    // never heard about the shot at all (STC-465 review).
    if (action === "pick-color") return void pickColorAndAnnounce();
    if (action === "capture-text") return void captureTextAndAnnounce();
    if (isShotAction(action)) void captureAndAnnounce(action, "menu-bar");
  });
}

/** Document windows only: see icon-placement.ts rule 4. */
function documentWindowCount(): number {
  return (win && !win.isDestroyed() ? 1 : 0) + (editorIsOpen() ? 1 : 0) + (stillEditorIsOpen() ? 1 : 0)
    + (settingsWindowIsOpen() ? 1 : 0);
}

/**
 * Makes the menu bar and the Dock match the preference (STC-502). Idempotent:
 * every trigger (a window opening or closing, the preference changing, launch)
 * just calls it.
 */
function reconcileIcons(): void {
  if (quitting) return;
  const want = decideIcons(readSettings(app.getPath("userData")).iconPlacement, documentWindowCount(), pillIsUp());
  setDockVisible(want.dock);
  if (want.tray && !tray) tray = mountTray();
  else if (!want.tray && tray) { tray.destroy(); tray = undefined; }
}

/**
 * For windows that open and close outside `createWindow` (the editors): their
 * own `closed` handlers run after ours, so look a tick later.
 */
function reconcileIconsSoon(): void {
  setImmediate(reconcileIcons);
  // Measured (STC-502, e2e on macOS): `app.dock.hide()` called as the last
  // window closes does not take, and the same call about a second later does.
  // Reconciling is idempotent, so asking once more after that costs nothing
  // when the first already worked.
  setTimeout(reconcileIcons, DOCK_HIDE_RETRY_MS).unref();
}

const DOCK_HIDE_RETRY_MS = 1500;

/** The way back to a window from the menu bar. */
function openLibrary(): void {
  if (!win || win.isDestroyed()) createWindow();
  else {
    win.show(); win.focus();
  }
  reconcileIcons();
  // Without this an accessory app raises the window behind whatever is
  // frontmost, which reads as the click having done nothing.
  app.focus({ steal: true });
}

// ---- required grants (STC-476 MVP slice, STC-518) ---------------------------
//
// `permissions.ts` decides; this reads the helper, remembers what this run has
// seen, and carries out a row's action. The panel itself is the main window's
// `#permissionsheet`, which pulls on load and is pushed on every change.

let permMemory: PermissionsMemory = { screenAtLaunch: null, requested: new Set() };
let permState: PermissionsState = { needed: false, intro: "", rows: [] };
/**
 * This launch's throwaway stream (STC-522, permissions.ts rule 8), at most
 * once per run. Set once and never cleared: a failure is retried at the next
 * launch, not on the next permissions read, so a refusing Mac cannot loop.
 */
let primeInFlight: Promise<void> | undefined;

/**
 * Read both grants from the helper and tell the window. Never throws: an
 * unreadable report is no panel (permissions.ts rule 6).
 *
 * `STC_ASSUME_PERMISSIONS=granted` is the e2e suite's seam (`_e2e-setup.ts`):
 * CI has no grants, and a panel over the main window would stand between
 * every e2e file and the buttons it clicks. It skips the helper entirely, so
 * no command-order test sees an extra command.
 */
async function checkPermissions(): Promise<PermissionsState> {
  if (process.env.STC_ASSUME_PERMISSIONS === "granted") return permState;
  let report: PermissionsReport | null = null;
  try {
    await sup?.ready();
    report = parsePermissions(await sup?.permissions());
  } catch (e) {
    console.error("[permissions] could not read the grants:", e);
  }
  permMemory = remember(permMemory, report);
  permState = permissionsState(report, permMemory, wantedDevices());
  send("permissions:changed", permState);
  if (!primeInFlight && shouldPrimeCapture(report, permMemory, readSettings(app.getPath("userData")).capturePrimed)) {
    primeInFlight = primeCapture();
  }
  return permState;
}

/** The mic and camera the settings choose right now (permissions.ts rule 9). */
function wantedDevices(): WantedDevices {
  const s = readSettings(app.getPath("userData"));
  return { microphone: s.micDeviceUid != null, camera: s.camera };
}

/**
 * After the overlay has closed and the bar's choices are written, before the
 * countdown: the mic and camera this take will use must be allowed. macOS's
 * own prompt is safe to raise here (the overlay's scrim is gone), so a device
 * that was never asked about is asked for now; anything still refused brings
 * the panel forward, with its "Don't use" button, instead of a take that
 * silently lacks the device (STC-475). True means do not start.
 */
async function deviceGrantsBlock(): Promise<boolean> {
  if (process.env.STC_ASSUME_PERMISSIONS === "granted") return false;
  let state = await checkPermissions();
  for (const grant of deviceGrantsPending(state)) {
    const row = state.rows.find((r) => r.grant === grant);
    if (!row?.actions.includes("request")) continue;
    permMemory = { ...permMemory, requested: new Set([...permMemory.requested, grant]) };
    try { await sup?.requestPermission(grant); }
    catch (e) { console.error("[permissions] request failed:", grant, e); }
  }
  state = await checkPermissions();
  if (deviceGrantsPending(state).length === 0) return false;
  openLibrary();
  return true;
}

async function primeCapture(): Promise<void> {
  try {
    const r = await sup?.primeCapture();
    if (r?.ev !== "primed") {
      console.error("[permissions] prime-capture did not prime:", r);
      return;
    }
    writeSettings(app.getPath("userData"), { capturePrimed: true });
    console.log(`[permissions] primed capture (${String(r.frames)} frames in ${String(r.heldMs)} ms)`);
  } catch (e) {
    console.error("[permissions] prime-capture failed:", e);
  }
}

/**
 * Before any overlay opens: true when this capture must not start, with the
 * panel brought forward instead. macOS's own Screen Recording prompt lands
 * UNDER the overlay's scrim (STC-476, 2026-10-02), so the overlay is the one
 * thing that must not come first. Always re-reads (STC-520): a grant revoked
 * in System Settings after launch is caught here, not by a refused take. It
 * is one cheap helper round trip, and `checkPermissions` skips it entirely
 * under the e2e suite's seam.
 */
async function permissionsBlock(kind: "record" | "still"): Promise<boolean> {
  // A capture asked for while the throwaway stream is still running waits for
  // it, so the overlay never opens over the consent it is there to raise.
  await primeInFlight;
  if (!blocksCapture(await checkPermissions(), kind)) return false;
  openLibrary();
  return true;
}

ipcMain.handle("permissions:get", async (): Promise<PermissionsState> => checkPermissions());
ipcMain.handle("permissions:act", async (_e, grant: unknown, action: unknown): Promise<PermissionsState> => {
  if (!isGrant(grant) || !isRowAction(action)) return permState;
  if (action === "open-settings") {
    await shell.openExternal(SETTINGS_URLS[grant]).catch((e) => console.error("[permissions] open settings:", e));
    return permState;
  }
  if (action === "relaunch") {
    // Through `quit`, not `exit`: the quit path stops the helper cleanly.
    app.relaunch();
    app.quit();
    return permState;
  }
  if (action === "turn-off") {
    // Only the optional rows have this action (permissions.ts rule 9).
    if (grant === "microphone") writeSettings(app.getPath("userData"), { micDeviceUid: null });
    else if (grant === "camera") writeSettings(app.getPath("userData"), { camera: false });
    else return permState;
    broadcastSettingsChanged();
    return checkPermissions();
  }
  permMemory = { ...permMemory, requested: new Set([...permMemory.requested, grant]) };
  try { await sup?.requestPermission(grant); }
  catch (e) { console.error("[permissions] request failed:", grant, e); }
  return checkPermissions();
});

function startSupervisor(): void {
  sup = HelperSupervisor.start(HELPER, {
    statsIntervalMs: 500,
  });
  sup.on("ready", (l) => send("helper:ready", l));
  // STC-572: Vision's first call by a new helper binary takes ~40 s, so pay
  // it in the background on every helper start (cheap once it has been paid).
  // Nothing waits on it, and a failure only means the first Capture Text is slow.
  sup.on("ready", () => {
    const helper = sup;
    void helper?.warmText()
      .then((r) => console.log(`[text] Vision warmed in ${Math.round(Number(r.ms ?? 0))} ms`))
      .catch((e) => console.error("[text] Vision warm-up failed:", e?.detail ?? e?.message ?? e));
  });
  // STC-539: the diagnostics table is off screen for the whole take (the
  // library is hidden for it, STC-550), which is exactly when the camera's
  // count matters, so it goes to stdout too.
  let cameraLogBucket = -1;
  sup.on("stats", (l) => {
    send("helper:stats", l);
    const s = l as { cameraFrames?: number; elapsedMs?: number };
    if (s.cameraFrames == null || s.elapsedMs == null) { cameraLogBucket = -1; return; }
    const bucket = Math.floor(s.elapsedMs / 5000);
    if (bucket === cameraLogBucket) return;
    cameraLogBucket = bucket;
    console.log(`[camera] ${s.cameraFrames} frames at ${(s.elapsedMs / 1000).toFixed(1)}s`);
  });
  sup.on("respawned", (i) => send("helper:respawned", i));
  sup.on("gave-up", (i) => send("helper:gave-up", i));
  // The helper died mid-take (STC-530). Since the helper keeps anchors.partial.json current,
  // what it wrote up to ~2 s before can be finished into an ordinary take and put up as its
  // panel — the same panel a clean stop gets. The renderer is told which happened: a
  // recovered take needs no toast (the panel carries the reason), one that could not be
  // recovered is left in temp storage, untouched, for launch recovery to offer.
  sup.on("recording-lost", (i) => { void onRecordingLost(i); });
  // Stopped cleanly without being asked — the take is intact, unlike a loss.
  // Still in TEMP storage (STC-487): a stop never promotes, so `dir` is a temp
  // path and nothing is in the library yet. The panel `take-ended` puts up is
  // where it gets decided on.
  sup.on("recording-ended", (i) => send("helper:recording-ended", i));
  // STC-531: the renderer no longer toasts a helper-decided stop; the take's
  // panel says why. A stop with no take directory has no panel to say it, so
  // that one alone is still a toast — the bare cause, or the bare reason.
  sup.on("recording-ended", (i) => {
    if (quitting || typeof i?.dir === "string") return;
    const reason = typeof i?.reason === "string" ? i.reason : "unknown";
    showNotice(stopCause(reason) ? `The recording stopped. ${stopCause(reason)}` : `The recording stopped (${reason}).`);
  });
  // A take ended cleanly — asked for or not — and is waiting for a decision
  // (STC-487). The ONE place a recording's panel is presented from a stop.
  sup.on("take-ended", (i) => { void onTakeEnded(i?.dir, i?.reason); });
  sup.on("helper:warning", (l) => send("helper:warning", l));
  // STC-287. The camera opens off the critical path (deliberately — see
  // Capture.swift), so it goes live a second or so AFTER recording starts. The
  // helper has always announced that; nothing was listening, so the user's only
  // evidence the camera worked was a PiP appearing ~1.4 s into playback, which
  // reads as a glitch rather than as the camera starting.
  sup.on("helper:camera-started", (l) => {
    // Where the camera's open went and whether the pre-Record warm-up was used, in the
    // terminal where the heartbeat's `[camera] N frames` lines already are.
    console.log(`[camera] started: ${JSON.stringify((l as any).timings ?? {})}`);
    send("helper:camera-started", l);
  });
  // STC-233: same reasoning, one device over — the mic also opens off the
  // critical path (MicCapture.swift) and reports separately once it resolves.
  sup.on("helper:mic-started", (l) => {
    console.log(`[mic] started: ${JSON.stringify((l as any).timings ?? {})}`);   // STC-590
    send("helper:mic-started", l);
  });
  // STC-590: each audio track's first sample against the screen's first frame (ms from t0).
  sup.on("helper:audio-first-sample", (l) => {
    const e = l as any;
    const lag = typeof e.displayFirstFrameMs === "number" ? e.firstSampleMs - e.displayFirstFrameMs : "?";
    console.log(`[${e.track}] first sample at ${e.firstSampleMs} ms, screen first frame at ${e.displayFirstFrameMs ?? "?"} ms, lag ${lag} ms, ${JSON.stringify(e.timings ?? {})}`);
  });
  // STC-638: the camera menu's live view. Frames are the lossy channel's (a dropped
  // one is fine), and an unsolicited stop is the helper's own (timeout, unplugged,
  // a take starting); the reply to OUR stop carries a seq and never reaches here.
  sup.on("helper:camera-preview-frame", (l) => {
    const e = l as { w?: unknown; h?: unknown; jpeg?: unknown };
    if (typeof e.jpeg === "string" && typeof e.w === "number" && typeof e.h === "number") {
      // One preview runs at a time: the record bar's, when it is up, else Settings'.
      if (overlayIsOpen()) pushCameraPreviewFrame({ w: e.w, h: e.h, jpeg: e.jpeg });
      else if (settingsPreview.frame()) sendToSettingsWindow("settings:camera-frame", { w: e.w, h: e.h, jpeg: e.jpeg });
    }
  });
  sup.on("helper:camera-preview-stopped", (l) => {
    const e = l as { reason?: unknown };
    if (typeof e.reason !== "string") return;
    if (overlayIsOpen()) noteCameraPreviewStopped(e.reason);
    else settingsPreview.stopped(e.reason);
  });
  // STC-528's `helper:level` goes to the pill's own window (`pill-window.ts`), not here.
  // STC-388: the tray's Record item reads as Stop while a take is live, and
  // its own state can change with no window open to notice — reuse the same
  // heartbeat-confirmed events the pill already listens to (STC-375) rather
  // than adding a second poll.
  sup.on("stats", reconcileTrayRecording);
  sup.on("recording-ended", reconcileTrayRecording);
  sup.on("recording-lost", reconcileTrayRecording);
  // The library window kept its own copy of this state for its Record button
  // (STC-388 review, Finding 2). The button left with STC-584, and the copy
  // with it: the tray and the pill are the only surfaces showing a take.
}

/**
 * Whether the tray's own template last believed a take was live — compared
 * against `sup.state` on every heartbeat so `tray?.update` is only called on
 * an actual transition, not every 500ms.
 */
let trayKnownRecording = false;
function reconcileTrayRecording(): void {
  const recording = sup?.state === "recording";
  if (recording === trayKnownRecording) return;
  trayKnownRecording = recording;
  tray?.update({ shortcuts, busy: capturing, recording });
}

/**
 * Put up a recording's panel (STC-487). ONE builder for its three callers —
 * a clean stop (`take-ended`), crash recovery, and Trash-undo — because a
 * second copy is the defect this repo keeps finding.
 *
 * It reads the take's own `anchors.json` once for the card's meta line
 * (duration and scope). A missing or unreadable one degrades that line to
 * empty and NEVER the panel: a take that cannot describe itself still needs
 * Save and Trash. And a failure to present at all is logged and swallowed —
 * the take stays in temp storage where recovery will find it, because a panel
 * failure must never cost the take (the STC-296 rule).
 *
 * Never `silent`: `thumbnail.skip` means "straight to the clipboard", and a
 * recording's Copy is a render with progress (STC-488) that wants the panel
 * to show it (decided with Patrick, 2026-09-30).
 */
const takeLookNotices = new Map<string, string>();

async function presentRecordingPanel(dir: string, origin: "fresh" | "library"): Promise<boolean> {
  // STC-626: a wallpaper that could not be read, held until now because a mid-take
  // line would be filmed. Taken out here so unreadable anchors do not lose it too.
  const lookNotice = takeLookNotices.get(dir);
  takeLookNotices.delete(dir);
  let recording: { durationMs: number; scope: string; reason?: string; action?: StopAction } =
    { durationMs: 0, scope: "Screen", reason: lookNotice };
  try {
    const anchors = JSON.parse(await readFile(join(dir, "anchors.json"), "utf8"));
    // STC-237: a mic or camera that ended early is a second sentence after the stop's own.
    const reason = [panelReason(anchors.stop), trackLossLine(anchors), lookNotice].filter(Boolean).join(" ") || undefined;
    recording = { durationMs: recordingDurationMs(anchors), scope: recordingScopeLabel(anchors),
                  reason, action: panelAction(anchors.stop) };
  } catch (e) {
    console.error("[recording-panel] could not read anchors.json for the card:", dir, e);
  }
  try {
    presentThumbnail({
      dir, recording, corner: readSettings(app.getPath("userData")).thumbnail.corner,
      take: { kind: "recording", origin },
      dist: here, rendererDir: join(here, "..", "renderer"),
    });
    if (origin === "fresh") startBackgroundCopy(dir);
    return true;
  } catch (e) {
    console.error("[recording-panel] could not present the panel:", dir, e);
    return false;
  }
}

/**
 * The reason Show Clicks reaches the transform at all: the choice is written
 * into the take's project.json (project-13) so `render()` reads it from the
 * project, never from a live setting (take-project.ts has the argument).
 *
 * Written right after `start` succeeds (STC-493), not when the take ends: a
 * take the app or helper dies in is recovered next launch and must come back
 * with the choice it was recorded with. The helper never touches project.json,
 * and recovery and the library classify on anchors.json.
 *
 * Never throws and never overwrites. A take with no document is rendered with
 * defaults, so a failure here costs the user's choice, not their recording —
 * logged, not surfaced; and an existing project.json is the editor's and wins.
 */
async function writeRecordTimeProject(dir: string, choices: RecordTimeChoices): Promise<void> {
  try {
    const text = recordTimeProject(choices);
    if (text !== null) await writeFile(join(dir, "project.json"), text, { flag: "wx" });
  } catch (e) {
    console.error(`[record] could not write the take's project.json (${(e as Error).message}); it keeps the defaults`);
  }
}

/**
 * Recovered takes whose panel could not go up because a NEW take was recording (STC-530): a
 * panel presented mid-take is visible and would be filmed. Drained by `showThumbnailsAfterCapture`,
 * the one place panels come back once no take is live.
 */
const deferredRecoveredPanels: string[] = [];

/** Panels hidden for a capture come back, then any recovered take that had to wait gets its panel. */
function showThumbnailsAfterCapture(): void {
  showHiddenThumbnails();
  presentDeferredRecoveredPanels();
}

/** The deferred queue's ONE drain: only once no take is live (`sup.state`, the named authority). */
function presentDeferredRecoveredPanels(): void {
  if (quitting || sup?.state === "recording") return;
  for (const dir of deferredRecoveredPanels.splice(0)) void presentRecordingPanel(dir, "fresh");
}

/**
 * Have the helper write `dir`'s `poster.jpg` (STC-671). The frame is chosen from the
 * take's own anchors; a take with none yet gets frame 0. Returns whether a poster now
 * exists. Never throws: a recording without a picture is a dark tile, not an error.
 */
async function makePosterFor(dir: string): Promise<boolean> {
  const helper = sup;
  // `STC_NO_POSTERS`: the e2e launcher's default (see `app/test/_launch.ts`).
  if (!helper || process.env.STC_NO_POSTERS) return false;
  let durationMs = 0;
  try {
    durationMs = recordingDurationMs(JSON.parse(await readFile(join(dir, "anchors.json"), "utf8"))) ?? 0;
  } catch { /* no anchors yet: frame 0 */ }
  try {
    await helper.makePoster(dir, durationMs);
    return true;
  } catch (err: any) {
    console.error("[poster] could not make one for", dir, String(err?.detail ?? err?.message ?? err));
    return false;
  }
}

/** Takes already asked for a poster this session: a failed make is not retried on every listing. */
const posterAsked = new Set<string>();

/**
 * Older takes have no `poster.jpg` (STC-671). When the library is listed, ask the helper for
 * each missing one, once per session, in the background, and tell the window when a file has
 * actually landed so it rescans and the tile picks it up. The tile never asks for itself: a
 * tile that did changed its DOM while the editor e2e clicked it, and wedged those tests.
 * Nothing is sent when no file appeared (the fake helper, a refusal), so there is no rescan loop.
 */
function ensurePosters(items: readonly LibraryItem[]): void {
  for (const item of items) {
    const dir = item.dir;
    if (item.kind !== "recording" || item.thumbnail.source !== "none" || !dir || posterAsked.has(dir)) continue;
    posterAsked.add(dir);
    void makePosterFor(dir).then(async (made) => {
      if (made && await stat(join(dir, POSTER_FILE)).then(() => true, () => false)) libraryChanged();
    });
  }
}

/**
 * A take ended cleanly (`HelperSupervisor`'s `take-ended`).
 *
 * Quitting does not present: `shutdown()` stops a live take, which fires this
 * too, and a panel for a window that is being torn down is worse than none.
 * The take stays in temp storage and the recovery prompt offers it next launch
 * — the same backstop Quit Anyway already relies on.
 */
async function onTakeEnded(dir: unknown, reason?: unknown): Promise<void> {
  if (typeof dir !== "string") return;
  if (quitting) return;
  // The panels hidden for this recording come back FIRST, so the new one is
  // unshifted in FRONT of them: it lands at the corner with the older stack
  // behind it, and its own focus-on-paint takes over from `afterCapture`'s
  // focus on `panels[0]`. That ordering is deliberate.
  showThumbnailsAfterCapture();
  // STC-527's worst case (STC-530): the helper stopped cleanly but anchors.json could not be
  // written. Its partial still describes the take; finish it with the reason the helper gave,
  // in the take's vocabulary (`takeEndedStopReason`: `stopped` -> `user`, the supervisor's own
  // `helper-idle`/`helper-stopped` -> `error`, anything anchors-11 accepts unchanged).
  if (await hasPartialAnchors(dir)) {
    const r = await recoverTake(dir, takeEndedStopReason(reason));
    if (!r.ok) console.error("[take-ended] anchors.json is missing and the take could not be finished:", dir, r.why);
    // Recovery took time: a quit or a new take may have begun meanwhile.
    if (quitting) return;
    if (sup?.state === "recording") { if (r.ok) deferredRecoveredPanels.push(dir); return; }
  }
  // STC-671: the Library picture, made now so the tile has it the first time it is listed.
  // Fire and forget: a failure costs the picture only (the tile asks again, lazily).
  void makePosterFor(dir);
  // STC-579: the pill is for a recording in progress and says nothing after a stop (it
  // is already gone), so the panel goes up at once for every stop, with no wait.
  const helperDecided = typeof reason === "string" && isHelperDecidedStop(reason);
  // The panel is the only place a helper-decided stop says why (STC-531: no
  // toast). If it cannot go up, the take is still in temp storage for launch
  // recovery, and the why is said here instead of nowhere.
  if (!(await presentRecordingPanel(dir, "fresh")) && helperDecided) {
    showNotice(`${panelReason({ reason: reason as string })} It will be offered the next time Capture opens.`);
  }
}

/**
 * The helper died mid-take (`HelperSupervisor`'s `recording-lost`, which carries the take's
 * temp `dir`). Panels hidden for the take come back first either way (STC-487). Quitting does
 * not present, the same rule as `onTakeEnded`: the take stays for next launch's recovery.
 */
async function onRecordingLost(i: { dir?: unknown } & Record<string, unknown>): Promise<void> {
  showThumbnailsAfterCapture();
  let recovered = false;
  if (typeof i.dir === "string" && !quitting) {
    const r = await recoverTake(i.dir, RECOVERY_STOP_REASON);
    recovered = r.ok;
    if (!r.ok) console.error("[recording-lost] could not recover the take:", i.dir, r.why);
    // Recovery took time: quitting leaves the take for launch recovery; a take already
    // recording again must not be filmed with a panel, so the panel waits (see above).
    else if (quitting) { /* on disk, offered next launch */ }
    else if (sup?.state === "recording") deferredRecoveredPanels.push(i.dir);
    else await presentRecordingPanel(i.dir, "fresh");
  }
  send("helper:recording-lost", { ...i, recovered });
  // The opening `showThumbnailsAfterCapture()` cannot drain the deferred queue: the supervisor
  // emits `recording-lost` synchronously from its exit handler while `state` still reads
  // "recording", and only sets "starting" (or "failed") after the emit returns. So a take A
  // deferred behind a take B that then ALSO crashed would wait for some later capture. Drain
  // once more here, after a tick, so the exit handler has finished even on the path above that
  // never awaited; `sup.state` then reads "recording" only if a NEW take really is live.
  await Promise.resolve();
  presentDeferredRecoveredPanels();
}

/**
 * Purge, then — whatever survives that — offer to recover it (STC-393).
 *
 * Order matters: a temp take that is only stale gets silently deleted by the
 * purge and must never reach the prompt, or "N unsaved takes recovered"
 * would include things the app itself just decided to throw away.
 *
 * Nothing can be "claimed" yet at the point this runs — no capture has
 * started this session — so every survivor is, by definition, something a
 * PREVIOUS run left behind with no panel and no clean stop to claim it.
 *
 * ## The count is what Review delivers (STC-465 review)
 *
 * "N unsaved takes recovered" used to count every temp take, while Review
 * only had a path for stills and recordings: an `unknown` take — a
 * directory with a surviving `display.mp4` and no `anchors.json`, the exact
 * shape a helper crash mid-take leaves — was counted, then `console.error`ed
 * and left in temp storage for the purge. So the number said more than the
 * user was then shown, and the take most likely to matter (the one that was
 * running when things died) was the one silently skipped. Now every counted
 * take has a way in front of the user, and an `empty` directory — nothing
 * with a byte in it — is removed before counting rather than counted as a
 * take nobody can be shown.
 */
async function recoverUnsavedTakes(): Promise<void> {
  // Adjacent to STC-468: called `void` at the end of `app.whenReady()`, with
  // nothing to catch a rejection. The purge and the list already have their
  // own `.catch`, but `dialog.showMessageBox` below did not, and neither did
  // the per-take recovery loop as a WHOLE (only individual takes inside it
  // were guarded) — a throw from anywhere else in this function used to be an
  // unhandled rejection at startup. Wrapped the same way `captureStill`
  // wraps a whole request: reported, never silently fatal.
  // Declared outside the `try` so the notice after it can still report what
  // was delivered before anything threw.
  let failed = 0;
  try {
    await purgeStaleTempTakes(process.env).catch((e) => {
      console.error("[temp-takes] purge failed:", e);
      return [];
    });
    const found = await listTempTakes(process.env).catch((e) => {
      console.error("[temp-takes] could not list temp storage:", e);
      return [] as TempTakeInfo[];
    });
    // A directory the helper made and died before writing a byte into. There
    // is nothing in it to offer, so it is neither counted nor kept.
    for (const t of found) {
      if (t.kind === "empty") await rm(t.dir, { recursive: true, force: true }).catch(() => {});
    }
    // STC-530: a take the helper died in, from a helper that kept anchors.partial.json.
    // Finished BEFORE counting, so the prompt and Review treat it as the recording it now is;
    // one that cannot be finished is exactly the `unknown` take this code already reveals.
    for (const t of found) {
      if (t.kind !== "partial") continue;
      const r = await recoverTake(t.dir, RECOVERY_STOP_REASON);
      if (r.ok) t.kind = "recording";
      else { console.error("[recovery] could not finish a crashed take:", t.dir, r.why); t.kind = "unknown"; }
    }
    const orphaned = found.filter((t) => t.kind !== "empty");
    if (orphaned.length === 0) return;

    const unfinished = orphaned.filter((t) => t.kind === "unknown").length;
    const { response } = await dialog.showMessageBox({
      type: "info",
      buttons: ["Review", "Discard all"],
      defaultId: 0,
      cancelId: 0,
      message: orphaned.length === 1 ? "1 unsaved take recovered" : `${orphaned.length} unsaved takes recovered`,
      detail: "The app didn't shut down cleanly last time — these takes never made it to your library."
        + (unfinished === 0 ? ""
          : unfinished === 1 && orphaned.length === 1
          ? "\n\nIt stopped before it finished writing, so it can't be opened here. Review shows what survived in Finder."
          : unfinished === 1
          ? "\n\n1 of them stopped before it finished writing, so it can't be opened here. Review shows what survived in Finder."
          : `\n\n${unfinished} of them stopped before they finished writing, so they can't be opened here. Review shows what survived in Finder.`),
    });

    if (response === 1) {
      for (const t of orphaned) await rm(t.dir, { recursive: true, force: true }).catch(() => {});
      return;
    }

    // Oldest first: `presentThumbnail` always unshifts its newest call to the
    // front of the stack, so presenting in this order leaves the genuinely
    // most-recent recovered take frontmost — matching the ticket's "most
    // recent first, and focuses it" (STC-392 focus rule 1 does the actual
    // focusing now; see thumbnail-window.ts).
    const ordered = [...orphaned].reverse();
    const { thumbnail, saveFolder } = readSettings(app.getPath("userData"));
    /**
     * The way in for anything the app cannot open itself: moved out of temp
     * storage into the same `raw/` a recording is promoted into — the user's
     * own folder, where it is KEPT rather than purged — and revealed there in
     * Finder. Reconstructing a take document from a bare, possibly unfinalised
     * video is deliberately not attempted; the files are handed over as they are.
     */
    const reveal = async (t: TempTakeInfo): Promise<void> => {
      try {
        shell.showItemInFolder(await promoteIntoLibrary(saveFolder, t.dir));
      } catch (e) {
        console.error("[recovery] could not move a recovered take out of temp storage:", t.dir, e);
        failed++;
      }
    };
    for (const t of ordered) {
      if (t.kind === "still") {
        let shot: unknown;
        try {
          shot = JSON.parse(await readFile(join(t.dir, "shot.json"), "utf8"));
        } catch (e) {
          // A still whose document cannot be read is revealed rather than
          // re-offered: left in temp storage it would be counted on every
          // launch and shown on none of them.
          console.error("[recovery] could not read a recovered still — revealing it instead:", t.dir, e);
          await reveal(t);
          continue;
        }
        // Offered: the purge's clock starts HERE, never before (temp-takes.ts,
        // `purgeStaleTempTakes`). A still whose panel is now ignored again stays
        // in temp storage, is offered again on the next launch, and goes a week
        // after this FIRST offer. Marked BEFORE the panel exists, so a Save
        // pressed on it at once cannot race this write into a directory that
        // has just moved. Best-effort: a marker that could not be written only
        // means the take is kept longer, never lost sooner.
        await markOfferedForRecovery(t.dir).catch((e) => {
          console.error("[recovery] could not mark a still as offered:", t.dir, e);
        });
        try {
          presentThumbnail({
            dir: t.dir, shot, corner: thumbnail.corner,
            // A recovered temp take has never been decided on — nobody has
            // said yes to it, the same as an ordinary fresh capture.
            take: { kind: "shot", origin: "fresh" },
            dist: here, rendererDir: join(here, "..", "renderer"),
          });
        } catch (e) {
          console.error("[recovery] could not reopen a recovered still:", t.dir, e);
          failed++;
        }
      } else if (t.kind === "recording") {
        // Offered, as a still is: marked BEFORE the panel exists (same race,
        // same reason), and presented the same way — nobody has said yes to a
        // recovered take. A recording that could not get a panel stays in
        // temp storage and is offered again next launch.
        await markOfferedForRecovery(t.dir).catch((e) => {
          console.error("[recovery] could not mark a recording as offered:", t.dir, e);
        });
        if (!(await presentRecordingPanel(t.dir, "fresh"))) failed++;
      } else {
        // `unknown`: something survived — usually a `display.mp4` whose take
        // never reached the clean stop that writes `anchors.json` — but no
        // document the library can open, and a `raw/` child with neither
        // document is not a bundle to its scan (nor an orphan to
        // `findOrphanedBundles`, which needs `capture.json`). So Finder is
        // where it can be seen.
        await reveal(t);
      }
    }
  } catch (e) {
    console.error("[recovery] could not recover unsaved takes:", e);
  }
  // A take Review could not deliver is still in temp storage, NOT marked as
  // offered, so the purge leaves it alone and the next launch asks again —
  // which is exactly what this says, rather than a count that silently
  // overstated what was shown.
  if (failed > 0) {
    showNotice(failed === 1
      ? "1 recovered take couldn't be opened. It's still kept, and will be offered again the next time you open the app."
      : `${failed} recovered takes couldn't be opened. They're still kept, and will be offered again the next time you open the app.`);
  }
}

/** How often to sweep temp storage for stale takes while the app keeps running. */
const TEMP_PURGE_INTERVAL_MS = 12 * 60 * 60 * 1000;

// STC-399: the editor's export dialog has no other way to reach
// `app.getVersion()` — it is a renderer, sandboxed like every other window.
ipcMain.handle("app:version", () => app.getVersion());

/**
 * Carry `settings.json` across the rename to Capture (STC-397).
 *
 * `productName` sets `app.getName()`, which sets `app.getPath("userData")` —
 * so renaming the product moves that folder from `…/stc-screen-recorder` to
 * `…/Capture`, and a user's camera choice, mic, four custom hotkeys, still
 * destination and share destination are orphaned: still on disk, in a folder
 * the app no longer reads.
 *
 * `settings.json` is the ONLY file this app writes there — everything else
 * in that directory is Chromium's (caches, GPUCache, Local State) and
 * regenerates on demand — so this copies that one file rather than dragging
 * a stale browser cache into the new folder under a new name.
 *
 * The legacy directory is resolved as a SIBLING of the current one rather
 * than rebuilt from `homedir()` + a hardcoded `Library/Application Support`:
 * Electron already knows where user data lives on this platform, and
 * spelling that path a second time here is how the migration silently
 * stops finding anything the first time it runs somewhere unexpected.
 *
 * Runs on EVERY launch and must therefore be idempotent: it does nothing
 * once the new file exists, so a settings change made after the rename is
 * never overwritten by the pre-rename copy.
 */
function migrateLegacyAppData(): void {
  const current = app.getPath("userData");
  const legacy = join(dirname(current), LEGACY_APP_DIR_NAME);
  if (legacy === current) return;
  const from = join(legacy, "settings.json");
  const to = join(current, "settings.json");
  if (!existsSync(from) || existsSync(to)) return;
  try {
    mkdirSync(current, { recursive: true });
    copyFileSync(from, to);
    // COPIED, not moved: if this build is rolled back, the old app finds its
    // settings exactly where it left them. The cost is one stale file in a
    // folder nothing else writes to, which is cheaper than the alternative.
    console.log(`[rename] carried settings.json across from ${legacy}`);
  } catch (e) {
    console.error("[rename] could not carry settings.json across:", e);
  }
}

/**
 * Set once, if ever, by `powerMonitor`'s own `shutdown` event — see the
 * long comment at `quitDecision`'s call site in `before-quit` for what this
 * is and is not known to do on this machine.
 */
let systemShuttingDown = false;

/**
 * STC-468: a process-level backstop. Until now nothing in this file (or
 * anywhere else in the repo) installed `unhandledRejection` or
 * `uncaughtException` — Node's default for the first is a stderr warning
 * (survivable), but Electron's default for the second is to crash the whole
 * main process, silently taking a live recording or capture down with it and
 * leaving no trace of why.
 *
 * Logged loudly, never fatal by itself — the same "never throws" rule
 * `captureStill` already applies to a single request, applied here to the
 * process as a whole: visible is the fix, not a forced exit. A fault severe
 * enough to leave the process actually unable to continue still crashes on
 * its own, same as before; this only removes the SILENT crash and the
 * silent drop.
 *
 * Installed before `app.whenReady()`, so nothing during startup — a helper
 * spawn, a settings read, a migration — has a window with no backstop at all.
 */
process.on("unhandledRejection", (reason) => {
  console.error("[process] unhandled rejection:", reason);
});

process.on("uncaughtException", (error) => {
  console.error("[process] uncaught exception:", error);
});

app.whenReady().then(async () => {
  // Subscribed before anything else touches quit machinery, so there is no
  // window during startup where a shutdown notification could arrive and be
  // missed. See the comment at `quitDecision`'s call site for the whole
  // story; this line by itself proves only that the module is reachable.
  powerMonitor.on("shutdown", () => { systemShuttingDown = true; });

  // STC-568: an e2e test whose app may die mid-test asks for the window log
  // from launch, so the lines before the death name the window.
  if (process.env[WINDOW_LOG_ENV] === WINDOW_LOG_AT_LAUNCH) {
    startWindowLog(app, BrowserWindow.getAllWindows(), WINDOW_LOG_AT_LAUNCH);
  }

  // STC-466: one guard covering every WebContents this app ever creates —
  // the main window, the editor, the still editor, one overlay per display,
  // the countdown panel, one thumbnail panel per capture, and the toast —
  // rather than seven copies that could each drift, or a future eighth
  // window nobody remembered to wire up by hand. `web-contents-created`
  // fires for all of them.
  //
  // Every page here is a bundled file:// page this app loads itself with
  // `loadFile`; none of them has a reason to navigate anywhere else, open a
  // second window, or be granted a permission a screen recorder's own
  // renderer would ever ask for. Denying all three unconditionally is the
  // safe default — a future window that genuinely needs one of them earns it
  // explicitly, rather than every window inheriting Electron's permissive
  // defaults until someone notices.
  //
  // `will-navigate` fires only for navigation the PAGE initiates (a clicked
  // link, `window.location`) — never for this process's own `loadFile`/
  // `loadURL` calls, which is exactly why `editor-window.ts` can re-navigate
  // the editor to a different take without tripping this guard.
  app.on("web-contents-created", (_event, contents) => {
    contents.on("will-navigate", (navEvent) => navEvent.preventDefault());
    contents.setWindowOpenHandler(() => ({ action: "deny" }));
    // Not a bare deny-all: the editor's Publish flow (share.ts/editor.ts) copies
    // the embed snippet via `navigator.clipboard.writeText`, which Chromium
    // gates behind the `clipboard-sanitized-write` permission — the ONE web
    // permission this app's own renderers actually use. Denying it here would
    // regress that copy silently (it already falls back to a "could not copy"
    // message, so nothing would visibly crash, making it easy to miss).
    // Everything else (camera, mic, geolocation, notifications, ...) is
    // genuinely unused — capture goes through the Swift helper, never through
    // an Electron/Chromium permission — so those stay denied.
    contents.session.setPermissionRequestHandler((_wc, permission, callback) => {
      callback(permission === "clipboard-sanitized-write");
    });
  });

  // FIRST, before anything reads settings or looks for unsaved takes — both
  // of those resolve paths that this rename moved (STC-397).
  migrateLegacyAppData();
  await migrateLegacyTempTakes(process.env)
    .then((n) => { if (n) console.log(`[rename] carried ${n} unsaved take(s) across`); })
    .catch((e) => { console.error("[rename] could not carry unsaved takes across:", e); });

  // STC-399: the model code's identity on the one surface Electron owns
  // outright — no custom Menu is ever built here, so this app keeps the
  // platform's default menu, which already has an "About" item; this only
  // customises what it shows. `app.getVersion()` reads package.json's own
  // "version" the same way `app.getPath("userData")` already reads its
  // "name" — the ONE place either is typed.
  app.setAboutPanelOptions({
    applicationName: PRODUCT_NAME,
    applicationVersion: productStamp(app.getVersion()),
  });
  // Ensured once, here, rather than by every capture: the leaf take directory
  // is the helper's to create, but the temp root itself (several levels deep
  // under Application Support) is this app's.
  await mkdir(tempTakesRoot(process.env), { recursive: true }).catch((e) => {
    console.error("[temp-takes] could not create the temp root:", e);
  });
  setInterval(() => {
    void purgeStaleTempTakes(process.env).catch(() => {});
    // `raw/` bundles are NOT swept here any more (STC-435): an unattended
    // pass could only ever act when orphanhood was provable, and told nobody
    // when it was not. Reclaim space (`recorder:reclaimSpace`) is the one
    // path that trashes a bundle, and only after the user has seen it.
  }, TEMP_PURGE_INTERVAL_MS);
  // Keeps every promise `panel:trash` makes (STC-392 Task 6): whatever
  // `pendingTrash.due()` hands back has had its whole undo window elapse, so
  // it is committed to the real Trash here rather than on any UI timer.
  setInterval(() => {
    for (const dir of pendingTrash.due()) {
      shell.trashItem(dir).catch((e) => {
        console.error("[trash] could not commit a promised deletion:", dir, e);
      });
    }
  }, TRASH_SWEEP_INTERVAL_MS);
  // STC-488: its own timer (see COPY_PURGE_INTERVAL_MS), and the first round
  // after startup rather than during it, since it asks the helper.
  setTimeout(() => { void purgeCopies(); }, COPY_PURGE_FIRST_DELAY_MS);
  setInterval(() => { void purgeCopies(); }, COPY_PURGE_INTERVAL_MS);

  startSupervisor();
  shortcuts = readSettings(app.getPath("userData")).shortcuts;
  // The menu bar first, and deliberately: with no window at launch, this is
  // the way in (unless the preference is Dock only).
  reconcileIcons();
  applyShortcuts(shortcuts);
  void offerNewShortcutDefaults().catch((e) => console.error("[shortcuts] defaults offer failed:", e));
  // STC-502: launch shows no window. The e2e suite opts back in
  // (`_e2e-setup.ts`) because most of its tests drive the library's page.
  if (process.env.STC_OPEN_LIBRARY_ON_LAUNCH === "1") createWindow();
  // STC-476: before the first capture can be asked for. The window also pulls
  // on load; whichever lands first is this run's launch state.
  void checkPermissions();
  // The Dock icon opens the library; `openLibrary` raises the one that exists
  // rather than making a second.
  app.on("activate", openLibrary);
  app.on("browser-window-created", (_e, w) => {
    w.once("closed", reconcileIconsSoon);
    reconcileIconsSoon();
  });
  // Fire-and-forget: a window already exists for "Review" to bring forward,
  // and nothing else in startup depends on this finishing first.
  void recoverUnsavedTakes();
});

app.on("window-all-closed", async () => {
  // A take in flight when its window goes is ENDED, not abandoned: the helper
  // would otherwise keep recording with nothing left that could stop it.
  // `stopRecording` leaves it in temp storage and `take-ended` puts up its panel (STC-487).
  if (sup?.state === "recording") await sup.stopRecording().catch(() => {});
  // On macOS the app stays alive and the helper stays with it. Shutting the
  // helper down here left a reopened window (Dock click) with a supervisor
  // that was "stopped" for good — every Record failed with "helper already
  // exited" until the app was relaunched. Elsewhere, quitting shuts it down.
  if (process.platform !== "darwin") { app.quit(); return; }
  // Nothing on screen: the app is now only its menu-bar item and its hotkeys.
  // Whether the Dock icon stays is the preference's call (STC-502).
  reconcileIcons();
});

// Devices are released on a deliberate quit, not left to process teardown —
// and a recording in flight is stopped first (see HelperSupervisor.shutdown).
// Electron does not await an async listener here, so the first pass holds
// the quit until the shutdown has actually finished, then re-issues it.
let quitting = false;

/**
 * The teardown every quit eventually runs, whichever path decided to allow
 * it — a plain quit with nothing unsaved, "Quit Anyway", or "Save All" once
 * the promotions it does are finished.
 *
 * An overlay still up at quit would outlive its window list and sit on the
 * screen with nothing left to answer it. A thumbnail still up is closed
 * WITHOUT exporting or deleting anything (STC-392 D7) — its take is left
 * exactly where it is (in the library if `before-quit` already promoted it
 * for Save All, in temp storage otherwise), where STC-393's recovery prompt
 * offers a temp one back on the next launch. Nothing here ever deletes a
 * take (ruling 3) — `closeThumbnail`'s own doc comment says the same of the
 * windows it destroys.
 *
 * The one EXCEPTION to "nothing here deletes a take" is a promise `panel:trash`
 * already made (STC-392 Task 6, `pending-trash.ts`): quitting KEEPS it rather
 * than losing it, because a promised deletion left sitting in temp storage
 * would be found by STC-393's recovery prompt on the next launch and offered
 * back as an "unsaved take" — the app handing someone a thing they deliberately
 * deleted. That commit runs BEFORE `closeThumbnail()`, not after: a toast's
 * Undo racing the quit calls `presentThumbnail` again (see `panel:undoTrash`),
 * and ordering it first means that re-presented panel is still in the list
 * `closeThumbnail()` reads and tears down, rather than appearing after that
 * step has already run and outliving it.
 */
function runQuitTeardown(): void {
  // FIRST, before anything below closes or destroys a window (STC-534): the
  // state of every window as the quit commits, then each one's changes.
  startQuitWindowLog(app, BrowserWindow.getAllWindows());
  globalShortcut.unregisterAll();
  tray?.destroy();
  tray = undefined;
  // A countdown at quit answers its caller `cancelled`, so the capture or the
  // recording it was counting down to never happens — which is the only safe
  // answer when the process is going away underneath it.
  cancelCountdown();
  // STC-488: a Copy render at quit is abandoned and its partial deleted. The
  // take itself is the unsaved-takes warning's business. Called NOW so the
  // windows die at once; the promise is awaited as a stage of the chain below,
  // because the cleanup (wait out a write, rm the partial) outlives this tick.
  const copyCancelled = cancelAllCopyRenders();
  // Not just `hideToast()`: the awaits below take seconds, and a toast put up
  // during them is closed by Electron's own quit with its page's IPC still in
  // flight — the use-after-free behind STC-496's stalls (`toast:fit` then; the
  // resize itself is gone since STC-509).
  closeToastsForQuit();
  // `drainAll()`, not `all()` (STC-392 review, I4): the periodic sweep below
  // is still armed for as long as this chain's own `await`s give the event
  // loop a turn, and reading non-destructively would let it ALSO pick up
  // whatever this commits, handing the same directory to `shell.trashItem`
  // twice. Draining removes them from `pendingTrash` in this same tick, so
  // whichever of the two runs first is the only one that ever sees them.
  // Each stage is timed and the whole chain reported on stderr at the end
  // (STC-427): on CI this chain has exceeded a 30 s test-teardown bound with
  // nothing saying WHICH stage took the time, and a wait nobody can attribute
  // is a wait nobody can fix.
  const t0 = Date.now();
  const marks: string[] = [];
  const mark = (what: string) => { marks.push(`${what}=${Date.now() - t0}ms`); };
  // Each commit is BOUNDED (STC-427): on the macOS CI runner `shell.trashItem`
  // sometimes never settled, and a chain whose first link never settles is
  // an app that can never quit — seen as a 30 s test-teardown hang with no
  // `[quit] teardown` line ever printed. `STC_QUIT_FAULT=trash-hangs` makes
  // that exact path reachable on demand; its natural trigger is the OS.
  const commit = (d: string): Promise<void> =>
    process.env.STC_QUIT_FAULT === "trash-hangs" ? new Promise<void>(() => {}) : shell.trashItem(d);
  // Bounded like the trash commits: a cancel that never settles must not
  // make the app unquittable.
  const copyStage = withTimeout(copyCancelled, COPY_CANCEL_AT_QUIT_MS, "cancelling copy renders at quit")
    .catch((e) => console.error("[copy] could not finish cancelling at quit:", e))
    .then(() => { mark("copy"); });
  Promise.all([copyStage, ...pendingTrash.drainAll().map((d) =>
    withTimeout(commit(d), TRASH_COMMIT_AT_QUIT_MS, `committing a promised deletion at quit (${d})`)
      .catch((e) => console.error("[trash] could not commit at quit — the take stays in temp storage:", d, e)))])
    .then(() => { mark("trash"); return closeThumbnail(); })
    .catch(() => {})
    .then(() => { mark("thumbnail"); return closeOverlay(); })
    .catch(() => {})
    .then(() => { mark("overlay"); return sup ? sup.shutdown() : Promise.resolve(); })
    .catch(() => {})
    .finally(() => {
      mark("helper");
      console.error(`[quit] teardown ${marks.join(" ")}`);
      app.quit();
    });
}

app.on("before-quit", (e) => {
  if (quitting) return;
  e.preventDefault();

  // A take `panel:trash` has PROMISED to delete (Task 6) is not counted here,
  // and needs no extra check to arrange that: `panel:trash` dismisses the
  // panel the instant it promises the deletion (see that handler), and
  // `unsavedTakeDirs()` only ever counts takes with an OPEN panel — so a
  // pending-trash take has already left this list by the time this line
  // runs. The user already decided its fate; counting it would inflate the
  // warning ("3 takes aren't saved" when one is being deleted on purpose) and
  // "Save All" would promote it into the library, resurrecting the very take
  // the ✕ was pressed on.
  const unhandled = unsavedTakeDirs().length;
  /**
   * STC-392 D8 — telling a user-initiated ⌘Q apart from a logout, restart or
   * shutdown so the warning below can skip the second case (see
   * `quit-guard.ts`'s module doc for WHY it must skip it, not just that it
   * does).
   *
   * WHAT WAS ACTUALLY CHECKED, on this machine (`sw_vers`: macOS 27.0,
   * arm64) with the Electron version this app is built against
   * (`node_modules/electron`: 43.4.1): that build's own bundled type
   * declarations (`node_modules/electron/electron.d.ts`, the `powerMonitor`
   * `'shutdown'` event) are annotated `@platform linux,darwin` — darwin
   * support here is NEWER than the "documented for Linux and Windows" belief
   * this ticket started from, which was true of older Electron releases and
   * is not true of this one.
   *
   * That is a claim about the DOCS, not an observation of the EVENT firing.
   * Actually confirming it needs a real logout or restart, and this session
   * deliberately did not trigger one: doing so would have ended this dev
   * session (and everything else running on the machine) along with the
   * app, which is a destructive action nobody asked for just to answer a
   * question the code below already degrades safely without an answer to.
   * `systemShuttingDown` (above) starts false and is flipped only by a real
   * `powerMonitor` `'shutdown'` callback — if that callback never arrives
   * (wrong event, wrong platform build, anything), every quit reads as
   * user-initiated and this warns every time, which IS the ticket's own
   * documented fallback ("warn every time" is a smaller fault than blocking
   * a shutdown), arrived at by construction rather than by a flag nobody
   * checks. Confirming the event actually fires needs a person, on this
   * hardware, watching a real logout — see docs/STC-392-RUNBOOK.md.
   */
  const decision = quitDecision({ unhandled, systemInitiated: systemShuttingDown });
  if (decision === "quit") {
    quitting = true;
    noteAppQuitting();
    runQuitTeardown();
    return;
  }

  // decision === "warn": a person is still at the keyboard and there is
  // something to lose. Ruling 1: Cancel is both `defaultId` AND `cancelId` —
  // buttons[2] — so Escape does the same thing Return-on-nothing-pressed
  // does, rather than picking the FIRST button the way a dialog that only
  // sets `cancelId` would.
  void dialog.showMessageBox({
    type: "warning",
    buttons: ["Save All", "Quit Anyway", "Cancel"],
    defaultId: 2,
    cancelId: 2,
    message: unhandled === 1 ? "1 take isn't saved" : `${unhandled} takes aren't saved`,
    detail: "Save All writes them to your library, then quits. Quit Anyway leaves them where "
      + "they are — nothing is deleted, and they're offered back the next time you open the app.",
  }).then(async ({ response }) => {
    if (response === 2) return; // Cancel: quit stays prevented, `quitting` stays false.
    if (response === 0) {
      // Save All must not trap the user (ruling 2): a promotion that fails
      // (a full disk, say) is reported and skipped, never retried and never
      // turned into a second dialog. The take that failed stays in temp
      // storage, which is the same backstop Quit Anyway already relies on —
      // STC-393's recovery prompt finds it on the next launch either way.
      const { saveFolder } = readSettings(app.getPath("userData"));
      // A live Copy render is still READING these takes; end it (bounded like
      // the teardown's own cancel) before promotion moves them out from under it.
      await withTimeout(cancelAllCopyRenders(), COPY_CANCEL_AT_QUIT_MS, "cancelling copy renders before Save All")
        .catch((err) => console.error("[copy] could not finish cancelling before Save All:", err));
      for (const dir of unsavedTakeDirs()) {
        await promoteTake(process.env, saveFolder, dir).catch((err) => {
          console.error("[quit] could not save a take before quitting:", dir, err);
        });
      }
    }
    quitting = true;
    noteAppQuitting();
    runQuitTeardown();
  });
});

ipcMain.handle("recorder:getSettings", async (): Promise<Settings> =>
  readSettings(app.getPath("userData")));

/**
 * Where recordings and shots ACTUALLY land right now — the settings' own
 * `saveFolder` when one has been chosen, and otherwise the resolved default
 * (`STC_RECORDINGS_DIR`, or ~/Desktop/stc).
 *
 * A separate channel rather than a field on `recorder:getSettings`, because
 * it is not a setting: it is `takesRoot`'s answer, and the whole point is
 * that the renderer does not compute it. `recorder:getSettings` hands back a
 * `saveFolder` of null for "not chosen yet", and the preferences row used to
 * render that null as the words "beside the shot" — which described
 * `still.destination`'s old per-shot fallback and has been wrong since
 * STC-412 unified the two: an unset `saveFolder` is not "no location", it is
 * a real folder the app is already writing to. Answering with `takesRoot`'s
 * own output is what keeps the string on screen and the directory on disk
 * from being two independent derivations of one default.
 */
ipcMain.handle("recorder:resolvedSaveFolder", async (): Promise<string> =>
  takesRoot(process.env, readSettings(app.getPath("userData")).saveFolder));

/**
 * Reclaim space (STC-435): find, show, and only then trash — the one path
 * that ever removes a `raw/` bundle now that the 12-hour sweep is gone.
 * `findOrphanedBundles` decides and `reclaim.ts` words it; this handler only
 * asks and moves.
 *
 * The find runs TWICE, on purpose. The dialog can sit open for as long as the
 * user likes, and a file put back in the folder meanwhile makes its bundle
 * live again — so what is trashed is what the user agreed to AND what is
 * still orphaned now, never the stale list alone.
 *
 * `reclaiming` refuses a second press while the first is still finding or
 * asking: the sheet is modal once it is up, but the find before it is not.
 */
let reclaiming = false;
ipcMain.handle("recorder:reclaimSpace", (e) => reclaimSpace(BrowserWindow.fromWebContents(e.sender) ?? undefined));

/**
 * STC-531: a stopped take's one action, from its panel. The page names an id
 * (`stop-copy.ts`'s `panelAction`) and this decides what it does, the rule
 * `toast:action` follows. Reclaim space (a full disk) is the SAME sweep the
 * profile sheet's button runs.
 */
ipcMain.handle("panel:stopAction", async (_e, id: unknown): Promise<boolean> => {
  if (!isStopActionId(id)) return false;
  await reclaimSpace();
  return true;
});

/** `parent` is the window the sheet attaches to: the one that asked, else the library. */
async function reclaimSpace(parent: BrowserWindow | undefined = win): Promise<{ moved: number; failed: number }> {
  if (reclaiming) return { moved: 0, failed: 0 };
  reclaiming = true;
  try {
    const { saveFolder } = readSettings(app.getPath("userData"));
    const prompt = reclaimPrompt(await findOrphanedBundles(process.env, saveFolder));
    if (prompt.kind === "toast") {
      showNotice(prompt.message);
      return { moved: 0, failed: 0 };
    }
    const { kind: _kind, dirs, ...box } = prompt;
    const { response } = parent && !parent.isDestroyed()
      ? await dialog.showMessageBox(parent, { type: "warning", ...box })
      : await dialog.showMessageBox({ type: "warning", ...box });
    if (response !== 0) return { moved: 0, failed: 0 };

    const agreed = new Set(dirs);
    const still = (await findOrphanedBundles(process.env, saveFolder)).orphans
      .filter((b) => agreed.has(b.dir));
    const moved: OrphanedBundle[] = [];
    let failed = 0;
    for (const b of still) {
      try {
        await shell.trashItem(b.dir);
        moved.push(b);
      } catch (e) {
        console.error("[reclaim] could not trash a bundle:", b.dir, e);
        failed++;
      }
    }
    showNotice(reclaimResult(moved, failed));
    return { moved: moved.length, failed };
  } finally {
    reclaiming = false;
  }
}

/**
 * The renderer's own preferences, minus the ones it may not name.
 *
 * `saveFolder` is main's alone (STC-412, replacing `still.destination`): it
 * decides WHERE THIS PROCESS WRITES, and a renderer that could set it through
 * this generic patch — handed the settings to populate its controls and
 * sending them back — would be choosing it through a different door than the
 * one the design intends. The dedicated channel stays: `still:chooseDestination`
 * sets it from a native folder picker, which is a person choosing, not the
 * renderer.
 *
 * `capturePrimed` (STC-522) is main's alone too, for a duller reason: a
 * renderer echoing back the settings it was handed would write a stale
 * `false` and the throwaway stream would run again at the next launch.
 * `libraryWindow` (STC-560) the same way: an echo would put back the place the
 * window had when the sheet loaded, over the one its `close` just wrote.
 * `lastBackgroundLook` (STC-628) the same: it is written when a shot is made.
 */
ipcMain.handle("recorder:setSettings", async (e, patch: Partial<Settings>): Promise<Settings> => {
  const clean: Partial<Settings> = stripMainOnly(patch);
  if (clean.share) {
    // Same rule, same reason (STC-242): `share.destination` is a folder in the
    // user's own site repo, and a renderer that could name it could make this
    // process copy a file anywhere it liked. `share:chooseDestination` sets it
    // from a native picker — a person choosing — and the embed template,
    // which decides only what text is offered for pasting, stays settable
    // from the preferences UI like any other field. (The slug moved off this
    // object entirely in STC-444 slice 3 — it is per-take now, on the
    // project — so there is nothing else here to guard.)
    const { destination: _mainsAlone, ...rest } = clean.share;
    clean.share = rest as Partial<Settings>["share"];
  }
  const saved = writeSettings(app.getPath("userData"), clean);
  // Applies right away, no relaunch (STC-502).
  if (clean.iconPlacement !== undefined) reconcileIcons();
  // STC-581: the library and Settings are two windows now. The one that did
  // not write re-reads (the library's diagnostics table, Settings' PiP default
  // after the editor's "Use as default"). The writer already shows its own.
  settingsWrittenBy(e.sender);
  return saved;
});

ipcMain.handle("recorder:devices", async () => {
  if (!sup) throw new Error("supervisor not running");
  return sup.devices();
});

ipcMain.handle("recorder:status", async () => ({
  state: sup?.state ?? "starting",
  pid: sup?.pid,
}));

/**
 * STC-433: what to do about a display or mic `runRecordFlow` finds is no
 * longer connected once the overlay has closed and its pick is about to be
 * used. Under STC-388 scope is chosen FRESH from a live list every time, so
 * this is a narrower race than the old sticky-`displayId` design it
 * replaces (the gap between the overlay closing and `startRecording`,
 * mostly spent in the countdown) — but real hardware can still be unplugged
 * in that gap, and a take silently recording with no audio (the old mic
 * behaviour) or crashing on a `display-not-found` from the helper is still
 * wrong either way.
 *
 * A native dialog rather than a toast (`alertUser`, renderer.ts) because
 * this is a decision, not a notice — the same reason `recoverUnsavedTakes`
 * above uses `dialog.showMessageBox` rather than a passive message for
 * "these takes never made it to your library."
 *
 * There is no "choose a different one" branch here, unlike the picker this
 * replaced: scope is no longer a sticky setting a profile-sheet control
 * points at, so there is nothing to focus — the equivalent action is
 * pressing Record again, which opens the overlay fresh against the current
 * device list. `canFallBack` is false for a CROPPED region: its `region` is
 * pixel coordinates on the vanished display, so there is no automatic
 * display to fall back to that would still make sense of it — that case is
 * a plain refusal. A missing MIC always has a fallback ("Turn Mic Off," the
 * settled STC-233 decision against ever silently picking another mic).
 */
type DeviceFallback = "automatic" | "off" | "cancel";

async function resolveDeviceNotFound(kind: "display" | "mic", canFallBack: boolean): Promise<DeviceFallback> {
  if (!win || win.isDestroyed()) return "cancel";
  const noun = kind === "display" ? "display" : "microphone";
  if (!canFallBack) {
    await dialog.showMessageBox(win, {
      type: "warning",
      buttons: ["OK"],
      message: `The selected ${noun} is no longer connected`,
      detail: "Press Record again to choose from what's available now.",
    });
    return "cancel";
  }
  const primaryLabel = kind === "display" ? "Use Automatic" : "Turn Mic Off";
  const { response } = await dialog.showMessageBox(win, {
    type: "warning",
    buttons: [primaryLabel, "Cancel"],
    defaultId: 0,
    cancelId: 1,
    message: `The selected ${noun} is no longer connected`,
    detail: kind === "display"
      ? "Record using whichever display is available instead."
      : "Record with no microphone instead. Capture never picks a microphone automatically.",
  });
  if (response === 0) return kind === "display" ? "automatic" : "off";
  return "cancel";
}

type RecordSource = "window" | "menu-bar" | "hotkey";
type RecordResult =
  | { ok: true; dir: string; info: unknown }
  | { ok: false; cancelled: true }
  | { ok: false; code: string; detail?: string };

/**
 * Scope, then options, then a countdown, then a take (STC-388).
 *
 * A FUNCTION, not just an IPC handler, for exactly the reason `captureStill`
 * already is one: the hotkey and the menu-bar item have no renderer to route
 * through, and the window's button must not be a second implementation that can
 * drift. One flow, three doors.
 *
 * Scope is chosen FRESH every time and is never persisted — the settled shape
 * of this ticket, which rejected sticky scope outright. It also keeps the
 * invariant `recorder:start` used to carry: what the helper is pointed at is
 * decided in the main process, never handed up from the renderer. The overlay
 * is main's, so the outcome is already here.
 */
async function runRecordFlow(source: RecordSource): Promise<RecordResult> {
  if (!sup) return { ok: false, code: "no-supervisor" };
  // A shot in flight owns the overlay, the countdown panel and the helper's
  // attention. Refused with something to read rather than left to race.
  //
  // FINDING 6 (STC-388 review, HIGH). `recordFlowActive` is now part of THIS
  // guard, and is set below in the SAME synchronous block as this check —
  // never after an `await`. It used to be set only after two awaited helper
  // round trips (`listWindows`/`devicesForBar`), which is exactly the window a
  // second ⌃⌥⇧⌘4 press is plausible in: nothing has appeared on screen yet.
  // That press would pass this guard a second time — `overlayIsOpen()` and
  // `countdownIsOpen()` are both still false, since neither has opened — and
  // with the countdown set to Off (a shipped option) both flows could reach
  // `sup.startRecording()` with different temp dirs, the second answered
  // `bad-state` for a take that DID start. Checking the flag here closes
  // that: a second call inside the gap now sees it already true.
  //
  // `recordFlowActive` answers its OWN code (STC-465 review): what is on
  // screen then is this same Record's overlay or countdown, not a shot, and
  // `capture-in-flight`'s sentence ("A shot is already in progress") would be
  // wrong about it. `refusals.ts` says nothing for it at all — the flow in
  // front of the user is the answer to a second press.
  if (recordFlowActive) return { ok: false, code: "record-in-flight" };
  if (capturing || overlayIsOpen() || countdownIsOpen()) {
    return { ok: false, code: "capture-in-flight" };
  }
  if (sup.state === "recording") return { ok: false, code: "already-recording" };

  // Set HERE — synchronously, before any `await` — not after the helper round
  // trips below. The flag covers the overlay AND the countdown, because
  // ⌃⌥⇧⌘4 must be able to cancel either, and it is cleared in a `finally` so a
  // throw anywhere inside (or a second flow's own `finally` running while
  // this one is still live) cannot leave the hotkey believing a flow is still
  // up, and cannot clear a DIFFERENT flow's flag out from under it — the flag
  // is now set for the whole synchronous stretch a second call could arrive
  // in, so there is no gap left for a second flow to exist at all.
  recordFlowActive = true;
  try {
    if (await permissionsBlock("record")) return { ok: false, code: "permissions-needed" };
    let windows: WindowInfo[] = [];
    try {
      windows = windowsFromReply(await sup.listWindows());
    } catch {
      // Without a Screen Recording grant the helper cannot enumerate anything.
      // Area mode needs no window list, so the overlay still opens; window mode
      // will offer nothing to click, same as a shot.
    }

    const stored = readSettings(app.getPath("userData"));
    const { mics, cameras } = await devicesForBar();

    try {
      return await recordFlowBody(source, stored, mics, cameras, windows);
    } finally {
      settingsPreview.resume();   // STC-638: the bar is gone; Settings' view may come back
    }
  } catch (e: any) {
    // Adjacent to STC-468: this used to have no catch-all at all, unlike
    // `captureStill` above — a rejection anywhere in the flow (the overlay,
    // `devicesForBar`, `recordFlowBody`) would reach one of THREE fire-and-forget
    // call sites (the tray, the hotkey, the menu bar) with nothing to catch
    // it, which is precisely an unhandled rejection in the main process.
    // Same shape as `captureStill`'s own catch: report it as a RecordResult
    // rather than let it escape.
    return { ok: false, code: e?.code ?? "record-flow-failed",
             detail: e?.detail ?? String(e?.message ?? e) };
  } finally {
    recordFlowActive = false;
  }
}

/**
 * The bar's toggles ARE the sticky settings (fix round 2's ONE write call
 * site) — called from exactly two places in `recordFlowBody` below: the
 * Settings branch and the eventual Record path. Never from a plain
 * cancel/Escape, where `options` is equally present but nothing must be
 * written — `record-flow.e2e.test.ts`'s own documented contract is "Escape
 * at each step writes nothing."
 *
 * Sends `settings:changed` after the write (STC-456 fix round, Finding 2), so
 * an open Settings window shows the bar's camera, mic or system-audio choice
 * rather than whatever was true before the overlay opened. (The library's own
 * device labels it was first written for left with STC-584.) The same channel
 * `main.ts` already sends on a mic-not-found correction below, not a second
 * channel.
 */
function writeBarOptions(options: OptionsState): void {
  writeSettings(app.getPath("userData"), {
    camera: options.camera, micDeviceUid: options.micDeviceUid,
    systemAudio: options.systemAudio, cameraDeviceUid: options.cameraDeviceUid,
    recordKeys: options.keys,
    showClicks: options.showClicks,
  });
  broadcastSettingsChanged();
}

/** The flow proper. Split out so `recordFlowActive` has exactly one `finally`
 * covering every step it needs to cover. */
/** The display the picked window is on, in the id the helper uses (Electron's is the CGDirectDisplayID on macOS). */
function windowDisplayId(windows: readonly WindowInfo[], windowId: number): number | undefined {
  const bounds = windows.find((w) => w.id === windowId)?.bounds;
  return bounds && displayOfWindow(bounds, screen.getAllDisplays());
}

async function recordFlowBody(
  source: RecordSource, stored: Settings, mics: MicInfo[], cameras: DeviceLike[], windows: WindowInfo[],
): Promise<RecordResult> {
  // STC-550: the library as Record found it, before the overlay can unhide it.
  const libraryAtFlowStart = libraryNow();
  keepHiddenLibraryHidden(libraryAtFlowStart);
  // STC-638: the bar's own preview takes the helper; Settings' comes back after.
  settingsPreview.suspend();
  const { outcome, options, afterClose } = await openOverlay({
    windows, mode: "region", purpose: "record",
    initialOptions: {
      micDeviceUid: stored.micDeviceUid, camera: stored.camera, mics,
      systemAudio: stored.systemAudio, keys: stored.recordKeys, cameraDeviceUid: stored.cameraDeviceUid, cameras,
      showClicks: stored.showClicks,
    },
    // STC-638: the camera menu's live view, from the helper (`CameraPreview.swift`). The
    // sticky framing-guides setting draws the thirds on it, and the PiP default's mirror
    // flips it the way the PiP will be.
    cameraPreview: sup ? {
      port: {
        start: async (uid) => { await sup!.startCameraPreview(uid); },
        stop: async () => { await sup!.stopCameraPreview(); },
      },
      guides: stored.framingGuides, mirror: stored.pipStyle.mirror,
    } : undefined,
    dist: here, renderer: join(here, "..", "renderer"),
  });
  // The bar's own Settings control (STC-456): closes the overlay with no
  // take, then hands off to the main window's existing sheet — the same
  // door the profile button already opens, never a second implementation.
  // The bar's toggles are written back HERE too (fix round 1, controller
  // ruling) — Settings closes the overlay through the same
  // `{ kind: "cancelled" }` outcome a plain Escape does, and `options` is
  // still the bar's live state at the moment it was pressed, so returning
  // with no write would silently drop a choice made just before Settings.
  //
  // Fix round 2: this write must NOT run on a plain Escape (`outcome.kind
  // === "cancelled"` with no `afterClose`) — `options` is present there too,
  // and the suite's own documented contract is "Escape at each step writes
  // nothing." So the write lives in exactly the two places that keep a
  // choice on purpose — Settings, right here, and the eventual Record path
  // below — through the one `writeBarOptions` call site, never a third copy
  // of the same argument object.
  if (afterClose === "settings") {
    if (options) writeBarOptions(options);
    openSettings();
    return { ok: false, cancelled: true };
  }
  if (outcome.kind === "cancelled" || !options) return { ok: false, cancelled: true };

  // The bar's toggles ARE the sticky settings, so they are written back —
  // only SCOPE is per-take. Written before the countdown, so a cancelled
  // countdown still keeps a mic (and now a camera device / system-audio
  // choice) the user just made.
  writeBarOptions(options);

  // STC-520: the mic/camera just chosen must be allowed before anything counts down.
  if (await deviceGrantsBlock()) return { ok: false, code: "permissions-needed" };

  // THE start-param builder — the only place a Record's `start` request is
  // assembled (spec §3). A new setting that reaches the helper (STC-420's
  // show-clicks, say) is added HERE, in this one expression, never in a
  // second builder beside it: two builders is two halves of one answer
  // decided in two places.
  const startParams: Record<string, unknown> = { camera: options.camera };
  if (options.micDeviceUid != null) startParams.micDeviceUid = options.micDeviceUid;
  // STC-456: from the BAR now — its own camera menu (`device-picker.ts`)
  // picks a device directly, the same options object `micDeviceUid` above
  // already reads from. An absent field still means "the helper's own
  // pickCamera ranking", not "no camera" (that is `camera`'s job), so it is
  // sent even when the camera is off; the helper only consults it once it
  // has decided to open a camera at all.
  if (options.cameraDeviceUid != null) startParams.cameraDeviceUid = options.cameraDeviceUid;
  // STC-456 (absorbs STC-459): from the BAR's own toggle now, not a stored-
  // only preference. Only when on; absent is "off" to the helper's
  // parseStartRequest — the existing pin this ticket keeps.
  if (options.systemAudio) startParams.systemAudio = true;
  // STC-419: from the BAR's Keys toggle. Only when on; absent is "off" to parseStartRequest.
  if (options.keys) startParams.keys = true;
  let countdownDisplay: number | undefined;
  if (outcome.kind === "window") {
    startParams.windowId = outcome.windowId;
  } else {
    startParams.displayId = outcome.displayId;
    countdownDisplay = outcome.displayId;
    // `region` ONLY when this is not a full-display take: a crop covering the
    // whole screen takes the helper's crop path instead of its full-display
    // one. One expression, so the two paths cannot be chosen by two rules.
    if (!options.fullDisplay) {
      startParams.region = { ...outcome.crop };
      // STC-570: a recorded region is the "previous area" too.
      void rememberRegion(outcome.displayId, outcome.crop);
    }
  }

  // STC-433: check the overlay's own pick against the helper's current
  // enumeration before the countdown, not after a doomed `start` — same
  // "don't count down to a refusal" reasoning STC-391 already applies below.
  // Only asked for when there is something to go stale in the first
  // place — a window pick isn't checked (STC-247/STC-370 already refuse an
  // unknown `windowId` at `start`, and the overlay's own window list was
  // just enumerated), and this is an extra IPC round trip on Record's
  // critical path that the common case shouldn't pay for.
  const checkingDisplay = outcome.kind !== "window";
  const checkingMic = options.micDeviceUid != null;
  const known = (checkingDisplay || checkingMic) ? await sup!.devices().catch(() => null) : null;
  if (known) {
    const knownDisplays = Array.isArray((known as any).displays) ? (known as any).displays as { id: number }[] : [];
    const knownMics = Array.isArray((known as any).mics) ? (known as any).mics as { uid: string }[] : [];
    // A stalled CoreAudio enumeration means "unknown," never "gone" — forcing
    // the mic off on a stall would be worse than today's behaviour, not
    // better. The existing mic-not-found live warning stays the backstop for
    // a mic that really is missing while enumeration itself can't say so.
    const micEnumerationStalled = Boolean((known as any).stalled);

    if (checkingDisplay && !knownDisplays.some((d) => d.id === outcome.displayId)) {
      const choice = await resolveDeviceNotFound("display", options.fullDisplay === true);
      if (choice === "automatic") {
        delete startParams.displayId;
        delete startParams.region;
        countdownDisplay = undefined;
      } else {
        return { ok: false, cancelled: true };
      }
    }

    if (checkingMic && !micEnumerationStalled && !knownMics.some((m) => m.uid === options.micDeviceUid)) {
      const choice = await resolveDeviceNotFound("mic", true);
      if (choice === "off") {
        delete startParams.micDeviceUid;
        // The sticky mic preference was just written above with this now-
        // vanished uid — correct it so the popover doesn't keep offering a
        // device that isn't there.
        writeSettings(app.getPath("userData"), { micDeviceUid: null });
        broadcastSettingsChanged();
      } else {
        return { ok: false, cancelled: true };
      }
    }
  }

  // STC-550: the take's pill, made now (invisible, click-through) so it is on
  // screen with a window id by the time `start` is sent, and the helper can
  // leave it out of every frame. Begun before the countdown so the load
  // overlaps it rather than adding to Record's wait. A pill still up from the
  // last take is put away first, which brings ITS library back before this
  // take decides about the library below.
  const pillExclusions = preparePill({
    workArea: pillWorkArea(startParams, windows),
    dist: here, rendererDir: join(here, "..", "renderer"),
    onOver: showLibraryAfterTake,
  });

  // STC-626: a window take under the Desktop wallpaper look. Begun here so the
  // read overlaps the countdown, and finished before `start` (record-wallpaper.ts).
  const pendingWallpaper = outcome.kind === "window" && wantsWallpaper(stored.windowShotLook)
    ? startWallpaperRead((d, id, f) => sup!.wallpaper(d, id, f), windowDisplayId(windows, outcome.windowId))
    : undefined;

  // Record ALWAYS counts down (STC-391) — it is what makes Record feel weightier
  // than a shot. After the overlay has gone, never during it.
  const ms = clampCountdownMs(stored.countdownMs);
  if (needsCountdown(ms)) {
    // The camera opens while the countdown runs (a cold open is 1 to 2 s; the
    // countdown is 3), so it is delivering frames at the take's t0 instead of
    // starting ~1.5 s behind the screen. Fire and forget: a failure only means
    // the take opens the camera itself, as it always did. No countdown, no
    // warm-up (nothing to hide the open behind, and the LED lights for nothing).
    // STC_CAMERA_WARM=off turns the warm-up off, for measuring the old behaviour.
    if (options.camera === true && process.env.STC_CAMERA_WARM !== "off") {
      sup!.warmCamera(options.cameraDeviceUid ?? undefined, ms + 15_000)
        .catch((e) => console.error("[camera] warm-up failed:", e?.code ?? e?.message ?? e));
    }
    const counted = await runCountdown({
      ms, purpose: "record", displayId: countdownDisplay,
      dist: here, rendererDir: join(here, "..", "renderer"),
    });
    if (!countdownFired(counted.outcome)) {
      if (options.camera === true) void sup?.releaseCamera().catch(() => {});
      pendingWallpaper?.discard();
      discardPill(); return { ok: false, cancelled: true };
    }
  }
  // Any floating panel still on screen would be IN the take, so they are HIDDEN
  // for its length (STC-392 focus rule 2), and `take-ended` (or any exit below
  // that produces no take) shows them again. Nothing is closed and nothing
  // is lost: each panel's take stays in temp storage with its panel intact.
  // After the countdown, so a cancelled one costs a pending panel nothing.
  // The library goes the same way (STC-550), and comes back with the pill.
  // Panels first (STC-556): `hideLibraryForTake` may `app.show()` an app hidden
  // with ⌘H, which would bring a visible-when-hidden panel back for a moment.
  await hideThumbnailForCapture();
  const libraryHidden = hideLibraryForTake(libraryAtFlowStart);
  if (libraryHidden) await new Promise((r) => setTimeout(r, HIDE_SETTLE_MS));
  const exclude = await pillExclusions;
  if (exclude.length > 0) startParams.excludeWindowIds = exclude;

  // Temp storage, not the library (STC-393): the take is not real until the
  // panel's Save or Edit promotes it (STC-487), so a denied grant or a crash
  // mid-recording leaves nothing in the library at all rather than a broken
  // entry someone has to notice and clean up. The helper creates the leaf
  // directory itself and removes it again if the start fails; the root above
  // it is ensured once at launch (`app.whenReady`).
  //
  // Inside the `try` so that anything throwing here still gives the hidden
  // panels back — an exit after the hide that makes no recording must show them.
  try {
    const root = tempTakesRoot(process.env);
    const existing = existsSync(root) ? readdirSync(root) : [];
    const dir = newTempTakeDir(process.env, new Date(), existing);
    await pendingWallpaper?.settled;
    const r = await sup!.startRecording(dir, startParams);
    // `start` has answered: the pill may show now, off the confirmed state.
    pillStarted(sup!, { micMuted: startParams.micDeviceUid == null });
    // Only after a successful start: a refused one leaves no take to describe.
    // STC-626: a window take is born wearing the Settings look. A failed read
    // is said on the panel after the take, never during it, where it would be filmed.
    const look = outcome.kind === "window"
      ? recordingLook(stored.windowShotLook, stored.lastBackgroundLook, await pendingWallpaper?.moveInto(dir))
      : {};
    if (look.notice) takeLookNotices.set(dir, look.notice);
    await writeRecordTimeProject(dir, {
      showClicks: options.showClicks,
      pipStyle: defaultStyleForTake(stored.pipStyle, options.camera === true),
      framing: look.framing ?? null,
    });
    console.log(`[record] started from ${source}`);
    return { ok: true, dir, info: r };
  } catch (e: any) {
    pendingWallpaper?.discard();
    // Nothing is recording, so nothing should be off screen for it. Its
    // `onOver` brings the library back (STC-550).
    if (sup?.state !== "recording") discardPill();
    showThumbnailsAfterCapture();
    // A missing Screen Recording grant is the common case and is actionable —
    // surface the helper's own code rather than a generic failure.
    return { ok: false, code: e?.code ?? "start-failed",
             detail: e?.detail ?? String(e?.message ?? e) };
  }
}

/**
 * Record, asked for over the library window's bridge. Carries NO parameters —
 * see `runRecordFlow`: what the helper is pointed at is main's to decide, and
 * the renderer supplying any of it would be a second source of truth for what
 * turns on a camera.
 *
 * No button calls this since STC-584 took Record out of the library; the menu
 * bar and the hotkey are the doors. It stays because it is the door the e2e
 * suite drives (`app/test/_library-window.ts`), so its refusal is said HERE,
 * as `recordAndAnnounce` says the other two's, with no window to say it.
 */
ipcMain.handle("recorder:start", async () => {
  const r = await runRecordFlow("window");
  if (!r.ok && !("cancelled" in r)) console.error(`[record] ${r.code}`, r.detail ?? "");
  showNotice(recordRefusalText(r));
  return r;
});

/**
 * The helper's raw `windows` reply, turned into what the overlay wants.
 * `visible` (STC-625) falls back to the whole frame when the helper did not
 * send it: `app:start` never rebuilds the helper, so an older binary is a
 * normal state, and the whole frame is exactly how the picker hit-tested
 * before STC-380 — the frontmost frame under the pointer still wins.
 */
function windowsFromReply(r: HelperLine): WindowInfo[] {
  return ((r.windows as any[]) ?? []).map((w) => {
    const bounds = { x: w.x, y: w.y, width: w.width, height: w.height };
    const visible = Array.isArray(w.visible)
      ? (w.visible as any[]).map((v) => ({ x: v.x, y: v.y, width: v.width, height: v.height }))
      : [bounds];
    return { id: w.id, app: w.app, title: w.title, bounds, visible };
  });
}

/**
 * The mics AND cameras the bar can offer, from ONE `sup.devices()` call
 * (STC-456) — the same call the window's mic and camera pickers already make
 * through `recorder:devices`, and the same `mics`/`cameras` shapes they
 * already read. A second enumeration, or two separate ones here, would be
 * two answers to one question — and STC-233 already records a CoreAudio
 * enumeration stalling, which is reason enough not to ask twice.
 *
 * Failure is not fatal and is not reported: an empty list degrades the
 * control down to its device-less rows — the mic trigger stays enabled
 * either way (STC-456 review, Finding 1: its menu's Include System Audio and
 * Mute External need no mic), and the camera menu falls back to No
 * Camera/Automatic only — which is exactly what "nothing available" should
 * look like, and a modal about it would sit between the user and a recording
 * they asked for. `devices()` can also answer `{ stalled: true }` — the
 * window's pickers already tolerate that, and so does this: both lists are
 * simply absent and their menus read that way.
 */
async function devicesForBar(): Promise<{ mics: MicInfo[]; cameras: DeviceLike[] }> {
  try {
    const r = await sup!.devices();
    const mics = (r as { mics?: unknown }).mics;
    const cameras = (r as { cameras?: unknown }).cameras;
    return {
      mics: Array.isArray(mics) ? mics as MicInfo[] : [],
      cameras: Array.isArray(cameras) ? cameras as DeviceLike[] : [],
    };
  } catch {
    return { mics: [], cameras: [] };
  }
}

/**
 * Settings (STC-581): its own window, from the library's gear, the menu bar's
 * Settings… and the record bar's Settings control alike. It never opens the
 * library, which is what the old sheet had to do to have somewhere to slide
 * over (STC-551).
 */
function openSettings(): void {
  openSettingsWindow({
    dist: here, rendererDir: join(here, "..", "renderer"), onClosed: reconcileIconsSoon,
    onWillClose: () => settingsPreview.close(),
  });
  reconcileIcons();
  // An accessory app raises its window behind whatever is frontmost otherwise.
  app.focus({ steal: true });
}
ipcMain.handle("settings:open", () => { openSettings(); });

/**
 * A preference changed outside the window showing it: tell the library and
 * the Settings window, which both re-read rather than edit from a stale copy.
 */
/**
 * A window wrote a preference: tell the other one (STC-581). The writer
 * already shows its own value. The library re-lists when the save folder
 * moved, and its empty-state hint names the shortcuts.
 */
function settingsWrittenBy(sender: Electron.WebContents): void {
  if (isSettingsWindow(sender)) send("settings:changed", undefined);
  else notifySettingsWindow("settings:changed");
}

function broadcastSettingsChanged(): void {
  send("settings:changed", undefined);
  notifySettingsWindow("settings:changed");
}

/**
 * Select, then capture one frame (STC-290 handing off to STC-289), or capture a
 * whole display with no selection at all (STC-292).
 *
 * A FUNCTION, not just an IPC handler: the hotkey and the menu-bar item are the
 * primary entry points now, and neither has a renderer to route through. The
 * button in the window calls exactly this, so there is one capture path with
 * three doors rather than three implementations that can drift.
 *
 * The window list is read from the helper for THIS selection rather than
 * cached: it is stale the moment anything is closed or moved, and the overlay
 * is the one place where showing a window that has gone would hand the capture
 * an id it cannot honour.
 *
 * Nothing touches the disk until there is something to write. A cancelled
 * selection returns without ever asking for a directory, which is what makes
 * "Escape leaves no shot.json on disk" a property of the code rather than a
 * hope — the helper only ever sees a request that a real selection produced.
 */
export interface StillResult {
  ok: boolean;
  cancelled?: boolean;
  dir?: string;
  kind?: string;
  file?: string;
  shot?: unknown;
  warning?: string;
  code?: string;
  detail?: string;
  /** Which door this came through, so the UI can tell a capture it asked for
   * from one that arrived while the user was somewhere else entirely. */
  source?: CaptureSource;
}

type CaptureSource = "window" | "hotkey" | "menu-bar";

/**
 * `undefined` is the base binding: whatever the panel preference says. A
 * variant (STC-415) decides for this one capture and never touches the
 * preference.
 */
async function captureStill(action: ShotAction, source: CaptureSource, afterShot?: Outcome): Promise<StillResult> {
  // Never throws, whatever the door. A hotkey has no caller to reject to: an
  // exception here would be an unhandled rejection in the main process and a
  // capture that silently did nothing.
  if (!sup) return { ok: false, code: "helper-not-running", source };
  // A second press while one is in flight is a no-op, not a second overlay and
  // not a second directory. `countdownIsOpen` is the STC-391 addition: a
  // self-timer spends most of its life with no overlay up at all, so the
  // `overlayIsOpen` half stopped covering the whole of "a capture is running"
  // the moment a countdown could sit between the two.
  if (capturing || overlayIsOpen() || countdownIsOpen()) {
    return { ok: false, code: "overlay-open", source };
  }

  capturing = true;
  tray?.update({ shortcuts, busy: true, recording: sup?.state === "recording" });
  try {
    if (await permissionsBlock("still")) return { ok: false, code: "permissions-needed", source };
    // Whatever panel is on screen from a PREVIOUS capture must be out of this
    // one's pixels (STC-296's acceptance list: "including a full-display
    // capture on the same display") and out from underneath the overlay, if
    // one is about to open. Cheap when nothing is showing — see `beforeCapture`.
    const thumbExcluded = await hideThumbnailForCapture();
    const outcome = action === "display"
      ? await wholeDisplay(thumbExcluded)
      // The self-timer picks its scope through the SAME overlay, opened in
      // region mode — the overlay's own toggle still reaches window mode, so
      // "scope is chosen during the flow" costs it no second picker.
      : action === "previous-area"
        ? await retakePreviousArea(thumbExcluded)
        : await selectRegionOrWindow(action === "self-timer" ? "region" : action, thumbExcluded);
    if (outcome === undefined) return { ok: false, cancelled: true, source };

    // STC-391. Scope first, countdown second — the ticket makes them separate
    // steps, and a countdown that ran before the selection would be three
    // seconds spent in front of a picture nobody had framed yet. The panels
    // hidden above stay hidden throughout, which is the second half of the
    // ticket's "neither is any waiting floating panel".
    if (action === "self-timer") {
      const ms = clampCountdownMs(readSettings(app.getPath("userData")).countdownMs);
      if (needsCountdown(ms)) {
        const counted = await runCountdown({
          ms, purpose: "capture", displayId: displayIdOf(outcome.params),
          dist: here, rendererDir: join(here, "..", "renderer"),
        });
        // Escape is the ticket's requirement 1: nothing is captured, and this
        // is reported as a cancellation rather than a failure so no door shows
        // an error for something the user chose.
        if (!countdownFired(counted.outcome)) return { ok: false, cancelled: true, source };
        excludeAlso(outcome.params, counted.excludeWindowIds);
      }
    }

    // Temp storage, not the library (STC-393) — see `recorder:start`'s
    // identical reasoning. The panel (below) is what decides whether this
    // capture ever becomes a library entry.
    const root = tempTakesRoot(process.env);
    const existing = existsSync(root) ? readdirSync(root) : [];
    const dir = newTempTakeDir(process.env, new Date(), existing);
    // STC-628: a window shot's look is read at capture time, like every other
    // preference here. Only the Wallpaper look asks the helper to read the
    // desktop beside the window; a region or display shot never does.
    const { windowShotLook, lastBackgroundLook } = readSettings(app.getPath("userData"));
    const askWallpaper = outcome.kind === "window" && wantsWallpaper(windowShotLook);
    const r = await sup.captureStill({ dir, ...outcome.params, ...(askWallpaper ? { wallpaper: true } : {}) });
    const { shot, notice } = await applyWindowShotLook(dir, r, windowShotLook, lastBackgroundLook);
    // The sound is the ONLY feedback a full-display hotkey capture gives — no
    // overlay was ever on screen — so it is played on every successful shot,
    // for the same reason macOS plays one. Not awaited: the shot is already on
    // disk, and a wedged speaker must not delay the answer.
    //
    // The preference is read HERE rather than cached at launch, for the same
    // reason the system's own sound setting is: someone who has just unticked
    // it means the next capture, not the next launch.
    void playShutter({ enabled: readSettings(app.getPath("userData")).shutterSound })
      .catch(() => {});
    // The panel (STC-296), presented from HERE rather than from any window's
    // renderer: a capture from the hotkey or the menu bar has no window at
    // all, and the panel is the only place a decorated still can be gotten out
    // of the app in v1. `skip` bypasses it entirely: the ticket's own words are
    // "go straight to clipboard", so a silent capture always copies — fixed by
    // `thumbnail-window.ts` the moment `silent` is set, never a preference
    // (STC-392 removed the general settle-action one this used to fall back to).
    // Never lets a panel failure cost the CAPTURE — the shot is already on
    // disk in `dir` by this point, the same "nothing lost by doing nothing"
    // rule the old still panel followed for exactly this reason.
    try {
      const settingsNow = readSettings(app.getPath("userData"));
      const { thumbnail } = settingsNow;
      // A notice (STC-628's wallpaper fallback) must be seen, so it shows the
      // panel even for a clipboard capture, which then still copies.
      const { silent, copy } = presentFlags(
        afterShot === "clipboard" || (afterShot === undefined && thumbnail.skip) ? "clipboard" : "panel", notice);
      presentThumbnail({
        dir, shot, corner: thumbnail.corner,
        take: { kind: "shot", origin: "fresh" },
        dist: here, rendererDir: join(here, "..", "renderer"),
        ...(silent ? { silent: true } : {}),
        ...(copy ? { copy: true } : {}),
        ...(notice ? { notice } : {}),
      });
    } catch (e) {
      console.error("[thumbnail] could not present:", e);
    }
    // The helper's reply is a JSON line, so its fields arrive as `unknown`;
    // named here rather than spread, so a renamed field is a type error and not
    // a silently absent one.
    return { ok: true, dir, kind: outcome.kind, shot,
             file: r.file as string | undefined,
             warning: r.alphaWarning as string | undefined, source };
  } catch (e: any) {
    return { ok: false, code: e?.code ?? "still-failed",
             detail: e?.detail ?? String(e?.message ?? e), source };
  } finally {
    capturing = false;
    // Every exit, the cancelled one included: `hideThumbnailForCapture` hides
    // panels that are NOT about to be replaced, so anything that returns
    // without presenting a new one has to put the stack back.
    showThumbnailsAfterCapture();
    tray?.update({ shortcuts, busy: false, recording: sup?.state === "recording" });
  }
}

/**
 * Put the user's window shot look on a fresh capture (STC-628). Only a window
 * shot whose frame has alpha gets one — the helper wrote those as
 * `window-only`; a region, a display or an opaque window is left as written.
 *
 * Returns the document to present (the rewritten one, or the helper's own when
 * nothing changed) and the fallback line, if any. Never throws: the shot is
 * already on disk, and a look that cannot be written keeps the `window-only`
 * shot, logged, rather than costing the capture.
 */
async function applyWindowShotLook(
  dir: string, r: Record<string, unknown>, look: WindowShotLook, lastBackground: LookWrite | null,
): Promise<{ shot: unknown; notice?: string }> {
  const helperShot = r.shot as { decoration?: { mode?: unknown } } | undefined;
  if (helperShot?.decoration?.mode !== "window-only") return { shot: r.shot };
  const read = r.wallpaper as { file?: unknown } | undefined;
  const wallpaper = typeof read?.file === "string" ? { file: read.file }
    : typeof r.wallpaperError === "string" ? { error: r.wallpaperError } : undefined;
  if (wallpaper && "error" in wallpaper) console.log(`[wallpaper] could not read: ${wallpaper.error}`);
  const { write, notice } = captureLook(look, lastBackground, wallpaper);
  try {
    return { shot: shotForWrite(await writeShotLook(dir, write)), ...(notice ? { notice } : {}) };
  } catch (e) {
    // No notice either: it would say the shot uses Clean, and it does not.
    console.error("[still] could not apply the window shot look; keeping window-only:", e);
    return { shot: r.shot };
  }
}

interface CaptureParams { kind: string; [k: string]: unknown }

/** The overlay path. `undefined` is a cancellation, which writes nothing. */
async function selectRegionOrWindow(
  action: Extract<ShotAction, "region" | "window">,
  thumbExcluded: number[],
  /**
   * Capture Text (STC-572): an area only, so no window list and no Space to
   * window mode, and the area is not remembered for Shot Previous Area, which
   * retakes shots.
   */
  { textOnly = false }: { textOnly?: boolean } = {},
): Promise<{ kind: string; params: CaptureParams } | undefined> {
  let windows: WindowInfo[] = [];
  if (!textOnly) try {
    windows = windowsFromReply(await sup!.listWindows());
  } catch {
    // Without a Screen Recording grant the helper cannot enumerate anything.
    // The overlay still opens — region mode needs no window list — and the
    // capture below reports the real reason, which is more use to the user
    // than refusing to open with a message about windows they did not ask for.
  }

  const { outcome, excludeWindowIds } = await openOverlay({
    windows, mode: action, regionOnly: textOnly, dist: here, renderer: join(here, "..", "renderer"),
  });
  if (outcome.kind === "cancelled") return undefined;
  if (outcome.kind === "region" && !textOnly) void rememberRegion(outcome.displayId, outcome.crop);
  return outcome.kind === "region"
    // `displayId` is Electron's, which on macOS is the CGDirectDisplayID the
    // helper matches against. If that ever stops being true the helper answers
    // `no-such-display` and the capture fails loudly — it cannot silently
    // photograph the wrong screen, which is the failure worth designing out.
    // The overlay's own excluded windows and the thumbnail's (STC-296) are
    // combined here — a WINDOW capture needs neither, since its own filter
    // names exactly one window and cannot accidentally include another.
    ? { kind: "region",
        params: { kind: "display-crop", displayId: outcome.displayId,
                  crop: outcome.crop, excludeWindowIds: [...excludeWindowIds, ...thumbExcluded] } }
    : { kind: "window", params: { kind: "window", windowId: outcome.windowId } };
}

/**
 * The displays the helper sees, with the UUID that outlives a reconnect (STC-570).
 * Empty when the helper cannot say, which makes a retake fall back to the overlay.
 */
async function connectedDisplays(): Promise<ConnectedDisplay[]> {
  try {
    const reply = await sup!.devices() as { displays?: unknown };
    if (!Array.isArray(reply.displays)) return [];
    return reply.displays.flatMap((d: any): ConnectedDisplay[] =>
      typeof d?.id === "number" && typeof d?.uuid === "string" && d.uuid !== ""
        && typeof d?.pointW === "number" && typeof d?.pointH === "number"
        ? [{ id: d.id, uuid: d.uuid, width: d.pointW, height: d.pointH }] : []);
  } catch {
    return [];
  }
}

/**
 * Remember a region a shot or a recording was just aimed at. Never throws and
 * is never awaited by a capture: losing the memory costs a drag, not a shot.
 */
async function rememberRegion(displayId: number, crop: { x: number; y: number; width: number; height: number }): Promise<void> {
  try {
    const display = (await connectedDisplays()).find((d) => d.id === displayId);
    const dir = app.getPath("userData");
    const before = readSettings(dir).previousAreas;
    const after = rememberArea(before, display, crop);
    if (after !== before) writeSettings(dir, { previousAreas: after });
  } catch (e) {
    console.error("[previous-area] could not remember the region:", e);
  }
}

/**
 * Shot Previous Area (STC-570): the last region again with no drag, or the
 * normal overlay when it no longer fits a connected display. Never a clipped or
 * off-screen rectangle.
 */
async function retakePreviousArea(
  thumbExcluded: number[],
): Promise<{ kind: string; params: CaptureParams } | undefined> {
  const answer = resolvePreviousArea(readSettings(app.getPath("userData")).previousAreas, await connectedDisplays());
  if (answer.kind === "overlay") return selectRegionOrWindow("region", thumbExcluded);
  return { kind: "region",
           params: { kind: "display-crop", displayId: answer.displayId,
                     crop: answer.crop, excludeWindowIds: thumbExcluded } };
}

/**
 * The whole display the pointer is on, with no overlay and no selection.
 *
 * The pointer rather than the recording preference or the main display: a
 * hotkey is pressed while looking at something, and the thing being looked at
 * is the one under the cursor. It is also the only rule that needs nothing on
 * screen to disambiguate, which is the point of this action existing.
 *
 * No crop is sent — the helper reads an absent crop as the whole display — but
 * a showing thumbnail (STC-296) still needs excluding: "no overlay" is not
 * "nothing else is on screen."
 */
async function wholeDisplay(thumbExcluded: number[]): Promise<{ kind: string; params: CaptureParams }> {
  const display = screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
  return { kind: "display",
           params: { kind: "display-crop", displayId: display.id,
                     ...(thumbExcluded.length ? { excludeWindowIds: thumbExcluded } : {}) } };
}

/**
 * Which display a capture is aimed at, when its parameters say — so the
 * countdown appears on the screen being photographed rather than wherever the
 * pointer drifted to. A window capture does not say, and falls back to the
 * pointer's display inside `runCountdown`.
 */
function displayIdOf(params: CaptureParams): number | undefined {
  return typeof params.displayId === "number" ? params.displayId : undefined;
}

/**
 * Add the countdown panel's own window id to a capture's exclusion list.
 *
 * The panel is already hidden and destroyed by the time this is called — this
 * is the belt to that brace, the same pairing `overlay-session.ts` uses,
 * because a hide and a capture reach the window server down different paths
 * with no ordering between them.
 *
 * Only a `display-crop` capture needs it. A `window` capture's filter names
 * exactly one window and cannot accidentally include another, which is why the
 * still path has never sent an exclusion list for one.
 */
function excludeAlso(params: CaptureParams, ids: number[]): void {
  if (ids.length === 0 || params.kind !== "display-crop") return;
  const existing = Array.isArray(params.excludeWindowIds) ? params.excludeWindowIds as number[] : [];
  params.excludeWindowIds = [...existing, ...ids];
}

/**
 * A hotkey or menu-bar capture has no renderer waiting on a reply, so its
 * outcome is announced instead. A window that happens to be open updates its
 * take list; one that is not open misses nothing, because the shot is already
 * on disk.
 *
 * A refusal (or a warning) is said HERE, not left to that window (STC-465
 * review): it used to reach the user only through `still:captured`, which is
 * a no-op with no main window — and in a menu-bar-first app that is the
 * normal case. The window's own listener stays quiet for the same reason
 * (`reportStill(r, false)`), so an open window does not say it twice.
 */
async function captureAndAnnounce(action: ShotAction, source: CaptureSource, afterShot?: Outcome): Promise<void> {
  const r = await captureStill(action, source, afterShot);
  showNotice(stillNoticeText(r));
  send("still:captured", r);
}

/**
 * The Record answer for the doors with no renderer waiting on it — the
 * menu-bar item and ⌃⌥⇧⌘4. `recorder:start` says its own the same way;
 * these two used to discard it (the menu bar) or only `console.error` it (the
 * hotkey), so a Record that counted down and was then refused — no grant,
 * say — showed nothing at all (STC-465 review).
 */
async function recordAndAnnounce(source: Exclude<RecordSource, "window">): Promise<void> {
  const r = await runRecordFlow(source);
  if (!r.ok && !("cancelled" in r)) console.error(`[record] ${r.code}`, r.detail ?? "");
  showNotice(recordRefusalText(r));
}

/** True while the system loupe is up: a second press (or menu click) joins it rather than raising another. */
let pickingColor = false;

/**
 * The color picker (STC-627): the helper shows the system loupe, a click puts
 * `#rrggbb` on the clipboard and a toast shows the swatch. Esc copies and shows
 * nothing. A refused or unavailable sampler is a visible message, never a
 * silent no-op, and never throws: a hotkey has no caller to reject to.
 */
async function pickColorAndAnnounce(): Promise<void> {
  if (pickingColor) return;
  pickingColor = true;
  try {
    const helper = sup;
    let outcome: PickOutcome = pickFailure("The capture helper is not running.");
    if (helper) {
      try {
        // HelperClient.request REJECTS with a HelperError on an error reply.
        outcome = pickOutcome(await helper.pickColor() as Record<string, unknown>);
      } catch (err: any) {
        outcome = pickFailure(String(err?.detail || err?.code || err?.message || err));
      }
    }
    if (outcome.kind === "copied") {
      writeClipboardText(outcome.hex, { writeText: (t) => clipboard.writeText(t) });
      showNotice(outcome.toast);
    } else if (outcome.kind === "failed") {
      console.error("[color] pick failed:", outcome.toast.body);
      showNotice(outcome.toast);
    }
  } finally {
    pickingColor = false;
  }
}

/**
 * Capture Text (STC-572): Shot Area's overlay, then the helper recognises the
 * selection in memory. Recognised text goes on the clipboard and a toast shows
 * its first line; nothing recognised says "No text copied" and leaves the
 * clipboard alone. Nothing is written to disk, so nothing reaches the library.
 * Shares `capturing` with `captureStill`: one overlay at a time, whichever
 * action raised it. Never throws, for the same reason `captureStill` does not.
 */
async function captureTextAndAnnounce(): Promise<void> {
  if (!sup) return void showNotice(textFailure("The capture helper is not running.").toast);
  if (capturing || overlayIsOpen() || countdownIsOpen()) return;
  capturing = true;
  tray?.update({ shortcuts, busy: true, recording: sup?.state === "recording" });
  try {
    if (await permissionsBlock("still")) return;
    const thumbExcluded = await hideThumbnailForCapture();
    const selected = await selectRegionOrWindow("region", thumbExcluded, { textOnly: true });
    if (selected === undefined) return;
    let outcome: TextOutcome;
    // Vision's first use after a new helper build is ~45 s: say so rather than
    // sit silent. The result's toast replaces this one.
    const slow = setTimeout(() => showNotice(READING_TEXT_TOAST), TEXT_SLOW_MS);
    try {
      outcome = textOutcome(await sup.recognizeText(selected.params) as Record<string, unknown>);
    } catch (err: any) {
      outcome = textFailure(String(err?.detail || err?.code || err?.message || err));
    } finally {
      clearTimeout(slow);
    }
    if (outcome.kind === "copied") writeClipboardText(outcome.text, { writeText: (t) => clipboard.writeText(t) });
    if (outcome.kind === "failed") console.error("[text] capture failed:", outcome.toast.body);
    showNotice(outcome.toast);
  } catch (e) {
    console.error("[text] capture failed:", e);
  } finally {
    capturing = false;
    showThumbnailsAfterCapture();
    tray?.update({ shortcuts, busy: false, recording: sup?.state === "recording" });
  }
}

/**
 * A shot, asked for over the library window's bridge. Like `recorder:start`, no
 * button calls it since STC-584; the e2e suite does. It is announced as the
 * hotkey's and the menu bar's are, since the window no longer says it.
 */
ipcMain.handle("still:capture", async (_e, action?: ShotAction) => {
  const r = await captureStill(action && SHOT_ACTIONS.includes(action) ? action : "region", "window");
  showNotice(stillNoticeText(r));
  send("still:captured", r);
  return r;
});

/**
 * Register what preferences asked for, and report what actually took.
 *
 * `planShortcuts` refuses what is knowably wrong before anything is attempted;
 * `globalShortcut.register` is the authority on the rest and returns false when
 * something else on the machine already holds the binding. Both answers reach
 * the same report, kept apart by their `problem`, because "macOS owns this" and
 * "some other app owns this" have different fixes.
 *
 * Everything is unregistered first: re-registering an accelerator that is still
 * held returns false, which would report a working binding as unavailable the
 * second time a user opened preferences.
 */
function applyShortcuts(next: Shortcuts): ShortcutReport[] {
  shortcuts = next;
  globalShortcut.unregisterAll();
  // STC-682: the e2e suite launches many apps on a developer's machine, and each
  // would otherwise take the REAL global shortcuts (⇧⌘4 and friends) from
  // whatever the developer is using. With the seam set nothing is registered
  // with the OS; the report says what a free machine would have said.
  // `hotkeys.e2e.test.ts` is the one file that needs the real thing and clears it.
  const skipOsRegistration = process.env.STC_NO_GLOBAL_SHORTCUTS === "1";
  const register = (accelerator: string, cb: () => void): boolean =>
    skipOsRegistration ? true : globalShortcut.register(accelerator, cb);
  const plans = planShortcuts(next);
  shortcutReport = plans.map((plan): ShortcutReport => {
    if (plan.problem !== undefined || plan.accelerator == null) {
      return { ...plan, registered: false };
    }
    let ok = false;
    try {
      ok = register(plan.accelerator, () => {
        if (plan.action === "record") return void onRecordHotkey();
        if (plan.action === "pick-color") return void pickColorAndAnnounce();
        if (plan.action === "capture-text") return void captureTextAndAnnounce();
        if (isShotAction(plan.action)) void captureAndAnnounce(plan.action, "hotkey");
      });
    } catch {
      // A binding Electron cannot even parse. Reported as unavailable rather
      // than crashing the app on a preferences file someone edited by hand.
      ok = false;
    }
    return ok ? { ...plan, registered: true } : { ...plan, problem: "unavailable", registered: false };
  });
  // STC-415/582: each shot's ⇧ (clipboard) variant, derived from
  // the plan rather than stored, and REPORTED with the shot they belong to so
  // preferences can say which are live and why one is not.
  const variantReports = planOutcomeVariants(plans).map((v): OutcomeVariantReport => {
    if (v.accelerator === null) {
      console.warn(`[shortcuts] no ${v.outcome} variant for ${v.action}: ${v.problem}`);
      return { ...v, registered: false };
    }
    let ok = false;
    try {
      ok = register(v.accelerator, () => void captureAndAnnounce(v.action, "hotkey", v.outcome));
    } catch { ok = false; }
    if (!ok) console.warn(`[shortcuts] ${v.accelerator} (${v.action} → ${v.outcome}) is unavailable`);
    return ok ? { ...v, registered: true } : { ...v, problem: "unavailable", registered: false };
  });
  shortcutReport = shortcutReport.map((r): ShortcutReport => {
    const variants = variantReports.filter((v) => v.action === r.action);
    return variants.length > 0 ? { ...r, variants } : r;
  });
  tray?.update({ shortcuts, busy: capturing, recording: sup?.state === "recording" });
  return shortcutReport;
}

/**
 * ⌃⌥⇧⌘4 — one key, three meanings, in priority order (STC-388).
 *
 * Stop first: mid-take is the state where a dead key would be worst, and it is
 * the gap the ticket exists to close ("no hotkey can stop a recording").
 * Cancel second, and ONLY our own flow — see `recordFlowActive`.
 */
async function onRecordHotkey(): Promise<void> {
  // Adjacent to STC-468: called `void`, from a global shortcut with no caller
  // to reject to — same reasoning as `captureStill`'s own top-level catch.
  // `runRecordFlow` no longer throws (see its own catch-all above), but this
  // wraps the whole body anyway rather than leaning on that alone: `cancelCountdown`
  // and `sup.stopRecording()` are both reachable here directly, and a second
  // catch-all one call away is cheaper than re-deriving which of several
  // callees is the one that cannot throw today.
  try {
    if (sup?.state === "recording") {
      await sup.stopRecording().catch((e) => console.error("[record] stop failed:", e));
      return;
    }
    if (recordFlowActive) {
      // Whichever of the two is up; both are no-ops when they are not.
      cancelCountdown();
      await closeOverlay().catch(() => {});
      return;
    }
    await recordAndAnnounce("hotkey");
  } catch (e) {
    console.error("[record] hotkey handling failed:", e);
  }
}

ipcMain.handle("shortcuts:get", async () => ({ shortcuts, report: shortcutReport }));

ipcMain.handle("shortcuts:set", async (e, action: BindableAction, accelerator: string | null) => {
  if (!BINDABLE_ACTIONS.includes(action)) throw new Error(`unknown action: ${action}`);
  const plan = planShortcuts({ ...shortcuts, [action]: accelerator })
    .find((p) => p.action === action)!;
  if (plan.problem !== undefined) {
    // Refused BEFORE anything is stored — the acceptance criterion is that a
    // binding macOS has already claimed is rejected, and a rejection that
    // quietly wrote the default instead would leave the user believing they
    // had bound ⌘⇧4. The previous binding stays live and stays registered;
    // only the report changes, so preferences can say why.
    return {
      shortcuts,
      report: shortcutReport.map((r) => r.action === action ? { ...plan, registered: false } : r),
    };
  }
  // Stored first, then applied: what is on disk is what the next launch will
  // try. A binding that parses but that some other app holds is still the
  // user's choice — it is reported as unavailable, not reverted behind them.
  const saved = writeSettings(app.getPath("userData"),
                              { shortcuts: { ...shortcuts, [action]: plan.accelerator } });
  settingsWrittenBy(e.sender);
  return { shortcuts: saved.shortcuts, report: applyShortcuts(saved.shortcuts) };
});

ipcMain.handle("shortcuts:reset", async (e) => {
  const saved = writeSettings(app.getPath("userData"), { shortcuts: { ...DEFAULT_SHORTCUTS } });
  settingsWrittenBy(e.sender);
  return { shortcuts: saved.shortcuts, report: applyShortcuts(saved.shortcuts) };
});

ipcMain.handle("recorder:stop", async () => {
  if (!sup) throw new Error("supervisor not running");
  // `stopRecording` leaves the take in temp storage; `take-ended` puts up its
  // panel, and Save or Edit there is what promotes it (STC-487).
  const r = await sup.stopRecording();
  return { ok: true, info: r };
});


// ---- the library: one index over two kinds (STC-294) ----------------------

let libraryFailsLeft: number | undefined;
ipcMain.handle("library:list", async (_e, filter?: string) => {
  // STC-521: the loading state only exists while the scan is slow, and a scan
  // of a test fixture never is. This makes it reachable on purpose.
  const slow = Number(process.env.STC_LIBRARY_SLOW_MS);
  if (slow > 0) await new Promise((r) => setTimeout(r, slow));
  // STC-663: a scan that THROWS (not a missing or unreadable folder, which
  // `listLibrary` answers). Rejects the first N calls so the test can also
  // press Try again.
  if (libraryFailsLeft === undefined) libraryFailsLeft = Number(process.env.STC_LIBRARY_FAIL_FIRST) || 0;
  if (libraryFailsLeft > 0) { libraryFailsLeft--; throw new Error("scan failed (STC_LIBRARY_FAIL_FIRST)"); }
  const list = await listLibrary(process.env, readSettings(app.getPath("userData")).saveFolder,
                                 typeof filter === "string" ? filter : undefined);
  ensurePosters(list.items);
  return list;
});

/**
 * Cache a decorated thumbnail beside the document it was rendered from.
 *
 * In the take DIRECTORY, deliberately, and that choice is what makes the
 * ticket's delete criterion — *"delete removes the frame, shot.json and
 * thumbnail with no orphans"* — true by construction rather than by
 * remembering: `take:delete` trashes the whole directory, so the thumbnail
 * goes with it and an orphan is not merely unlikely but unreachable. A cache
 * in userData would need its own eviction, which is the orphan the criterion
 * names.
 *
 * The filename is fixed rather than supplied, so there is no name to traverse
 * with; what IS checked is that the bytes are actually a PNG. The renderer is
 * the sandboxed side, and "write these bytes into the user's take folder" is
 * worth exactly one magic-number check.
 */
const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

ipcMain.handle("library:writeThumbnail", async (_e, dir: string, bytes: ArrayBuffer) => {
  const { saveFolder } = readSettings(app.getPath("userData"));
  if (!insideTakesRoot(process.env, saveFolder, dir)) {
    throw new Error("refusing to write a path outside the recordings folder");
  }
  const buf = Buffer.from(bytes);
  if (!buf.subarray(0, PNG_MAGIC.length).equals(PNG_MAGIC)) {
    throw new Error("refusing to cache a thumbnail that is not a PNG");
  }
  await writeFile(join(dir, THUMBNAIL_FILE), buf);
  return true;
});

/** The stored document for one shot, so the library can render its decoration. */
ipcMain.handle("library:shot", async (_e, dir: string) => {
  const { saveFolder } = readSettings(app.getPath("userData"));
  if (!insideTakesRoot(process.env, saveFolder, dir)) {
    throw new Error("refusing to read a path outside the recordings folder");
  }
  return parseShot(JSON.parse(await readFile(join(dir, "shot.json"), "utf8")));
});

/**
 * Re-opening a shot from the library goes straight to the still editor now
 * (STC-300 revision) — the same door a recording's "Open" already used
 * (`editor.ts`, STC-373). It used to re-present the post-capture panel with
 * `origin: "library"`; once Edit became reachable from there too, sending a
 * deliberate re-open through the panel first was an extra click to the thing
 * someone reopening old work most likely wants (redact, or just look), while
 * Copy/Delete/Reveal for a kept take are already on the library grid's own
 * tile menu (`library-items.ts`) and lose nothing by this change.
 *
 * Crash recovery's OWN re-presentation of an orphaned still (`recoverUnsavedTakes`,
 * STC-393) is unrelated and still goes through `presentThumbnail` — that is a
 * prompt about a take nobody decided on yet, not a deliberate re-open of one
 * already kept, and the panel's Save/Copy/Trash are exactly what it needs.
 */
ipcMain.handle("still:reopen", async (_e, dir: string) => {
  const { saveFolder } = readSettings(app.getPath("userData"));
  if (!insideTakesRoot(process.env, saveFolder, dir)) {
    throw new Error("refusing to open a path outside the recordings folder");
  }
  // Read only to fail loudly on a shot this build cannot load, the same
  // courtesy the old panel-based path gave — `openStillEditor` itself reads
  // the document again once its own window exists.
  parseShot(JSON.parse(await readFile(join(dir, "shot.json"), "utf8")));
  editStill(dir);
  return { ok: true };
});

/**
 * Copy a shot so a second decoration can be tried without re-capturing.
 *
 * The new directory gets a fresh timestamp from the same `newTakeDir` a
 * capture uses, so the duplicate sorts as what it is — made now. The copy and
 * its race-safety (STC-345: a double-click or two tiles duplicated in the
 * same second used to be able to collide on one destination) live in
 * `duplicateTake`; this handler is only validation and the IPC boundary.
 */
ipcMain.handle("still:duplicate", async (_e, dir: string) => {
  const { saveFolder } = readSettings(app.getPath("userData"));
  if (!insideTakesRoot(process.env, saveFolder, dir)) {
    throw new Error("refusing to duplicate a path outside the recordings folder");
  }
  // Read it back through `parseShot` first: duplicating a document this build
  // cannot load would produce a second directory the library also refuses.
  parseShot(JSON.parse(await readFile(join(dir, "shot.json"), "utf8")));
  const dest = await duplicateTake(process.env, saveFolder, dir, THUMBNAIL_FILE);
  return { ok: true, dir: dest };
});

ipcMain.handle("recorder:takes", async () =>
  listTakes(process.env, readSettings(app.getPath("userData")).saveFolder));

/**
 * Rename a capture (STC-413) — the file IS the name now. `file` wins when
 * present, which is the whole ticket: renaming here does the same thing as
 * renaming in Finder. A bundle with no file yet (never exported) has no
 * user-facing filename to rename, so it falls back to the old take.json
 * label — the one case `setTakeLabel` is still for. Neither present refuses
 * loudly rather than silently doing nothing: `renderer.ts`'s old handler
 * used to `if (!dir) return;` before ever reaching here, which dropped a
 * rename on the floor for any item Task 8's `looseFileItem` offered Rename
 * to but had no `dir` for.
 *
 * `renameCapture`/`setTakeLabel` each validate their own path is inside the
 * recordings folder — this handler does not repeat that check, the same way
 * `take:delete` trusts each target's own validation rather than a second
 * copy here. **Both really do now**: this comment was true of `renameCapture`
 * and not of `setTakeLabel`, which used `dir.startsWith(root)` — the check
 * `takes.ts`'s own header spends a paragraph explaining is "not that test"
 * (`<root>-other` and `<root>/../../tmp/evil` both pass it). Fixed there
 * rather than by adding a second check here (I4); a claim in a comment that
 * the code does not keep is worse than no claim, because it is what the next
 * reader trusts instead of looking.
 */
ipcMain.handle("take:rename", async (_e, file: string | undefined, dir: string | undefined, name: string) => {
  const { saveFolder } = readSettings(app.getPath("userData"));
  if (typeof file === "string" && file.length > 0) {
    return await renameCapture(process.env, saveFolder, file, name);
  }
  if (typeof dir === "string" && dir.length > 0) {
    await setTakeLabel(process.env, saveFolder, dir, name);
    return dir;
  }
  throw new Error("nothing to rename");
});

/**
 * One thing `trashWithConfirmation` is asked to move, plus how it reads in a
 * sentence when a PARTIAL failure has to name it (STC-413 review round 1).
 * `panel:trash`'s single-target call has no partial-failure sentence to
 * build, so its label is never actually read; it exists only so every call
 * site has one shape.
 */
interface TrashTarget {
  path: string;
  label: string;
  /** Whether `label` takes "were" rather than "was" in a partial-failure
   *  sentence — "its source materials" is plural noun phrasing regardless of
   *  how many targets this run happens to have, so this is a property of
   *  the LABEL, not derivable from a target count. */
  plural: boolean;
}

/**
 * Attempt exactly one target, independent of any other (STC-413 review round
 * 1, Important finding).
 *
 * A path that no longer exists is the outcome a delete WANTS, not a
 * failure — `existsSync` first, rather than letting `shell.trashItem` answer
 * for a gone path and hoping its rejection is recognisably an ENOENT (it
 * is not: on macOS it is `The file "…" doesn't exist.`, an NSError message
 * with no code this process can match portably). This is what lets a RETRY
 * after a partial failure get past the half that already went instead of
 * throwing on it before ever reaching the half still there — without it, a
 * retry recreates exactly the bug this task closes, just with the roles of
 * "gone" and "left behind" swapped.
 */
async function trashOne(path: string): Promise<{ ok: boolean; detail?: string }> {
  if (!existsSync(path)) return { ok: true };
  try {
    await withTimeout(shell.trashItem(path), TRASH_COMMIT_AT_QUIT_MS, `moving to the Trash (${path})`);
    return { ok: true };
  } catch (e: any) {
    return { ok: false, detail: String(e?.message ?? e) };
  }
}

/**
 * The honest form of a partial failure (the reviewer's own wording): name
 * what moved AND what did not, rather than surfacing whichever path
 * happened to carry an error and saying nothing about the other. Only
 * reachable with more than one target and at least one success; a target
 * list that failed OUTRIGHT (nothing succeeded) falls back to the plain
 * error text, which is the single-target case's own existing behaviour.
 */
function describeTrashOutcome(
  outcomes: Array<{ target: TrashTarget; ok: boolean; detail?: string }>,
): string {
  const failed = outcomes.filter((o) => !o.ok);
  const succeeded = outcomes.filter((o) => o.ok);
  if (succeeded.length === 0) {
    return failed.map((f) => f.detail).filter(Boolean).join("; ")
      || "Could not move this take to the Trash.";
  }
  const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
  const namesOf = (list: typeof outcomes) => list.map((o) => o.target.label).join(" and ");
  // More than one succeeded is plural regardless of either label's own
  // grammar; exactly one defers to THAT target's own `plural` (STC-413
  // review round 1 — "its source materials" is plural on its own, "the
  // file" is not, and which one is on the SUCCEEDED side varies with which
  // half actually failed).
  const verb = succeeded.length === 1 ? (succeeded[0]!.target.plural ? "were" : "was") : "were";
  return `${cap(namesOf(succeeded))} ${verb} removed; `
       + `${namesOf(failed)} could not be.`;
}

/**
 * Ask first, then move to the Trash — never `rm`, so a mistaken click is one
 * Finder restore away. `take:delete`'s original body (STC-294), lifted out
 * here (STC-392 Task 6) so `panel:trash`'s "confirm" style (`trashStyle`,
 * `panel-actions.ts`) can call the SAME dialog rather than a second copy
 * asking the same question with a second string — two modals for one
 * question is exactly the "one value, two copies" defect this codebase keeps
 * finding. Both callers already validate every path against their own root
 * before reaching this; it does not re-check.
 *
 * `targets` carries more than one entry for STC-413's two-object delete: a
 * matched library item is a finished FILE at the top level and its source
 * BUNDLE in `raw/`, and both have to go together or a delete silently
 * orphans one half. ONE dialog covers both — the user pressed Delete once,
 * so asking twice would be its own defect, not extra safety.
 *
 * Each target is attempted INDEPENDENTLY via `Promise.all` over
 * `trashOne` (STC-413 review round 1) — a sequential loop that threw out of
 * its own iteration on the first failure used to decide the SECOND path's
 * fate by never reaching it, which is exactly the bug this task exists to
 * close, recreated inside its own error path. `trashOne` never rejects (it
 * catches its own failure and reports it), so `Promise.all` here cannot
 * short-circuit on one target's trouble. Each is BOUNDED the same way a
 * quit-time commit already is (`TRASH_COMMIT_AT_QUIT_MS`, STC-427's own
 * constant — `shell.trashItem` has hung a CI runner for 30s before, and
 * there is no reason a library delete's bound should be a different
 * number). There is no rollback if one target fails after another already
 * moved — `shell.trashItem` has no inverse, the same fact
 * `pending-trash.ts`'s module doc already states — so a partial failure is
 * reported honestly (`describeTrashOutcome`) rather than pretended away.
 */
async function trashWithConfirmation(
  targets: TrashTarget[],
): Promise<{ ok: boolean; detail?: string; cancelled?: boolean }> {
  if (!win) return { ok: false, detail: "no window" };
  if (targets.length === 0) return { ok: false, detail: "nothing to delete" };
  try {
    const { response } = await dialog.showMessageBox(win, {
      type: "warning",
      buttons: ["Move to Trash", "Cancel"],
      defaultId: 1,
      cancelId: 1,
      message: targets.length > 1
        ? "Move this take's file and its source materials to the Trash?"
        : "Move this take to the Trash?",
      detail: targets.map((t) => t.path).join("\n"),
    });
    // Cancelling is a decision, not a fault (STC-392 review, I5) — the same
    // rule `runExport`'s Save As cancel already follows
    // (`thumbnail-renderer.ts`): `cancelled` is a field of its own, checked
    // by the renderer BEFORE `!r.ok`, so a Cancel reads as nothing happened
    // rather than "Could not delete: cancelled".
    if (response !== 0) return { ok: false, cancelled: true };

    // A window with this take open no longer has anywhere valid to write —
    // cleared for every target regardless of what its own trash attempt
    // does, since writing into a path mid-deletion is wrong either way.
    // STC-616: end an editor Copy first, or its render window (which reads the
    // take through this same map) would fail mid-read instead of cancelling.
    await Promise.all(targets.map((t) => cancelCopyRender(t.path)));
    for (const [sid, d] of openTakes) if (targets.some((t) => t.path === d)) openTakes.delete(sid);

    const outcomes = await Promise.all(targets.map(async (target) => {
      const r = await trashOne(target.path);
      return { target, ...r };
    }));

    // No-op unless a panel is showing one of these (the `panel:trash`
    // "confirm" path — a re-opened library shot); `take:delete`'s own caller
    // (the library grid) never has one open for the take it is deleting.
    // Only for what actually left — a target that failed may still be
    // showing, and dismissing its panel would be one more thing to explain.
    for (const o of outcomes) if (o.ok) dismissThumbnail(o.target.path);

    const failed = outcomes.filter((o) => !o.ok);
    if (failed.length === 0) return { ok: true };
    return { ok: false, detail: describeTrashOutcome(outcomes) };
  } catch (e: any) {
    // STC-392 review, I2: `dialog.showMessageBox` and `shell.trashItem` were
    // previously UNCAUGHT here, so a rejection (a real Trash failure, say)
    // escaped as an unhandled promise rejection in the renderer's `perform()`
    // — `setStatus` never ran and `discard()`'s restore-on-failure never
    // fired, leaving a panel that looked hidden-but-alive with no message and
    // no way back. Caught and reported the same way every other take-moving
    // handler in this file already is (`panel:save`/`panel:edit`). `trashOne`
    // never throws, so anything landing here is `dialog.showMessageBox`
    // itself failing, not a per-target trash failure.
    return { ok: false, detail: String(e?.message ?? e) };
  }
}

/**
 * `detail`/`cancelled` are passed through now, not discarded (found while
 * removing the panel's own re-open door, STC-300 revision): a real
 * `trashWithConfirmation` failure used to be surfaced ONLY via the panel's
 * "confirm" path (`origin: "library"`), and that door closing left this one —
 * the grid's own Delete, which has ALWAYS called the same function — silently
 * doing nothing on a real failure. `renderer.ts`'s `act()` is what now tells
 * a genuine failure (alert) apart from a Cancel (say nothing), the same
 * distinction `trashWithConfirmation`'s own doc already draws.
 *
 * STC-413: a capture is now up to two objects — the finished FILE at the top
 * level and its source BUNDLE in `raw/` — and `LibraryItem` already knows
 * which of the two this item has (Task 8's scan resolved that by embedded
 * id). So this does NOT re-resolve a bundle from `file` or vice versa; it
 * trusts whatever `renderer.ts` hands it (the item's own `file`/`dir`) and
 * only validates each path it is actually given. Either may be absent (a
 * foreign file has no bundle; an unexported bundle has no file) but not
 * both — nothing to delete refuses outright rather than silently doing
 * nothing.
 */
ipcMain.handle("take:delete", async (_e, file?: string, dir?: string) => {
  const { saveFolder } = readSettings(app.getPath("userData"));
  const targets: TrashTarget[] = [];
  if (typeof file === "string" && file.length > 0) targets.push({ path: file, label: "the file", plural: false });
  if (typeof dir === "string" && dir.length > 0) {
    targets.push({ path: dir, label: "its source materials", plural: true });
  }
  if (targets.length === 0) throw new Error("nothing to delete");
  for (const t of targets) {
    if (!insideTakesRoot(process.env, saveFolder, t.path)) {
      throw new Error("refusing to delete a path outside the recordings folder");
    }
  }
  const r = await trashWithConfirmation(targets);
  return { deleted: r.ok, cancelled: r.cancelled, detail: r.detail };
});

ipcMain.handle("preview:open", async (e, dir: string) => {
  const { saveFolder } = readSettings(app.getPath("userData"));
  if (!insideTakesRoot(process.env, saveFolder, dir)) {
    throw new Error("refusing to open a path outside the recordings folder");
  }
  setOpenTake(e, dir);
  return true;
});

ipcMain.handle("preview:close", async (e) => {
  // STC-616: an editor Copy reads this take; closing the take ends the render.
  const dir = getOpenTake(e);
  clearOpenTake(e);
  if (dir) await cancelCopyRender(dir);
});

/**
 * Open the editor window on a take (STC-373) — the library's "Preview" action
 * for a recording, which used to open the main window's own in-page player.
 *
 * A FUNCTION the main window's preload calls, the same shape `still:capture`
 * already is: the window that gets created is `editor-window.ts`'s concern,
 * not something the renderer reaches with its own `BrowserWindow`.
 */
ipcMain.handle("editor:open", async (_e, dir: string, name: string, autoShare?: boolean) => {
  const { saveFolder } = readSettings(app.getPath("userData"));
  if (!insideTakesRoot(process.env, saveFolder, dir)) {
    throw new Error("refusing to open a path outside the recordings folder");
  }
  openEditor({ dir, name, dist: here, rendererDir: join(here, "..", "renderer"), autoShare });
  return true;
});

ipcMain.handle("editor:fit", (e, contentHeight: number) => { fitEditorToContent(e.sender, contentHeight); });

ipcMain.handle("preview:writeProject", async (e, bytes: ArrayBuffer) => {
  const openTake = getOpenTake(e);
  if (!openTake) throw new Error("no take is open");
  const text = Buffer.from(bytes).toString("utf8");
  let doc: any;
  try { doc = JSON.parse(text); }
  catch { throw new Error("project.json is not JSON"); }
  // ONE list, imported (STC-318). This used to be a hand-rolled chain, and its
  // own comment claimed it "cannot share a constant with the transform's" —
  // untrue, this file already imports from @transform. The comment also
  // recorded that the pair had drifted once, when project-2 was minted; it
  // then drifted again when project-4 shipped, and for a day a take with a
  // non-default zoom could not be saved at all, silently. No test could see
  // it: the unit tests never cross this process line, and every document the
  // E2E tests wrote happened to be a v3.
  if (!isProjectVersion(doc?.version)) {
    throw new Error(`project.json version ${doc?.version} is not supported`);
  }
  // STC-465 review (no ticket yet): this used to write the renderer's bytes
  // VERBATIM once the version check above passed — unlike still:writeShot,
  // which always round-trips through parseShot/shotForWrite. The identical
  // fix (parseProject/projectForWrite) is NOT possible here: trim.ts reaches
  // DOM-typed code (transform-version.ts -> cursor.ts -> cursor-art.ts, which
  // draws the macOS pointer set on a Canvas) and tsconfig.node.json's no-DOM
  // pass correctly refuses it — the exact reason project-version.ts already
  // exists as its own four-line file rather than living in trim.ts (see that
  // file's own header). Splitting parseProject's field-cleaning logic out of
  // trim.ts the way project-version.ts already did for isProjectVersion would
  // fix this properly; that is a bigger change than a same-day hardening pass
  // and is exactly the kind of thing to file as this fix's own follow-up.
  //
  // What ships instead is narrower and REFUSES rather than repairs: every
  // field a real project.json can carry is checked for a sane type/range, and
  // an unrecognised top-level key refuses the write outright, the same
  // "never trust the caller's bytes" property `still:writeShot` gets from its
  // round trip, reached by a different, main-process-safe route.
  rejectMalformedProjectDoc(doc);
  await writeFile(join(openTake, "project.json"), text);
  return true;
});

/**
 * Every top-level key a `project.json` this build wrote or can read might
 * carry (schema/project-1..15.schema.json's own union, STC-318's "one list"
 * rule applied here by hand since the schemas themselves are not loaded at
 * runtime in this process — see the handler's own comment on why not).
 */
const KNOWN_PROJECT_FIELDS = new Set([
  "version", "output", "cursor", "transform", "pip", "trim", "zoom", "textPt",
  "overrides", "slug", "bookmarks", "systemAudioLevel", "narrationCleanup",
  "micLevel", "micMuted", "systemAudioMuted", "showClicks", "keycast",
  "framing", "peakLimit",
]);

/**
 * Refuses a `project.json` document whose known fields are the wrong TYPE or
 * out of range, or that carries a field this build has never written. It does
 * NOT clamp or default a bad value the way `parseProject` does on load — this
 * is a narrower, REJECTING guard (see `preview:writeProject`'s own comment for
 * why the fuller fix is blocked here), so a document this refuses is simply
 * never written, rather than silently repaired.
 */
function rejectMalformedProjectDoc(doc: Record<string, any>): void {
  for (const key of Object.keys(doc)) {
    if (!KNOWN_PROJECT_FIELDS.has(key)) {
      throw new Error(`project.json: unrecognised field "${key}"`);
    }
  }
  const isFiniteNum = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
  const isPlainObject = (v: unknown): v is Record<string, any> =>
    typeof v === "object" && v !== null && !Array.isArray(v);

  const inRange = (v: number, min: number, max: number) => v >= min && v <= max;

  if (doc.output !== undefined) {
    const o = doc.output;
    if (!isPlainObject(o) || !Number.isInteger(o.width) || !Number.isInteger(o.height)
        || !inRange(o.width, 1, 3840) || !inRange(o.height, 1, 2160) || o.fps !== 60) {
      throw new Error("project.json: output must be {width: 1..3840, height: 1..2160, fps: 60}");
    }
  }
  if (doc.cursor !== undefined) {
    if (!isPlainObject(doc.cursor)) throw new Error("project.json: cursor is not an object");
    if (doc.cursor.style !== undefined && doc.cursor.style !== "default" && doc.cursor.style !== "circle") {
      throw new Error("project.json: cursor.style is invalid");
    }
    if (doc.cursor.scale !== undefined
        && (!isFiniteNum(doc.cursor.scale) || doc.cursor.scale <= 0 || doc.cursor.scale > 8)) {
      throw new Error("project.json: cursor.scale must be in (0, 8]");
    }
  }
  if (doc.trim !== undefined) {
    const t = doc.trim;
    if (!isPlainObject(t) || !Number.isInteger(t.startNs) || !Number.isInteger(t.endNs)
        || t.startNs < 0 || t.endNs < 0 || t.endNs <= t.startNs) {
      throw new Error("project.json: trim.startNs/endNs must be non-negative integers with endNs > startNs");
    }
  }
  if (doc.zoom !== undefined) {
    if (!isPlainObject(doc.zoom)) throw new Error("project.json: zoom is not an object");
    if (doc.zoom.enabled !== undefined && typeof doc.zoom.enabled !== "boolean") {
      throw new Error("project.json: zoom.enabled must be a boolean");
    }
    if (doc.zoom.intensity !== undefined
        && (!isFiniteNum(doc.zoom.intensity) || !inRange(doc.zoom.intensity, 0, 1))) {
      throw new Error("project.json: zoom.intensity must be a number in 0..1");
    }
    if (doc.zoom.preset !== undefined && !ZOOM_PRESET_NAMES.includes(doc.zoom.preset)) {
      throw new Error("project.json: zoom.preset is invalid");
    }
  }
  // STC-330/STC-331/STC-329: a discriminated union, kept in sync with
  // schema/project-12.schema.json's own `overrides` union by hand — the same
  // "narrower guard, not the full parser" tradeoff this function's own header
  // already applies everywhere else. The rect's x+width/y+height<=1 sum
  // constraint is deliberately NOT checked here either, matching the schema's
  // own note that it is `cleanOverrides`' job at load time, not a write-time
  // refusal.
  if (doc.overrides !== undefined) {
    if (!Array.isArray(doc.overrides)) throw new Error("project.json: overrides must be an array");
    // A name, or (project-17, STC-619) separate in/out speeds: zoom-easing.ts is the one shape.
    const isRect = (v: unknown): v is Record<string, any> =>
      isPlainObject(v) && ["x", "y", "width", "height"].every((k) => isFiniteNum(v[k]) && inRange(v[k], 0, 1));
    for (const entry of doc.overrides) {
      if (!isPlainObject(entry)) throw new Error("project.json: overrides entry is not an object");
      if (entry.kind === "geometry") {
        // No rect (project-20, STC-630) is an Auto block with its own speed:
        // it must then carry the speed, and cannot follow (no size to follow with).
        const hasRect = entry.rect !== undefined;
        if (typeof entry.windowId !== "string" || !entry.windowId || (hasRect && !isRect(entry.rect))
            || (entry.easing !== undefined && !isEasingSpec(entry.easing))
            || (!hasRect && entry.easing === undefined)
            || (entry.follow !== undefined && (entry.follow !== true || !hasRect))) {
          throw new Error("project.json: malformed geometry override");
        }
      } else if (entry.kind === "manual") {
        if (typeof entry.id !== "string" || !entry.id || !Number.isInteger(entry.startNs) || entry.startNs < 0
            || !Number.isInteger(entry.endNs) || entry.endNs < 0 || !isRect(entry.rect) || !isCompleteEasing(entry.easing)
            || (entry.follow !== undefined && entry.follow !== true)) {
          throw new Error("project.json: malformed manual override");
        }
      } else if (entry.kind === "removed") {
        if (typeof entry.windowId !== "string" || !entry.windowId) {
          throw new Error("project.json: malformed removed override");
        }
      } else if (entry.kind === "retime") {
        if (typeof entry.windowId !== "string" || !entry.windowId
            || (entry.startNs === undefined && entry.endNs === undefined)
            || (entry.startNs !== undefined && (!Number.isInteger(entry.startNs) || entry.startNs < 0))
            || (entry.endNs !== undefined && (!Number.isInteger(entry.endNs) || entry.endNs < 0))) {
          throw new Error("project.json: malformed retime override");
        }
      } else {
        throw new Error(`project.json: overrides entry has unknown kind "${entry.kind}"`);
      }
    }
  }
  if (doc.pip !== undefined) {
    const p = doc.pip;
    if (!isPlainObject(p) || typeof p.enabled !== "boolean" || p.corner !== "bottom-right"
        || !isFiniteNum(p.widthPct) || p.widthPct <= 0 || p.widthPct > 1
        || !Number.isInteger(p.marginPx) || p.marginPx < 0) {
      throw new Error("project.json: malformed pip");
    }
    // project-16 (STC-461): the write gate REFUSES a style the transform would
    // have to drop — a bad style must never reach disk.
    if (p.style !== undefined && cleanPipStyle(p.style) === null) {
      throw new Error("project.json: malformed pip.style");
    }
  }
  if (doc.transform !== undefined) {
    if (!isPlainObject(doc.transform) || !Number.isInteger(doc.transform.version) || doc.transform.version < 1) {
      throw new Error("project.json: transform.version must be a positive integer");
    }
  }
  // project-18 (STC-606): the audio ceiling, refused rather than written bad.
  if (doc.peakLimit !== undefined && cleanPeakLimit(doc.peakLimit) === null) {
    throw new Error("project.json: malformed peakLimit");
  }
  if (doc.narrationCleanup !== undefined) {
    const n = doc.narrationCleanup;
    if (!isPlainObject(n) || typeof n.enabled !== "boolean"
        || !isFiniteNum(n.strength) || !inRange(n.strength, 0, 1)) {
      throw new Error("project.json: malformed narrationCleanup");
    }
  }
  if (doc.textPt !== undefined && (!isFiniteNum(doc.textPt) || doc.textPt <= 0)) {
    throw new Error("project.json: textPt must be a positive number");
  }
  if (doc.micLevel !== undefined && (!isFiniteNum(doc.micLevel) || !inRange(doc.micLevel, 0, 3.9811))) {
    throw new Error("project.json: micLevel must be a number in 0..3.9811");
  }
  if (doc.systemAudioLevel !== undefined
      && (!isFiniteNum(doc.systemAudioLevel) || !inRange(doc.systemAudioLevel, 0, 1))) {
    throw new Error("project.json: systemAudioLevel must be a number in 0..1");
  }
  if (doc.micMuted !== undefined && typeof doc.micMuted !== "boolean") {
    throw new Error("project.json: micMuted must be a boolean");
  }
  if (doc.systemAudioMuted !== undefined && typeof doc.systemAudioMuted !== "boolean") {
    throw new Error("project.json: systemAudioMuted must be a boolean");
  }
  if (doc.showClicks !== undefined && typeof doc.showClicks !== "boolean") {
    throw new Error("project.json: showClicks must be a boolean");
  }
  if (doc.keycast !== undefined) {
    if (!isPlainObject(doc.keycast) || typeof doc.keycast.show !== "boolean"
        || Object.keys(doc.keycast).some((k) => k !== "show")) {
      throw new Error("project.json: keycast must be { show: boolean }");
    }
  }
  if (doc.framing !== undefined) {
    const problem = framingProblem(doc.framing);
    if (problem) throw new Error(`project.json: ${problem}`);
  }
  if (doc.bookmarks !== undefined) {
    if (!Array.isArray(doc.bookmarks) || !doc.bookmarks.every((b: unknown) => Number.isInteger(b) && (b as number) >= 0)) {
      throw new Error("project.json: bookmarks must be an array of non-negative integers");
    }
  }
  if (doc.slug !== undefined && typeof doc.slug !== "string") {
    throw new Error("project.json: slug must be a string");
  }
}

/**
 * STC-413: a media export (.mp4/.png) is a DELIVERABLE and lands at the top
 * level of the folder now, beside whatever the user has already renamed;
 * `exportManifestName`'s .json stays provenance about the source and keeps
 * writing into the bundle — the top level is media files only.
 *
 * The media destination is resolved by IDENTITY, never by name. Naively
 * repointing the old `join(openTake, name)` at the folder root would still be
 * wrong: export, rename the result to `login-bug.mp4` in Finder, re-export,
 * and a name-derived destination writes a FRESH `<stamp>.mp4` beside it —
 * two top-level files carrying the SAME embedded id, two tiles for one
 * capture, and an orphan sweep that can never tell which is current. So a
 * top-level file already carrying this bundle's id (if one exists) IS the
 * destination; only a bundle with no finished file yet gets the derived name.
 */
/**
 * STC-637: whether the editor's Export hashes every frame before the encoder.
 * Only `export-identity.slow.test.ts` reads the hash, and it costs a pixel
 * read-back, a SHA-256 and a software-rasterised canvas per frame: measured on
 * a real 10-minute 4K take, 28.6 ms/frame with it against 8.6 without, three
 * quarters of every export. So a user's export never pays it; the test asks.
 */
ipcMain.handle("export:hashFrames", async (): Promise<boolean> => process.env.STC_EXPORT_HASH === "1");

/**
 * STC-637: an export keeps its speed with the editor behind another window.
 * Chromium throttles a background page's timers, and the frame loop yields on
 * timers (the encoder's back-pressure wait, the decoder's wake, the progress
 * yield): with another window in front, a 20 s export took 43.1 s instead of
 * 17.0 s. Off for the export only, so a hidden editor otherwise stays as idle
 * as any window. Main does not track the window's exports: the renderer's
 * `finally` turns it back on, and a destroyed sender needs nothing.
 */
ipcMain.handle("export:busy", (e, busy: boolean) => {
  if (!e.sender.isDestroyed()) e.sender.setBackgroundThrottling(busy !== true);
});

ipcMain.handle("export:write", async (e, name: string, bytes: ArrayBuffer) => {
  const openTake = getOpenTake(e);
  if (!openTake) throw new Error("no take is open");
  // The renderer chooses a filename; constrain it to a leaf name with a known
  // extension so it cannot traverse out of the take directory.
  if (!/^[A-Za-z0-9._-]+\.(mp4|json|png)$/.test(name) || name.includes("..")) {
    throw new Error(`refusing to write "${name}"`);
  }
  // Source media is never mutated. The leaf-name rule above still admitted
  // display.mp4, camera.mp4 and the sidecars — an export named after one of
  // them would have replaced the recording with its own rendering.
  // STC-465 review: capture.json (the bundle-identity file, capture-doc.ts)
  // and the library thumbnail (THUMBNAIL_FILE, library-items.ts) are just as
  // load-bearing as anything already in TAKE_FILES — a renderer-supplied
  // export named either one would corrupt the bundle the same way a
  // display.mp4-named export used to. Imported constants, not restated
  // strings, so the two lists cannot drift the way CLAUDE.md already
  // warns about elsewhere in this file.
  if (TAKE_FILES.has(name) || name === "take.json"
      || name === CAPTURE_DOC_FILE || name === THUMBNAIL_FILE) {
    throw new Error(`refusing to overwrite the take's own "${name}"`);
  }

  if (name.endsWith(".json")) {
    const dest = join(openTake, name);
    await writeFile(dest, Buffer.from(bytes));
    return dest;
  }

  const { saveFolder } = readSettings(app.getPath("userData"));
  const root = takesRoot(process.env, saveFolder);
  const id = await ensureCaptureId(openTake, noticeCaptureIdRepair);
  const files = await scanFinishedFilesAt(process.env, saveFolder);
  const matched = files.find((f) => f.id === id)?.file;
  const dest = matched ?? join(root, name);
  // Widened overwrite guard (STC-413): at the top level, the hazard the
  // leaf-name check above guards against is different and worse than inside
  // a bundle. A file already sitting at the DERIVED name whose id is absent
  // or belongs to some OTHER bundle is someone else's capture, or a file the
  // user placed there by hand — silently replacing it would be data loss. A
  // match found above is provably this bundle's own prior export (its id was
  // read, not assumed), so it needs no second check.
  if (!matched && files.some((f) => f.file === dest)) {
    throw new Error(`refusing to overwrite "${name}" — it belongs to a different capture`);
  }
  await writeFile(dest, Buffer.from(bytes));
  libraryChanged();
  return dest;
});

/**
 * The editor's GIF export (STC-615): write a GIF the renderer made into the
 * save folder, beside the exports, and return where it went.
 *
 * It is exactly what `panel:save` does with the panel's GIF (STC-395), by the
 * same rules: named after the take, `-2`/`-3` on a collision and NEVER an
 * overwrite (`savedGifName`, which also counts a `.partial` as taken); written
 * through `.partial` + rename; **untagged** — no capture id, no manifest — and
 * outside `MEDIA_EXTENSIONS`, so the library finds it by its extension
 * (STC-592) and Reclaim never sees it. That is why this is not `export:write`,
 * whose job is the identity-tagged MP4 and whose name rule REPLACES the take's
 * prior export. The renderer sends bytes; the destination is main's.
 */
ipcMain.handle("export:writeGif", async (e, bytes: ArrayBuffer) => {
  const openTake = getOpenTake(e);
  if (!openTake) throw new Error("no take is open");
  const data = Buffer.from(bytes);
  if (!looksLikeGif(data)) throw new Error("refusing to write a file that is not a GIF");
  const { saveFolder } = readSettings(app.getPath("userData"));
  const root = takesRoot(process.env, saveFolder);
  const name = savedGifName(basename(openTake), await readdir(root).catch(() => []));
  const dest = join(root, name);
  const partial = dest + PARTIAL_SUFFIX;
  try {
    await writeFile(partial, data);
    await rename(partial, dest);
  } catch (err) {
    await rm(partial, { force: true }).catch(() => {});
    throw err;
  }
  lastSavedGif = dest;
  libraryChanged();
  return { path: dest, name };
});

/**
 * STC-413: the editor's export path (`app/src/editor.ts:1237`) is a
 * renderer, and `ensureCaptureId` reaches `node:fs` — a browser-typechecked
 * module cannot import it directly, so the id crosses the bridge instead.
 * The take directory comes from the SAME `openTakes` map every other
 * `preview:*` handler reads, so this only ever answers for a window that has
 * actually opened a take.
 */
ipcMain.handle("take:captureId", async (e) => {
  const openTake = getOpenTake(e);
  if (!openTake) throw new Error("no take is open");
  return await ensureCaptureId(openTake, noticeCaptureIdRepair);
});

/**
 * The one way a still leaves the app (STC-293).
 *
 * Every caller reaches disk and pasteboard through here: the preview's frame
 * grab (STC-298, migrated onto this in the same change) and the floating
 * thumbnail's own window (STC-296), each through its own preload but the same
 * handler. The ticket's Note forbids a second implementation, and the way
 * that rule stays true is that there is exactly one handler and it takes
 * composited pixels rather than an encoded image — an encoded image would
 * mean the caller had already chosen a format, which is half the decision
 * this path exists to own.
 *
 * The renderer sends RGBA because it has a canvas and no encoder; the helper
 * encodes because ImageIO is the only thing here that can write HEIC, embed a
 * Display P3 profile, and withhold a capture timestamp.
 */
ipcMain.handle("still:export", async (_e, req: {
  bytes: ArrayBuffer; width: number; height: number; alpha: boolean;
  colorSpace?: string;
  target: ExportTarget;
  options: Partial<ExportOptions>;
  info: { app?: string; title?: string; mode: string };
  /** A take directory, for the "beside the shot" default destination. */
  dir?: string;
}) => {
  if (!sup) throw new Error("supervisor not running");
  const settingsNow = readSettings(app.getPath("userData"));
  const stored = settingsNow.still;

  // What the renderer may decide about this one export, and what only the
  // stored preference decides. In `still-io.ts` rather than inline here: a
  // closure in `ipcMain.handle` is unreachable from any test, and the first
  // version of this pinned the template to the stored one, which renamed
  // every saved frame.
  const options = resolveExportOptions(stored, req.options);

  // The decision point, narrowed by STC-392 (D5). It used to be "every
  // `still:export` call is a keep", which was true while Copy was terminal.
  // The panel now stays open after a Copy so the user can still Save — or
  // Trash — and a Copy that had promoted would leave that Trash deleting
  // something already sitting in the library.
  //
  // `req.target.file` is the predicate, not an action name: this handler is
  // reached by the panel, the main window and the editor alike, and "does
  // this export write a file" is the one question all three can answer.
  // Save As is a file write and so promotes, which is correct — it is a save
  // that asks first, not a different outcome. `dir` is reassigned rather
  // than left as `req.dir` so the reply can hand the renderer its new
  // location.
  let dir = req.dir && insideCaptureRoot(process.env, settingsNow.saveFolder, req.dir)
    ? req.dir : undefined;
  if (dir && req.target.file) {
    try { dir = await promoteIntoLibrary(settingsNow.saveFolder, dir); }
    catch (e) {
      console.error("[still] could not move the shot into the library:", dir, e);
    }
  }

  // A take directory is the only fallback destination that may be named, and
  // it must be inside the recordings root (or, before promotion above ran,
  // the temp root) — the renderer is sandboxed and never gets to point the
  // writer at an arbitrary path. `insideCaptureRoot`, not `startsWith`: this
  // path is handed to the helper, which CREATES directories and writes an
  // image at it. A `..` segment or a sibling folder with the same prefix both
  // pass a prefix test.
  const fallbackDir = dir && insideCaptureRoot(process.env, settingsNow.saveFolder, dir)
    ? dir : undefined;

  // STC-413: the bundle's stable identity, embedded so the finished file can
  // point back to its source bundle after being renamed or moved. Only when
  // there IS a bundle — `fallbackDir` is its (already-promoted, above) path.
  // A caller with no take of its own gets no id: there is nothing in `raw/`
  // for it to identify. Best-effort: a bundle that cannot be tagged (a
  // deleted destination folder, a disk error) should still let the export
  // through — identity is a nicety on top of the file, not a reason to lose
  // the capture the user is trying to save.
  let captureId: string | undefined;
  if (fallbackDir) {
    try { captureId = await ensureCaptureId(fallbackDir, noticeCaptureIdRepair); }
    catch (e) {
      console.error("[still] could not mint a capture id for", fallbackDir, e);
    }
  }

  const still: CompositedStill = {
    bytes: req.bytes,
    width: req.width,
    height: req.height,
    alpha: req.alpha === true,
    colorSpace: colorSpaceFor(req.colorSpace),
  };
  // "Save As…" (STC-296's right-click menu). The renderer asked to choose; it
  // does not get to say WHAT was chosen. Main puts the panel up, and the path
  // that comes back is the privileged `explicitFile` — the same division
  // `still:writeShot` makes, where the renderer names regions and never a
  // document.
  let explicitFile: string | undefined;
  if (req.target.saveAs === true) {
    const parent = BrowserWindow.getFocusedWindow() ?? win;
    const suggested = plannedFileName(options, req.info, { width: req.width, height: req.height });
    const picked = await (parent
      ? dialog.showSaveDialog(parent, { title: "Save Shot", defaultPath: suggested })
      : dialog.showSaveDialog({ title: "Save Shot", defaultPath: suggested }));
    // Cancelling is an answer, not a failure: it must not fall through to a
    // silent save in the destination folder, which is the one outcome someone
    // who opened this dialog has ruled out.
    if (picked.canceled || !picked.filePath) return { ok: false, cancelled: true };
    explicitFile = picked.filePath;
  }

  try {
    const r = await exportStill((params) => sup!.exportStill(params),
                                { still, target: req.target, options, info: req.info,
                                  ...(explicitFile ? { explicitFile } : {}),
                                  ...(fallbackDir ? { fallbackDir } : {}),
                                  ...(captureId ? { captureId } : {}) },
                                // `stored`, never the merged options: the
                                // metadata strip is read from here and is
                                // main's alone. `settingsNow.saveFolder`
                                // (STC-412) is main's alone the same way —
                                // read fresh here rather than from anything
                                // the renderer sent.
                                stored, settingsNow.saveFolder, app.getPath("temp"));
    // Only a save is worth revealing. A copy's file lives in the cache and
    // exists so the pasteboard's URL points somewhere, not for the user.
    if (req.target.file && r.file) lastStillFile = r.file;
    // `dir` only when it moved (STC-393): the renderer holds its own copy for
    // every later call (redact, reveal, discard) and must update it once the
    // shot has a new home, but a caller with no take of its own (the editor's
    // frame grab) never sent one and should not be handed one back.
    return { ok: true, ...r, ...(dir ? { dir } : {}) };
  } catch (e: any) {
    return { ok: false, code: e?.code ?? "export-failed",
             detail: e?.detail ?? String(e?.message ?? e) };
  }
});

/**
 * The save folder, chosen by the user (STC-412 — recordings and stills share
 * one `saveFolder`, replacing `still.destination` and the "beside the shot"
 * default).
 *
 * A folder picker rather than a save panel, deliberately: the ticket's default
 * path out of the app is "no interaction at all", so the place is chosen once
 * and every subsequent export is silent. A save panel per shot would be the
 * interaction the design is trying to remove.
 */
ipcMain.handle("still:chooseDestination", async (e) => {
  // On the window that asked (STC-581: Settings may be open with no library).
  const parent = BrowserWindow.fromWebContents(e.sender);
  if (!parent) throw new Error("no window");
  const current = readSettings(app.getPath("userData")).saveFolder;
  const { canceled, filePaths } = await dialog.showOpenDialog(parent, {
    title: "Where should recordings and shots be saved?",
    properties: ["openDirectory", "createDirectory"],
    ...(current ? { defaultPath: current } : {}),
    buttonLabel: "Choose",
  });
  if (canceled || !filePaths[0]) return { saveFolder: current };
  const saveFolder = filePaths[0];
  writeSettings(app.getPath("userData"), { saveFolder });
  settingsWrittenBy(e.sender);
  return { saveFolder };
});

/**
 * The floating thumbnail's right-click menu (STC-296 follow-up).
 *
 * Built here and popped up here: `buildThumbMenu` decides the contents
 * where a test can read them, and this turns them into the one thing no test
 * can — a real `Menu`. Answers with the chosen id, or `null` when the menu was
 * dismissed, so the renderer performs the action with the same code its own
 * buttons use.
 */
ipcMain.handle("thumbnail:menu", async (e, ctx: ThumbMenuContext) => {
  const owner = BrowserWindow.fromWebContents(e.sender) ?? undefined;
  return await new Promise<ThumbMenuId | null>((resolve) => {
    let answered = false;
    const answer = (id: ThumbMenuId | null) => { if (!answered) { answered = true; resolve(id); } };
    const menu = Menu.buildFromTemplate(buildThumbMenu({
      // A malformed or absent `take` defaults to a fresh shot — the widest
      // set of the four actions — rather than throwing and losing the whole
      // menu over one bad field on a channel only this app's own renderer
      // ever calls.
      take: ctx?.take ?? { kind: "shot", origin: "fresh" },
      busy: ctx?.busy === true,
      copying: ctx?.copying === true,
      converting: ctx?.converting === true,
    }).map((item) => item.type === "separator"
      ? { type: "separator" as const }
      : { label: item.label, enabled: item.enabled !== false, click: () => answer(item.id) }));
    // `callback` fires on dismissal too, and AFTER any click — so a menu closed
    // without a choice still settles the promise. Without it the renderer waits
    // forever on an `await` for a menu that is no longer on screen, which is
    // the unbounded-wait trap this repo keeps re-learning.
    menu.popup({ ...(owner ? { window: owner } : {}), callback: () => answer(null) });
  });
});

/**
 * Write the decorated file a drag-out will hand over (STC-296 follow-up).
 *
 * Goes through the SAME funnel as every other exit, using #98's
 * `explicitFile` exactly as it was built: main names the destination, the
 * renderer never does. The destination is the clipboard cache, for the reason
 * `CLIPBOARD_SUBDIR` exists — someone dragging a shot into Slack did not ask
 * for a copy to accumulate in their shots folder.
 *
 * A separate VERB rather than a flag on `ExportTarget`: a drag is not a save
 * and not a copy, and folding it into either would set `lastStillFile` — so
 * Reveal in Finder would jump to a file the user never asked to keep.
 */
ipcMain.handle("still:dragFile", async (_e, req: {
  bytes: ArrayBuffer; width: number; height: number; alpha: boolean;
  colorSpace?: string;
  options: Partial<ExportOptions>;
  info: { app?: string; title?: string; mode: string };
}) => {
  if (!sup) throw new Error("supervisor not running");
  const settingsNow = readSettings(app.getPath("userData"));
  const stored = settingsNow.still;
  const options = resolveExportOptions(stored, req.options);
  const still: CompositedStill = {
    bytes: req.bytes, width: req.width, height: req.height,
    alpha: req.alpha === true, colorSpace: colorSpaceFor(req.colorSpace),
  };
  const cache = join(app.getPath("temp"), CLIPBOARD_SUBDIR);
  try {
    const r = await exportStill((params) => sup!.exportStill(params), {
      still, target: { file: true, clipboard: false }, options, info: req.info,
      explicitFile: join(cache, plannedFileName(options, req.info, still)),
    }, stored, settingsNow.saveFolder, app.getPath("temp"));
    // Deliberately NOT `lastStillFile`: see the note above.
    return { ok: true, file: r.file };
  } catch (e: any) {
    return { ok: false, code: e?.code ?? "export-failed",
             detail: e?.detail ?? String(e?.message ?? e) };
  }
});

/**
 * Hand the file to the window server (STC-296 follow-up).
 *
 * `startDrag` is reached through pointer events rather than an HTML5
 * `dragstart`, and that is the point: making the card `draggable` would put a
 * native drag in the same pixels as the swipe's pointer gesture, and the two
 * would race for every press. Electron lets `startDrag` be called from
 * anywhere, so the panel stays on one input model and `classifyDrag` remains
 * the only thing deciding what a press means.
 *
 * NOT `NSFilePromiseProvider`, per STC-293: a promise needs a live provider to
 * answer at paste time, the helper has answered and gone idle by then, and a
 * promise nobody answers hands the receiver a ZERO-BYTE file.
 */
ipcMain.on("still:startDrag", (e, file: string) => {
  if (typeof file !== "string" || !existsSync(file)) return;
  // STC-665: the siblings check the capture root; a renderer must not be able
  // to start a drag of an arbitrary file.
  const { saveFolder } = readSettings(app.getPath("userData"));
  if (!insideCaptureRoot(process.env, saveFolder, file)) return;
  // macOS refuses an empty drag icon. Built from the file being dragged, so
  // what the cursor carries is what will land.
  const icon = nativeImage.createFromPath(file).resize({ width: 128 });
  if (icon.isEmpty()) return;
  e.sender.startDrag({ file, icon });
});

/**
 * Show a SHOT's own directory in the Finder.
 *
 * Distinct from `still:reveal`, which shows the last saved file: a thumbnail
 * that has not settled yet has saved nothing, and revealing some earlier
 * shot instead of the one under the pointer would be worse than refusing.
 * `insideTakesRoot` for the same reason every other renderer-named path gets
 * it — a prefix test passes a `..` segment.
 */
ipcMain.handle("still:revealShot", async (_e, dir: string) => {
  const { saveFolder } = readSettings(app.getPath("userData"));
  if (typeof dir !== "string" || !insideCaptureRoot(process.env, saveFolder, dir) || !existsSync(dir)) {
    return false;
  }
  shell.showItemInFolder(dir);
  return true;
});

/**
 * The panel's three take-moving actions (STC-392).
 *
 * Separate from `still:export` on purpose: that handler answers "turn these
 * pixels into a file or a clipboard entry", which the editor and the main
 * window ask too. These three answer "what happens to this TAKE", which only
 * the panel asks — and each of them is reached by up to four different
 * gestures in the panel (a button, the ⌘ keyboard accelerator, the context
 * menu, and for trash a swipe), so a single handler each is what keeps those
 * from drifting.
 *
 * Every one validates the directory against the capture roots before it acts.
 * The renderer names a take; it never hands main a path to act on.
 */
/**
 * A recording's Copy (STC-488): render the take to `copiesRoot`, then put the
 * file on the pasteboard. A finished copy that still exists is reused, so a
 * second Copy is instant. Only a recording comes here; a shot's Copy is still
 * `still:export`.
 */
/** STC-395: the GIF cached per fresh take, and what it was made with. */
const gifCache = new GifCache();

type GifOutcome = { ok: true; path: string; bytes: number; rendered: boolean }
                | { ok: false; cancelled?: true; detail?: string };

/**
 * Start (or reuse) this take's GIF and resolve when it is ready (STC-395).
 * Settings are read once, at the start of a conversion (spec §3), and only a
 * PICK compares them with the cache: `"pick"` is the GIF button, which makes
 * a GIF with today's settings (reusing one only if it was made with them).
 * `"use"` is Copy and Save, which take the GIF the panel is showing — any
 * cached one, whatever it was made with — so changing a setting while a GIF
 * is ready never turns a Copy into a hidden re-render the panel cannot show.
 * Progress goes out on `thumb:copyProgress`, the channel the panel already
 * listens on.
 *
 * Only the caller that STARTED the job (`gifCache.begin`) records it in the
 * cache. A caller that arrives while a GIF job is live — Copy or Save pressed
 * mid-conversion — joins it through `startCopyRender`'s duplicate path, gets
 * that job's outcome, and settles nothing. `panel:cancelGif` forgets the take
 * (bumping its generation), so a cancelled job finishing late cannot claim
 * the cache, and a start still QUEUED behind an older job's cleanup asks
 * `stillWanted` before it renders anything. `rendered` is true whenever this
 * caller WAITED on a render (started or joined), which is what Copy's
 * clipboard courtesy asks.
 */
async function ensureGif(dir: string, panel: Electron.WebContents, mode: "pick" | "use"): Promise<GifOutcome> {
  const settings = readSettings(app.getPath("userData")).gif;
  const hit = gifCache.lookup(dir, mode === "pick" ? settings : "any");
  if (hit && existsSync(hit.path)) return { ok: true, path: hit.path, bytes: hit.bytes, rendered: false };
  const running = copyRenderFormat(dir);
  // STC-495: a live mp4 render is the background copy (or a Copy waiting on
  // it); a GIF pick supersedes it and Copy re-renders on demand if the person
  // flips back to Video.
  if (running === "mp4") await cancelCopyRender(dir);
  const out = gifCopyPathFor(process.env, dir);
  const gen = running === "gif" ? undefined : gifCache.begin(dir);
  const r = await startCopyRender({
    takeDir: dir, outPath: out, dist: here, rendererDir: join(here, "..", "renderer"),
    format: "gif", gif: settings,
    delayMs: Number(process.env.STC_COPY_RENDER_DELAY_MS) || undefined,
    grant: (id, d) => openTakes.set(id, d),
    revoke: (id) => openTakes.delete(id),
    onProgress: (done, total) => { if (!panel.isDestroyed()) panel.send("thumb:copyProgress", done, total); },
    // A joiner (gen undefined) is answered by the live job and never reaches this.
    stillWanted: () => gen === undefined || gifCache.isCurrent(dir, gen),
  });
  if (!r.ok) return r.cancelled ? { ok: false, cancelled: true } : { ok: false, detail: r.detail };
  let bytes: number;
  try { bytes = (await stat(out)).size; }
  catch (err: any) { return { ok: false, detail: `the GIF went missing: ${String(err?.message ?? err)}` }; }
  if (gen !== undefined) gifCache.settle(dir, gen, { path: out, settings, bytes });
  return { ok: true, path: out, bytes, rendered: true };
}

ipcMain.handle("panel:gif", async (e, dir: string) => {
  if (typeof dir !== "string" || !insideTempTakesRoot(process.env, dir) || takeFor(dir)?.kind !== "recording") {
    return { ok: false, detail: "not a recording on a panel" };
  }
  const r = await ensureGif(dir, e.sender, "pick");
  return r.ok ? { ok: true, bytes: r.bytes } : r;
});

/**
 * STC-395: flipping back to Video mid-conversion. ALWAYS forgets the take's
 * GIF, even when no GIF job is live: a GIF pick whose start is still queued
 * behind a cancelled job's cleanup has no live job yet, and the forget is
 * what makes that queued start give up (`stillWanted`). Cancels only a live
 * GIF job — never an mp4 Copy's render.
 */
ipcMain.handle("panel:cancelGif", async (_e, dir: string) => {
  if (typeof dir !== "string") return;
  gifCache.forget(dir);
  if (copyRenderFormat(dir) === "gif") await cancelCopyRender(dir);
});

/**
 * STC-495: a fresh recording's copy renders in the background from the moment
 * its panel appears, so Copy is usually a cache hit. The job is the ordinary
 * `startCopyRender` one (same file, same `.partial` + rename, same cancel by
 * Trash/dismiss/quit); only its progress differs: nobody is listening until
 * Copy is pressed, so progress goes to `copySinks[dir]`, which
 * `panel:copyRecording` sets to the panel that is waiting. Failure is logged
 * and not shown: Copy then renders again on demand, as STC-488 always did.
 */
const copySinks = new Map<string, Electron.WebContents>();
function startBackgroundCopy(dir: string): void {
  const out = copyPathFor(process.env, dir);
  if (existsSync(out) || copyRenderInFlight(dir)) return;
  void startCopyRender({
    takeDir: dir, outPath: out, dist: here, rendererDir: join(here, "..", "renderer"),
    delayMs: Number(process.env.STC_COPY_RENDER_DELAY_MS) || undefined,
    grant: (id, d) => openTakes.set(id, d),
    revoke: (id) => openTakes.delete(id),
    onProgress: (done, total) => {
      const sink = copySinks.get(dir);
      if (sink && !sink.isDestroyed()) sink.send("thumb:copyProgress", done, total);
    },
  }).then((r) => {
    if (!r.ok && !r.cancelled) console.error("[copy] background render failed:", dir, r.detail);
  });
}

/**
 * The pasteboard's change count, or undefined when it cannot be read. One
 * reader for the panel's Copy (the editor's, STC-616, writes without the
 * courtesy this feeds).
 */
async function pasteboardChangeCount(helper: NonNullable<typeof sup>): Promise<number | undefined> {
  try {
    const n = Number((await helper.pasteboardFiles()).changeCount);
    return Number.isFinite(n) ? n : undefined;
  } catch { return undefined; }
}

ipcMain.handle("panel:copyRecording", async (e, dir: string, format: unknown) => {
  if (typeof dir !== "string" || !insideTempTakesRoot(process.env, dir) || takeFor(dir)?.kind !== "recording") {
    return { ok: false, detail: "not a recording on a panel" };
  }
  const helper = sup;   // captured: the render below is long and `sup` can go away under it
  if (!helper) return { ok: false, detail: "the helper is not running" };
  // A render takes long enough for the person to copy something else. The
  // clipboard's changeCount is read before it and after it; a courtesy, not a
  // gate: if it cannot be read (the client rejects on an error reply), write.
  const readChangeCount = (): Promise<number | undefined> => pasteboardChangeCount(helper);
  let out: string;
  let changeBefore: number | undefined;
  let rendered = false;
  if (format === "gif") {
    // STC-395: the GIF the panel is showing (or the one still converting —
    // this waits for it). Read before, so a render this caller waited on
    // keeps the same courtesy the mp4 path has.
    changeBefore = await readChangeCount();
    const g = await ensureGif(dir, e.sender, "use");
    if (!g.ok) return g.cancelled ? { ok: false, cancelled: true } : { ok: false, detail: g.detail };
    out = g.path;
    rendered = g.rendered;
  } else {
    out = copyPathFor(process.env, dir);
  }
  if (format !== "gif" && !existsSync(out)) {
    rendered = true;
    changeBefore = await readChangeCount();
    const panel = e.sender;
    copySinks.set(dir, panel);
    // Joins the background render when one is live (`startCopyRender`'s
    // duplicate path); otherwise starts one. Either way this caller waits.
    const r = await startCopyRender({
      takeDir: dir, outPath: out, dist: here, rendererDir: join(here, "..", "renderer"),
      delayMs: Number(process.env.STC_COPY_RENDER_DELAY_MS) || undefined,
      grant: (id, d) => openTakes.set(id, d),
      revoke: (id) => openTakes.delete(id),
      onProgress: (done, total) => {
        if (!panel.isDestroyed()) panel.send("thumb:copyProgress", done, total);
      },
    }).finally(() => { if (copySinks.get(dir) === panel) copySinks.delete(dir); });
    if (!r.ok) return r.cancelled ? { ok: false, cancelled: true } : { ok: false, detail: r.detail };
  }
  // A queued start can outlive a cancel; a gone panel gets no pasteboard write.
  if (takeFor(dir)?.kind !== "recording") return { ok: false, cancelled: true };
  if (rendered && changeBefore !== undefined) {
    const after = await readChangeCount();
    // Moved: something newer is on the clipboard. Keep the file; the next Copy
    // is a cache hit and writes at once.
    if (after !== undefined && after !== changeBefore) return { ok: false, ready: true };
  }
  try {
    // HelperClient.request REJECTS with a HelperError on an error reply.
    await helper.copyFile(out);
  } catch (err: any) {
    return { ok: false, detail: String(err?.detail ?? err?.code ?? err?.message ?? err) };
  }
  return { ok: true };
});

/**
 * The editor's Copy (STC-616): render the open take with its SAVED project
 * (trim, framing, size, levels; the renderer persists before it asks), then
 * put the file on the pasteboard. The same `startCopyRender` job and the same
 * `copy-file` as the panel's Copy, and nothing else of the panel's:
 *
 * - No cache. The panel's `<leaf>.mp4` is a cache key for an UNEDITED take;
 *   this file is a function of the project, so every Copy renders and replaces
 *   `<leaf>-edit.mp4` (`editCopyPathFor`). The 24 h purge and its clipboard
 *   exemption cover it unchanged: they list the folder.
 * - The project's own output size (`size: "project"`), not the panel's embed
 *   width: the Size row above the Destination group is a setting of this copy.
 * - No clipboard courtesy. The panel writes nothing over what the person
 *   copied meanwhile, because a panel can be forgotten. The editor is the
 *   window they are sitting in, with a progress bar and a Cancel, so pressing
 *   Copy asks to end up with THIS on the clipboard.
 * - Not locked by `lockedWhileCopying`: that is the panel's Save/Edit/Trash
 *   rule. The editor disables its own Export and Copy against each other.
 * - Cancelled with the take: `cancelCopyRender` is keyed by directory, and the
 *   editor's Cancel, a closed take or window, and a Trash of the take all end
 *   the job and delete its partial.
 *
 * The take is `getOpenTake(e)` (set by `preview:open`, inside the library
 * root), never a path the renderer names.
 */
ipcMain.handle("editor:copy", async (e, type: unknown, rate: unknown, quality: unknown) => {
  const dir = getOpenTake(e);
  if (!dir) return { ok: false, detail: "no take is open" };
  const helper = sup;   // captured: the render below is long and `sup` can go away under it
  if (!helper) return { ok: false, detail: "the helper is not running" };
  const sender = e.sender;
  // STC-615: Copy follows the editor's Type. A GIF is the same render job in
  // its other format, with the app's GIF settings read once, at its start.
  const gif = cleanExportType(type) === "gif";
  const r = await startCopyRender({
    takeDir: dir,
    outPath: gif ? editGifCopyPathFor(process.env, dir) : editCopyPathFor(process.env, dir),
    size: "project",
    // STC-614, STC-613: an mp4 Copy follows the editor's Frame rate and Quality too; a GIF has its own.
    ...(gif
      ? { format: "gif" as const, gif: readSettings(app.getPath("userData")).gif }
      : { rate: cleanExportRate(rate), quality: cleanExportQuality(quality) }),
    dist: here, rendererDir: join(here, "..", "renderer"),
    delayMs: Number(process.env.STC_COPY_RENDER_DELAY_MS) || undefined,
    grant: (id, d) => openTakes.set(id, d),
    revoke: (id) => openTakes.delete(id),
    onProgress: (done, total) => {
      if (!sender.isDestroyed()) sender.send("editor:copyProgress", done, total);
    },
  });
  if (!r.ok) return r.cancelled ? { ok: false, cancelled: true } : { ok: false, detail: r.detail };
  // The take can be closed or Trashed between the render's last byte and here;
  // a gone editor gets no pasteboard write.
  if (sender.isDestroyed() || getOpenTake(e) !== dir) return { ok: false, cancelled: true };
  try {
    // HelperClient.request REJECTS with a HelperError on an error reply.
    await helper.copyFile(r.path);
  } catch (err: any) {
    return { ok: false, detail: String(err?.detail ?? err?.code ?? err?.message ?? err) };
  }
  return { ok: true };
});

ipcMain.handle("editor:cancelCopy", async (e) => {
  const dir = getOpenTake(e);
  if (dir) await cancelCopyRender(dir);
});

/**
 * Save (STC-392), and in GIF mode (STC-395) Save keeps the take AND writes
 * its GIF beside it in the save folder. The GIF must be READY before the
 * promote — `ensureGif` is the wait, and a cancel or failure saves nothing.
 * Once the take is promoted it stays kept: a GIF write that fails after that
 * point is reported (`gifError` and a toast), never undone by un-saving.
 */
ipcMain.handle("panel:save", async (e, dir: string, format: unknown) => {
  const { saveFolder } = readSettings(app.getPath("userData"));
  if (typeof dir !== "string" || !insideCaptureRoot(process.env, saveFolder, dir)) {
    return { ok: false, detail: "not a take this app wrote" };
  }
  const wantGif = format === "gif";
  // STC-495: Save is never locked by a copy render. The render reads the
  // take's folder, which the promote below moves, so it is cancelled first;
  // the panel closes on Save, so nothing is left waiting for that copy.
  if (!wantGif) await cancelCopyRender(dir);
  let gif: { path: string } | undefined;
  if (wantGif) {
    if (!insideTempTakesRoot(process.env, dir) || takeFor(dir)?.kind !== "recording") {
      return { ok: false, detail: "a GIF is saved only from a fresh recording" };
    }
    const g = await ensureGif(dir, e.sender, "use");
    if (!g.ok) {
      return { ok: false, detail: g.cancelled ? "the GIF was cancelled" : `the GIF could not be made: ${g.detail}` };
    }
    // A cache hit never looked at the render table, and the promote below
    // must not move a take out from under ANY live render (a job started
    // while we waited): cancelled, as in video mode.
    await cancelCopyRender(dir);
    gif = { path: g.path };
  }
  try {
    // Asked, not assumed: `promotes("save")` is `panel-actions.ts`'s own
    // answer, not a second place this handler decides "save promotes" for
    // itself. If that predicate ever disagreed with what this does, the two
    // copies of "save promotes" this repo has already paid for five ways
    // (CLAUDE.md) would be back, just split across a renderer file and this
    // one instead of two renderer files.
    const promoted = promotes("save") ? await promoteIntoLibrary(saveFolder, dir) : dir;
    let gifError: string | undefined;
    if (gif) {
      // Through `.partial` + rename, like every other file this app writes
      // where a reader might look; `savedGifName` counts a `.partial` as taken.
      let partial: string | undefined;
      try {
        const root = takesRoot(process.env, saveFolder);
        const name = savedGifName(basename(promoted), await readdir(root).catch(() => []));
        const dest = join(root, name);
        partial = dest + PARTIAL_SUFFIX;
        await copyFile(gif.path, partial);
        await rename(partial, dest);
        partial = undefined;
        lastSavedGif = dest;
        // The promotion above already rescanned, before this GIF existed.
        libraryChanged();
        showNotice({ title: "Saved GIF", tone: "success", body: name, action: { id: "reveal-saved-gif", label: "Show in Finder" } });
      } catch (err: any) {
        gifError = String(err?.message ?? err);
        if (partial) await rm(partial, { force: true }).catch(() => {});
        showNotice({ title: "Saved the take", body: `The GIF couldn't be written: ${gifError}` });
      }
      // The take has moved; its old key names nothing now.
      gifCache.forget(dir);
    }
    dismissThumbnail(dir);
    return { ok: true, dir: promoted, ...(gifError ? { gifError } : {}) };
  } catch (err: any) {
    return { ok: false, detail: String(err?.message ?? err) };
  }
});

/**
 * Edit promotes first, and not as a convenience: both editors refuse any
 * path outside the recordings root, so a take in temp storage cannot be
 * opened at all. Which editor opens depends on what this panel is showing —
 * `takeFor(dir)?.kind`, the same source `panel:trash` already reads `origin`
 * from (STC-392 review, I7), never re-derived from the path a second way. A
 * recording opens `editor.ts` (preview, trim, export, share); its own Save is
 * about the EXPORT — the ticket's "you may only be trimming" — not about
 * whether the take is kept, which is what this promote settles. A shot opens
 * `still-editor-window.ts` (STC-300), whose only job today is the redaction
 * tool that used to live in this panel.
 */
ipcMain.handle("panel:edit", async (_e, dir: string) => {
  const { saveFolder } = readSettings(app.getPath("userData"));
  if (typeof dir !== "string" || !insideCaptureRoot(process.env, saveFolder, dir)) {
    return { ok: false, detail: "not a take this app wrote" };
  }
  // STC-495: Edit is never locked by the background copy; it ends it, because
  // the promote below moves the folder the render is reading. A GIF job still
  // blocks Edit (`lockedWhileConverting`).
  if (copyRenderFormat(dir) === "gif") return { ok: false, detail: "a copy is still rendering" };
  await cancelCopyRender(dir);
  try {
    // Same reasoning as `panel:save` above: `promotes("edit")` is asked, not
    // hardcoded — this handler has no opinion of its own about whether Edit
    // promotes.
    const kind = takeFor(dir)?.kind ?? "shot";
    const opened = promotes("edit") ? await promoteIntoLibrary(saveFolder, dir) : dir;
    if (kind === "shot") {
      editStill(opened);
    } else {
      openEditor({ dir: opened, name: basename(opened),
                   dist: here, rendererDir: join(here, "..", "renderer") });
    }
    dismissThumbnail(dir);
    return { ok: true };
  } catch (e: any) {
    return { ok: false, detail: String(e?.message ?? e) };
  }
});

/**
 * STC-488: delete copies older than 24 h, except the one on the clipboard.
 * The clipboard is asked ONCE, here. If it can't be read (the client rejects
 * on an error reply), the round is skipped (`purgeDecision`'s undefined): a
 * file that might be on the clipboard is worth one more hour on disk. Only
 * ever deletes bare names `purgeDecision` returns, joined to `copiesRoot`. A
 * reused copy keeps its original mtime, so the 24 h clock runs from the
 * render, not from the last Copy.
 */
async function purgeCopies(): Promise<void> {
  const root = copiesRoot(process.env);
  let names: string[];
  try { names = await readdir(root); } catch { return; }
  let onClipboard: Set<string> | undefined;
  try {
    const line = await sup?.pasteboardFiles();
    const paths = line?.paths;
    if (Array.isArray(paths)) onClipboard = new Set(paths.map(String));
  } catch { /* undefined: skip this round */ }
  const entries: Array<{ name: string; mtimeMs: number }> = [];
  for (const name of names) {
    try { entries.push({ name, mtimeMs: (await stat(join(root, name))).mtimeMs }); } catch { /* gone */ }
  }
  for (const name of purgeDecision(entries, Date.now(), onClipboard, root)) {
    await rm(join(root, name), { force: true }).catch((e) => {
      console.error("[copy-purge] could not delete:", name, e);
    });
  }
}

/**
 * Close the panel without deciding anything (STC-412) — the take is
 * untouched: still in temp storage if it was fresh, still in the library if
 * it was re-opened. Governed entirely by STC-393's existing purge and
 * crash-recovery, the same as ignoring the panel always was before
 * STC-392 removed the timeout that used to do this automatically.
 */
ipcMain.handle("panel:dismiss", async (_e, dir: string) => {
  const { saveFolder } = readSettings(app.getPath("userData"));
  if (typeof dir !== "string" || !insideCaptureRoot(process.env, saveFolder, dir)) {
    return { ok: false, detail: "not a take this app wrote" };
  }
  // STC-488: closing the panel ends any render of its Copy. Nobody is
  // waiting for it any more.
  // The panel goes first: it need not wait out a large write's cleanup.
  dismissThumbnail(dir);
  gifCache.forget(dir);   // STC-395: a late GIF finish cannot claim the cache
  await cancelCopyRender(dir);
  return { ok: true };
});

/**
 * Throw a take away (STC-296's right-click Delete, and now the ✕ button, the
 * ⌘⌫ key and the swipe).
 *
 * Two styles, decided by `trashStyle(origin)` (`panel-actions.ts`, D1) —
 * never a second opinion here about which take gets which: a take re-opened
 * from the library is already kept, so deleting it is destroying something
 * the user chose and gets `trashWithConfirmation`'s modal, the same one
 * `take:delete` uses. A fresh capture still in temp storage gets the timed
 * undo (STC-392 Task 6, `pending-trash.ts`): nothing is trashed yet. The ✕
 * PROMISES to, closes the panel, and puts up a toast; the promise is kept by
 * the sweep in `app.whenReady()` once `UNDO_WINDOW_MS` elapses, or broken by
 * `panel:undoTrash` before then. `shell.trashItem` has no inverse, so this is
 * the only version of "undo" that does not lie about what the filesystem can
 * do — see `pending-trash.ts`'s module doc for the whole reasoning.
 */
ipcMain.handle("panel:trash", async (_e, dir: string) => {
  const { saveFolder, thumbnail } = readSettings(app.getPath("userData"));
  if (typeof dir !== "string" || !insideCaptureRoot(process.env, saveFolder, dir)) {
    return { ok: false, detail: "not a take this app wrote" };
  }
  // The panel's OWN `take.origin` (STC-392 review, I7) — not re-derived from
  // the path a second time. The path-based answer is kept only as a
  // fallback for the case no panel is open for this dir, which should never
  // happen in practice (this handler is always reached from that panel's own
  // renderer) but must still answer something rather than throw.
  const origin = takeFor(dir)?.origin
    ?? (insideTempTakesRoot(process.env, dir) ? "fresh" : "library");
  if (trashStyle(origin) === "confirm") {
    const r = await trashWithConfirmation([{ path: dir, label: "this take", plural: false }]);
    // STC-488: only once the Trash went through; a declined confirmation
    // leaves the render running. UNREACHABLE today: every recording panel is
    // origin "fresh" and `panel:copyRecording` requires the temp root, so no
    // render exists on a "confirm"-style take. If that ever changes, the
    // cancel belongs BEFORE `trashOne`, not after it.
    if (r.ok) { gifCache.forget(dir); await cancelCopyRender(dir); }
    return r;
  }

  // STC-488: a Trash cancels a running Copy render, once the Trash is decided.
  // STC-395: and forgets the take's GIF, so a late finish cannot claim the cache.
  gifCache.forget(dir);
  await cancelCopyRender(dir);
  if (!existsSync(dir)) { dismissThumbnail(dir); return { ok: true }; }
  pendingTrash.promise(dir);
  dismissThumbnail(dir);
  showUndoToast({
    dir, corner: thumbnail.corner,
    dist: here, rendererDir: join(here, "..", "renderer"),
  });
  return { ok: true };
});

/**
 * Break a promise `panel:trash` made, and bring the panel back.
 *
 * `false` when there was nothing to take back — `PendingTrash.undo` already
 * refuses a take that was never promised or has already been committed, so a
 * stale toast (or a doubled click) cannot reopen a panel for a take already
 * in the Trash. On success the panel is re-presented from the STORED shot
 * document, exactly like `still:reopen`/crash recovery — nothing was ever
 * moved, so the take is still sitting in temp storage under `dir`.
 */
ipcMain.handle("panel:undoTrash", async (_e, dir: string) => {
  const { saveFolder } = readSettings(app.getPath("userData"));
  if (typeof dir !== "string" || !insideCaptureRoot(process.env, saveFolder, dir)) return false;
  if (!pendingTrash.undo(dir)) return false;
  hideToast();
  try {
    // Branch on what is IN the directory: `takeFor(dir)` is already gone once
    // a panel is closed, and this handler re-presents exactly that panel.
    if (existsSync(join(dir, "anchors.json"))) {
      await presentRecordingPanel(dir, "fresh");
      return true;
    }
    const shot = JSON.parse(await readFile(join(dir, "shot.json"), "utf8"));
    const { thumbnail } = readSettings(app.getPath("userData"));
    presentThumbnail({
      dir, shot, corner: thumbnail.corner,
      // A promise only ever exists for a take Save/Save-All could otherwise
      // resurrect (`trashStyle` above), which is exactly `origin: "fresh"` —
      // an undone deletion is nothing more than the panel it was closed from,
      // reopened.
      take: { kind: "shot", origin: "fresh" },
      dist: here, rendererDir: join(here, "..", "renderer"),
    });
  } catch (e) {
    console.error("[trash] could not re-present after undo:", dir, e);
  }
  return true;
});

/** Show the last SAVED still in the Finder. Takes no path — see `lastStillFile`. */
ipcMain.handle("still:reveal", async () => {
  if (!lastStillFile) return false;
  shell.showItemInFolder(lastStillFile);
  return true;
});

/**
 * The captured frame's bytes, for the still panel to decorate.
 *
 * Guarded exactly like `preview:read`: a leaf name inside a directory the main
 * process is willing to name, never a path the renderer chose. The stills the
 * renderer may open are the ones under the recordings root, which is the only
 * place `still:capture` ever writes.
 */
ipcMain.handle("still:frame", async (_e, dir: string, name: string) => {
  const { saveFolder } = readSettings(app.getPath("userData"));
  if (!insideCaptureRoot(process.env, saveFolder, dir)) {
    throw new Error("refusing to read a path outside the recordings folder");
  }
  if (!stillFrameNameAllowed(name)) {
    throw new Error(`refusing to read "${name}"`);
  }
  const buf = await readFile(join(dir, name));
  return buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
});

/**
 * Store this shot's redaction regions (STC-297) and decoration mode
 * (STC-392 review, I2), so they survive the panel and the app.
 *
 * The renderer sends REGIONS and a MODE, never a document. That is the whole
 * shape of this handler: `shot.json` IS the still — the description is the
 * artefact and the pixels are derived (shot.ts's header) — so letting a
 * sandboxed renderer hand over a replacement document would let it rewrite
 * the display, the crop, the frame's filename and the capture time of a file
 * the app then treats as authoritative. Instead the stored document is read,
 * only the fields the panel is allowed to change are replaced, and the
 * result goes back through `parseShot` before anything is written — so a
 * region the schema would refuse cannot reach the disk, and neither can a
 * document this process did not already have.
 *
 * Widening this channel to carry `mode` alongside `redactions` is still safe
 * under that rule, and it is why the mode never rode along before: `mode` is
 * a closed, low-risk enum — `parseShot` already refuses anything not in
 * `DECORATION_MODES` (and refuses a `WINDOW_MODES` value on a shot that
 * cannot carry it), the same way it already refuses a malformed redaction —
 * so it costs the handler nothing more than the redactions already spend to
 * keep "the renderer may change a shot's decoration and nothing else about
 * it" true. `mode` is optional on the wire (`undefined` keeps the stored
 * value) so a redaction-only call — the undo button, a drawn box — need not
 * repeat a mode nothing about it changed.
 *
 * The write is not atomic and deliberately is not: the alternative is a temp
 * file plus a rename in the take directory, and a half-written `shot.json`
 * from a crash mid-write costs the DECORATION, never the capture — `frame.png`
 * is untouched here and is what the shot actually is.
 *
 * `look` (STC-599, the still editor's background picker) widens the channel
 * once more by the same argument: it names exactly `mode`, `background` and
 * `shadow` (`parseLookWrite` refuses any other key), and the merged result
 * still goes through `parseShot`, which judges the colours, the shadow and
 * whether the mode fits the shot. A `null` deletes the key, which is how Clean
 * replaces Dark's explicit fill instead of being overridden by it. When given,
 * `look.mode` is the mode and the separate `mode` argument is not consulted.
 */
ipcMain.handle("still:writeShot", async (_e, dir: string, redactions: unknown, mode: unknown, look?: unknown, remember?: unknown) => {
  const { saveFolder } = readSettings(app.getPath("userData"));
  if (!insideCaptureRoot(process.env, saveFolder, dir)) {
    throw new Error("refusing to write a path outside the recordings folder");
  }
  if (remember !== undefined && typeof remember !== "boolean") throw new Error("remember must be a boolean");
  const write = look === undefined ? undefined : parseLookWrite(look);
  // `rewriteShot` (shot-write.ts) is the merge, the `parseShot` check, the
  // version rule and the thumbnail drop, shared with a fresh capture's look.
  const next = await rewriteShot(dir, (stored) => ({
    ...(write === undefined ? stored.decoration : applyLook(stored.decoration, write)),
    redactions,
    ...(write === undefined && mode !== undefined ? { mode } : {}),
  } as Decoration));
  noteStillEdited();
  // STC-628: the last Capture-backgrounds swatch picked here is what the next
  // "Capture background" window shot wears. Main's alone, like
  // `capturePrimed`: `recorder:setSettings` strips it (`stripMainOnly`), so
  // this write, after `parseShot` accepted the look, is its only way in.
  // `remember: false` is the editor's own fallback write (a wallpaper that
  // could not be read): the user never picked that Clean. A settings failure
  // must not reject the IPC, since shot.json has changed already.
  if (write !== undefined && remember !== false && isRememberedBackground(write)) {
    try {
      writeSettings(app.getPath("userData"), { lastBackgroundLook: write });
    } catch (e) {
      console.log("[settings] could not remember the background look:", e);
    }
  }
  return { ok: true, redactions: next.decoration.redactions.length };
});

/**
 * The wallpaper as it is NOW, for the still editor's Wallpaper swatch on a shot
 * that has no wallpaper file (STC-628). Read from the display named in the
 * shot's own `display`, by the helper's `wallpaper` verb, into the shot's
 * folder as `WALLPAPER_FILE`; the editor then loads it through `still:frame`
 * and writes the look through `still:writeShot` like any other swatch.
 *
 * Never rejects for a wallpaper that cannot be read: the answer is the same
 * fallback line a fresh capture's panel shows, for the editor to say.
 */
ipcMain.handle("still:fetchWallpaper", async (_e, dir: string) => {
  const { saveFolder } = readSettings(app.getPath("userData"));
  if (typeof dir !== "string" || !insideCaptureRoot(process.env, saveFolder, dir)) {
    throw new Error("refusing to write a path outside the recordings folder");
  }
  return ensureWallpaper(sup && ((d, id, f) => sup!.wallpaper(d, id, f)), dir, async () =>
    parseShot(JSON.parse(await readFile(join(dir, "shot.json"), "utf8"))).display.id, WALLPAPER_NOTICE);
});

/**
 * The editor's Wallpaper swatch (STC-626): the take's own picture, or the
 * desktop as it is now, read from the display the take recorded.
 */
ipcMain.handle("editor:fetchWallpaper", async (e) => {
  const dir = getOpenTake(e);
  if (!dir) throw new Error("no take is open");
  return ensureWallpaper(sup && ((d, id, f) => sup!.wallpaper(d, id, f)), dir, async () =>
    JSON.parse(await readFile(join(dir, "anchors.json"), "utf8")).display.id, WALLPAPER_TAKE_NOTICE);
});

ipcMain.handle("preview:read", async (e, name: string) => {
  const openTake = getOpenTake(e);
  if (!openTake) throw new Error("no take is open");
  if (!TAKE_FILES.has(name)) throw new Error(`refusing to read "${name}"`);
  const buf = await readFile(join(openTake, name));
  return buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
});

// STC-525: the files a take may legitimately lack. null, not a throw, so the
// absence is not logged as a handler error. Everything else uses preview:read.
ipcMain.handle("preview:readOptional", async (e, name: string) => {
  const openTake = getOpenTake(e);
  if (!openTake) throw new Error("no take is open");
  if (!TAKE_FILES.has(name)) throw new Error(`refusing to read "${name}"`);
  return readOptionalTakeFile(openTake, name);
});

ipcMain.handle("preview:size", async (e, name: string) => {
  const openTake = getOpenTake(e);
  if (!openTake) throw new Error("no take is open");
  if (!TAKE_FILES.has(name)) throw new Error(`refusing to stat "${name}"`);
  return (await stat(join(openTake, name))).size;
});

/**
 * One slice of a take file.
 *
 * Reading a whole recording in a single IPC message means the buffer exists
 * twice at once — measured at ~949 MB of renderer heap for a 458 MB take — and
 * that peak, not the transfer (835 ms, fast), is what limits how long a take
 * can be. Slices land directly in a destination the renderer allocated once.
 */
/** Ceiling on one `preview:chunk` read — far above a 4K keyframe group. */
const PREVIEW_CHUNK_MAX_BYTES = 256 * 1024 * 1024;

ipcMain.handle("preview:chunk", async (e, name: string, offset: number, length: number) => {
  const openTake = getOpenTake(e);
  if (!openTake) throw new Error("no take is open");
  if (!TAKE_FILES.has(name)) throw new Error(`refusing to read "${name}"`);
  if (!Number.isInteger(offset) || offset < 0 || !Number.isInteger(length) || length <= 0) {
    throw new Error("bad chunk range");
  }
  // STC-665: a chunk is one keyframe group; refuse a length that would make
  // Buffer.allocUnsafe a memory bomb.
  if (length > PREVIEW_CHUNK_MAX_BYTES) throw new Error("chunk too large");
  const fh = await open(join(openTake, name), "r");
  try {
    const buf = Buffer.allocUnsafe(length);
    const { bytesRead } = await fh.read(buf, 0, length, offset);
    return buf.buffer.slice(buf.byteOffset, buf.byteOffset + bytesRead);
  } finally {
    await fh.close();
  }
});

/**
 * Share (STC-242) — the last step of the loop, and the smallest.
 *
 * Three handlers, and between them they are the whole feature: choose the
 * folder in the site repo once, copy the exported MP4 into it under a stable
 * name, and reveal it so the person can see what landed. No upload, no auth,
 * no third-party service — the ticket cut all of that once the destination was
 * decided, and what is left is a file copy that a `git push` in the other repo
 * turns into a published video.
 *
 * Every decision is in `share.ts`; these do the I/O and decide nothing.
 */
ipcMain.handle("share:chooseDestination", async (e) => {
  // On the window that asked (STC-581: Settings may be open with no library).
  const parent = BrowserWindow.fromWebContents(e.sender);
  if (!parent) throw new Error("no window");
  const current = readSettings(app.getPath("userData")).share.destination;
  const { canceled, filePaths } = await dialog.showOpenDialog(parent, {
    title: "Which folder in the site repo holds the video?",
    properties: ["openDirectory", "createDirectory"],
    ...(current ? { defaultPath: current } : {}),
    buttonLabel: "Choose",
  });
  if (canceled || !filePaths[0]) return { destination: current };
  const destination = filePaths[0];
  const stored = readSettings(app.getPath("userData"));
  writeSettings(app.getPath("userData"), { share: { ...stored.share, destination } });
  settingsWrittenBy(e.sender);
  return { destination };
});

/**
 * Copy the open take's export into the site folder.
 *
 * **It replaces what is there, and that is the point rather than a hazard
 * overlooked.** The published name comes from the slug, not the take, so the
 * page can embed a fixed path and a re-recorded demo re-publishes over itself
 * — see `DEFAULT_SLUG`. What is owed in exchange is honesty about it: the
 * result says `replaced` when a file was already there, so the UI reports
 * "Replaced" rather than "Wrote" and nobody discovers afterwards that a
 * previous video is gone. It is checked BEFORE the copy, because after it the
 * answer is always yes.
 *
 * No modal confirmation. The destination was chosen by hand, the name comes
 * from a slug the user typed, and replacing that exact file is the entire
 * intended operation — a dialog on every republish would be friction charged
 * for doing what was asked.
 */
/**
 * The slug this take publishes under — its own `project.json` if it has
 * written one, else `autoSlug(takeName)` (STC-444 slice 3).
 *
 * A raw read, not `parseProject`: this handler only ever needs the one
 * field, and `parseProject` wants width/height/durationNs this call has no
 * reason to compute. Permissive on purpose — an unreadable or pre-slice-3
 * `project.json` is exactly the "never written one yet" case, not an error.
 */
async function readProjectSlug(dir: string, takeName: string): Promise<string> {
  try {
    const doc = JSON.parse(await readFile(join(dir, "project.json"), "utf8"));
    if (typeof doc?.slug === "string" && doc.slug) return doc.slug;
  } catch { /* no project.json, or not readable — fall through */ }
  return autoSlug(takeName);
}

/**
 * The last file this process actually published, for `share:reveal` below —
 * never a renderer-supplied path (see that handler's own comment). `null`
 * until the first successful publish of THIS session; deliberately not
 * persisted, since a remembered path from a previous launch could point at
 * a file since moved or deleted with nobody the wiser.
 */
let lastPublishedFile: string | null = null;

ipcMain.handle("share:publish", async (e): Promise<{
  ok: boolean; plan: PublishPlan["kind"]; message?: string;
  file?: string; name?: string; replaced?: boolean; snippet?: string;
}> => {
  const openTake = getOpenTake(e);
  if (!openTake) throw new Error("no take is open");
  const { share, saveFolder } = readSettings(app.getPath("userData"));
  const takeName = basename(openTake);
  // STC-413: resolved by identity, never derived from the take name — a
  // renamed export must still be found. `planPublish` no longer re-derives
  // a path itself; it takes whatever this scan found (or null).
  //
  // `readBundleId`, NOT `ensureCaptureId` (M5). Publishing is a read of what
  // has already been exported, and this was the one path that could MINT and
  // WRITE a `capture.json` into a bundle the user had only asked to publish
  // — and then, in the very case where the write happened (no document, so
  // nothing exported), go on to report "no export yet" anyway. A side effect
  // on a path that then refuses is the worst of both.
  const id = await readBundleId(openTake);
  const files = id ? await scanFinishedFilesAt(process.env, saveFolder) : [];
  // A take made before STC-413 keeps its export INSIDE its own directory,
  // where the top-level scan cannot see it (I2). Without this fallback every
  // pre-branch take reports as never exported.
  const exportFile = (id ? files.find((f) => f.id === id)?.file : undefined)
    ?? await legacyExportIn(openTake, takeName)
    ?? null;
  // STC-444 slice 3: per-take now, not a global setting — the editor writes
  // its own choice to `project.json` before calling this, so a fresh read
  // here sees whatever it just decided; a take opened straight to Share
  // without ever touching the field still gets a sensible name.
  const slug = await readProjectSlug(openTake, takeName);
  const plan = planPublish({
    exportFile,
    destination: share.destination,
    slug,
  });
  if (plan.kind !== "ready") {
    return { ok: false, plan: plan.kind, message: plan.message };
  }
  // Read before the write, or the answer is always "yes, it exists".
  const replaced = existsSync(plan.to);
  await copyFile(plan.from, plan.to);
  lastPublishedFile = plan.to;
  // The snippet's dimensions come from the MANIFEST the export wrote beside
  // the video (STC-308), not from the project as it stands now: the project is
  // editable after an export, so reading it here could describe the video as
  // whatever the user has since changed the output to. The manifest records
  // what was actually encoded. Absent or unreadable, the snippet keeps
  // `{width}` unsubstituted rather than inventing a number — a `width="0"`
  // pasted into someone's page is a wrong answer dressed as a real one.
  const size = await exportedSize(openTake, takeName);
  return {
    ok: true, plan: "ready", file: plan.to, name: plan.name, replaced,
    snippet: embedSnippet(share.embedTemplate ?? DEFAULT_EMBED_TEMPLATE, {
      src: publicSrc(slug), slug, ...size,
    }),
  };
});

/**
 * A pre-STC-413 export still sitting inside its own take directory (I2).
 *
 * Shares `library.ts`'s `findBuriedExport` rather than re-deriving the name
 * here — the scan and this handler must agree about which file a legacy
 * take's tile points at, and two spellings of one rule is this codebase's
 * most-repeated defect.
 *
 * Not guarded on the bundle being legacy: a `raw/` bundle written by this
 * branch never contains an `export-*.mp4` at all, so the lookup simply finds
 * nothing there, and a guard would be a second place to get the raw/legacy
 * distinction right.
 */
async function legacyExportIn(dir: string, name: string): Promise<string | undefined> {
  try {
    return findBuriedExport(dir, name, await readdir(dir));
  } catch {
    return undefined;
  }
}

/** What the export actually encoded, from its own manifest, or nothing. */
async function exportedSize(dir: string, takeName: string):
    Promise<{ width?: number; height?: number }> {
  try {
    const doc = JSON.parse(await readFile(join(dir, exportManifestName(takeName)), "utf8"));
    const o = doc?.output;
    if (typeof o?.width === "number" && typeof o?.height === "number") {
      return { width: o.width, height: o.height };
    }
  } catch { /* no manifest, or not readable — fall through */ }
  return {};
}

/**
 * Reveal the published file, selected in Finder.
 *
 * `recorder:reveal` shows a take DIRECTORY and refuses anything outside the
 * recordings root, which is right for a take and wrong here: the published
 * file is deliberately outside that root, in the user's own site repo. So
 * this is its own handler with its own rule — it reveals only
 * `lastPublishedFile`, this process's own record of what it just copied,
 * never a path the renderer names, which is what keeps "open anything you
 * like" from being one IPC call away. (STC-444 slice 3: it used to
 * re-derive `destination/slug.mp4` from settings, back when the slug lived
 * there; now the slug is per-take, and re-deriving it here would mean a
 * second copy of `readProjectSlug`'s own logic for a value `share:publish`
 * already resolved once, correctly, moments before. `main.ts`'s own
 * standing "Show published" button is what this replaces — STC-444 slice 3
 * folds it into `share:publish`'s own success feedback instead, so a
 * renderer that has not published anything THIS SESSION has nothing to
 * reveal, on purpose: revealing a stale file from a previous launch would
 * be showing the wrong thing confidently.)
 */
ipcMain.handle("share:reveal", async () => {
  if (!lastPublishedFile) return { ok: false, message: "Nothing published yet." };
  if (!existsSync(lastPublishedFile)) return { ok: false, message: "Nothing published yet." };
  shell.showItemInFolder(lastPublishedFile);
  return { ok: true, file: lastPublishedFile };
});

/**
 * A path the library may hand back as a saved GIF (STC-592): a regular file
 * with the `.gif` extension directly in the save folder, which is the only
 * place the scan (`library.ts`'s `scanGifs`) finds one. Anything else is
 * refused, so these two channels cannot read or copy an arbitrary file.
 */
async function savedGifPath(file: unknown): Promise<string> {
  const { saveFolder } = readSettings(app.getPath("userData"));
  if (typeof file !== "string" || !insideTakesRoot(process.env, saveFolder, file)
      || dirname(file) !== takesRoot(process.env, saveFolder)
      || !file.toLowerCase().endsWith(GIF_EXTENSION)) {
    throw new Error("refusing a path that is not a saved GIF");
  }
  const st = await stat(file);
  if (!st.isFile()) throw new Error("refusing a path that is not a saved GIF");
  return file;
}

/** A saved GIF's bytes, for its library tile (STC-592). Capped like the scan's own read. */
ipcMain.handle("library:gifBytes", async (_e, file: unknown) => {
  const path = await savedGifPath(file);
  if ((await stat(path)).size > GIF_PROBE_MAX_BYTES) throw new Error("this GIF is too large to preview");
  return readFile(path);
});

/**
 * A saved GIF's Share (STC-592): the file itself on the pasteboard, through
 * the helper's `copy-file` (STC-488), exactly what the panel's GIF Copy puts
 * there. Nothing is rendered: the GIF already is what gets shared.
 */
ipcMain.handle("library:copyFile", async (_e, file: unknown) => {
  const path = await savedGifPath(file);
  const helper = sup;
  if (!helper) return { ok: false, detail: "the helper is not running" };
  try {
    // HelperClient.request REJECTS with a HelperError on an error reply.
    await helper.copyFile(path);
  } catch (err: any) {
    return { ok: false, detail: String(err?.detail ?? err?.code ?? err?.message ?? err) };
  }
  return { ok: true };
});

ipcMain.handle("recorder:reveal", async (_e, dir: string) => {
  // Only ever reveal something inside the recordings folder: `dir` arrives from
  // the renderer, and the renderer should not be able to open arbitrary paths.
  const { saveFolder } = readSettings(app.getPath("userData"));
  if (!insideTakesRoot(process.env, saveFolder, dir)) {
    throw new Error("refusing to reveal a path outside the recordings folder");
  }
  shell.showItemInFolder(dir);
});
