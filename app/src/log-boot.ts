/**
 * Starts the log file (`log-file.ts`) as an import side effect, in a packaged
 * build only.
 *
 * `main.ts` imports this right after `seams-boot.ts`, so the lines every other
 * module writes at import time are kept. (`seams-boot`'s one report line comes
 * before this exists and reaches stderr only.) Unpackaged, the terminal already
 * has every line, and the e2e suite's apps must not write outside their
 * isolated roots (STC-658), so nothing is installed.
 */
import { app } from "electron";
import { release } from "node:os";
import { installLogFile, type LogFile } from "./log-file.js";

function start(): LogFile | undefined {
  if (!app.isPackaged) return undefined;
  try {
    app.setAppLogsPath();
    return installLogFile(app.getPath("logs"), {
      header: `--- ${app.getName()} ${app.getVersion()} started, ${process.platform} ${release()} ${process.arch}, pid ${process.pid}`,
      streams: [process.stdout, process.stderr],
    });
  } catch {
    return undefined;
  }
}

/** The running app's log, or undefined when there is none (unpackaged, or it could not open). */
export const appLog: LogFile | undefined = start();
