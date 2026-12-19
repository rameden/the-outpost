// What the desktop app gives the page that a browser can't (desktop/preload.ts). Nothing, in a browser.

type Desktop = { pathForFile?: (file: File) => string };
const desktop = (): Desktop | undefined => (globalThis as { outpostDesktop?: Desktop }).outpostDesktop;

// Where a picked or dropped file (or folder) is on this machine. "" in a browser, when the app is
// showing another machine's outpost (the path would mean nothing there), or for a file that has
// no place on disk (one made by the page).
export function pathOf(file: File): string {
  try { return desktop()?.pathForFile?.(file) || ""; } catch { return ""; }
}

// Whether this page is in the desktop app's window (its user agent says Electron), not a browser's.
export const inDesktopApp = () => typeof navigator !== "undefined" && /\bElectron\//.test(navigator.userAgent);
