// The app's log. Started from a terminal, what the star chart and its outposts print shows there;
// opened from Finder there is no terminal, so it's also kept in a file with the app's own data
// (beside windows.json), and View → Show Log opens it. The app's own few lines go in too, each
// marked "[app]": when it started, where its PATH came from, what went wrong.
//
// One file, added to from one run to the next. When it has grown past LOG_ROOM as the app starts,
// it's set aside as the old one (replacing the old one before it) and a new one is begun, so the
// two together never hold much more than twice that.
//
// Nothing here imports Electron, so `node --test` runs it (desktop/log.test.ts).

import { closeSync, mkdirSync, openSync, renameSync, statSync, writeSync } from "node:fs";
import { dirname, join } from "node:path";

export const LOG_ROOM = 5 * 1024 * 1024;

// `.log` at the end of both, so the system opens either in Console.
export const logFile = (userData: string) => join(userData, "outpost.log");
export const oldLogFile = (userData: string) => join(userData, "outpost.old.log");

// A moment as the log writes it: month first, as everywhere in Outpost, and the clock in 24 hours.
export function stamp(at: Date): string {
  const two = (n: number) => String(n).padStart(2, "0");
  return `${two(at.getMonth() + 1)}/${two(at.getDate())}/${at.getFullYear()} ${two(at.getHours())}:${two(at.getMinutes())}:${two(at.getSeconds())}`;
}

// One of the app's own lines.
export const appLine = (text: string, at: Date) => `[app] ${stamp(at)}  ${text}\n`;

export type Log = {
  file: string;
  write: (chunk: string | Uint8Array) => void; // what the chart printed, as it is
  say: (text: string) => void;                 // a line of the app's own
  close: () => void;
};

// Open the log in `userData`, setting a full one aside first. A log that can't be opened or
// written (a full disk, a folder that's gone) is no reason to stop the app: it writes nothing
// from then on, and `file` is still where it would have been.
export function openLog(userData: string, now: () => Date = () => new Date(), room: number = LOG_ROOM): Log {
  const file = logFile(userData);
  let fd: number | null = null;
  try {
    mkdirSync(dirname(file), { recursive: true });
    let size = 0;
    try { size = statSync(file).size; } catch { /* the first one */ }
    if (size > room) renameSync(file, oldLogFile(userData));
    fd = openSync(file, "a");
  } catch { fd = null; }
  // Whether the last thing written ended its line: the app's own lines start on a new one.
  let midLine = false;
  const put = (data: string | Uint8Array) => {
    if (fd === null || data.length === 0) return;
    try { if (typeof data === "string") writeSync(fd, data); else writeSync(fd, data); }
    catch { close(); return; }
    midLine = typeof data === "string" ? !data.endsWith("\n") : data[data.length - 1] !== 10;
  };
  const close = () => { if (fd !== null) { try { closeSync(fd); } catch { /* it was closed */ } fd = null; } };
  return {
    file,
    write: put,
    say: (text) => put(`${midLine ? "\n" : ""}${appLine(text, now())}`),
    close,
  };
}
