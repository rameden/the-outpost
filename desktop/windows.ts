// Where a link goes in the desktop app: the rules desktop/main.ts applies to every window.
//
// Kept apart from Electron (nothing here imports it) so the rules can be tested with plain
// `node --test` (desktop/windows.test.ts). main.ts asks one of these what to do and does it.
//
// The app's windows each show one local server: the star chart, or an outpost (keyed by its
// port). A window's port says which it is: the chart's port is the chart, any other is an
// outpost. "Local" is this machine over plain http, named `localhost` or `127.0.0.1`, which are
// taken as the same machine; two local addresses are the same place when their ports match.

// What to do with a link.
export type Verdict =
  | { act: "allow" }                          // let the window go there itself
  | { act: "outpost"; port: number; url: string } // open that outpost's window on the url (or focus it, if it's open)
  | { act: "chart" }                          // focus the chart's window (making it again if it was closed)
  | { act: "browser"; url: string }           // hand it to the system's browser (or mail app)
  | { act: "block" };                         // do nothing

// What to do with a window the page opens (window.open, or a link with target="_blank").
export type PopupVerdict =
  | { act: "child" }                          // a plain app window of its own, beside its opener
  | { act: "hidden" }                         // an empty one, kept out of sight until it goes somewhere (see blankWent)
  | { act: "browser"; url: string }
  | { act: "block" };

const OUTSIDE = new Set(["http:", "https:", "mailto:"]); // the schemes the system may open; any other is blocked
const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1"]);

// The url, read the way the browser reads it, or null when it isn't one.
export function parse(raw: string): URL | null {
  try { return new URL(raw); } catch { return null; }
}

// The port of a local address, or null when it isn't one. The host has to be one of the two
// names exactly: `localhost.evil.com`, `127.0.0.1.nip.io` and `http://localhost:4747@evil.com/`
// (whose host is evil.com) are somewhere else.
export function localPort(raw: string | URL): number | null {
  const url = typeof raw === "string" ? parse(raw) : raw;
  if (!url || url.protocol !== "http:" || !LOCAL_HOSTS.has(url.hostname)) return null;
  return url.port ? Number(url.port) : 80;
}

// A url the system's own browser or mail app may be handed, or null.
const outside = (url: URL) => (OUTSIDE.has(url.protocol) ? { act: "browser" as const, url: url.href } : { act: "block" as const });

// A window on `from` (a port) starting to go to `to`.
//   its own port: it goes;
//   the chart to another local port: that's an outpost being launched, in a window of its own;
//   an outpost to the chart: back to the chart's window;
//   an outpost to another local port: some other server on this machine (a dev server the crew
//     mentioned), so it opens in the browser, as it would from the page in a browser;
//   anywhere else: the browser, for http, https and mailto; nothing, for any other scheme.
export function navigate(from: number, to: string, chartPort: number): Verdict {
  const url = parse(to);
  if (!url) return { act: "block" };
  const port = localPort(url);
  if (port === null) return outside(url);
  if (port === from) return { act: "allow" };
  if (from === chartPort) return { act: "outpost", port, url: url.href };
  if (port === chartPort) return { act: "chart" };
  return { act: "browser", url: url.href };
}

// A window on `from` opening a new one on `to`.
//   empty (window.open("")): the page fills it in a moment, so it's allowed, hidden (blankWent);
//   its own port: a window of the app, so a link carrying the page's key (?t=) never leaves it;
//   anything else http, https or mailto, local or not: the browser. (The chart's Take the Tour
//     link is an outpost's /splash: a page to read, not the outpost, so it goes there too.)
export function popup(from: number, to: string): PopupVerdict {
  if (to === "" || to === "about:blank") return { act: "hidden" };
  const url = parse(to);
  if (!url) return { act: "block" };
  if (localPort(url) === from) return { act: "child" };
  return outside(url);
}

// Where a hidden empty window (popup → hidden) has started to go: it's closed either way, and
// what it was going to show opens as if its opener had opened it there. A page does this to
// open a sign-in page elsewhere without being blocked (ui/src/components/Calendar.tsx).
// Null while it's still on the empty page.
export function blankWent(openerPort: number, to: string): PopupVerdict | null {
  if (to === "" || to === "about:blank") return null;
  return popup(openerPort, to);
}

// The sign-in code in a link the chart hands on (…/#k=<code>), as what follows the #, or null
// when the link carries none. An outpost's window that's already open isn't loaded again for a
// new launch; it's given this instead, which its page takes without reloading (ui/src/main.tsx,
// "hashchange"). So the code is used, and a window left waiting to be signed in gets in.
export function signInHash(raw: string): string | null {
  const m = /^#(k=[0-9a-f]+)$/.exec(parse(raw)?.hash ?? "");
  return m ? m[1] : null;
}

// A permission a page asks for: only local pages get any, and only these. Notifications, as the
// page asks for them; the clipboard, for its Copy buttons and pasting a picture into the composer
// (Electron 45 asks for "clipboard-read" even for navigator.clipboard.writeText, so without it
// every Copy button fails); full screen (Orbit); and the microphone, sound only, for dictation in
// the message box. "media" comes with the kinds asked for (a request's `mediaTypes`, a check's one
// `mediaType`): it's granted only when every kind is "audio", so the camera ("video") and a request
// that names no kind stay refused. Screen capture is another handler (setDisplayMediaRequestHandler)
// the app doesn't set, so getDisplayMedia is refused.
const GRANTED = new Set(["notifications", "clipboard-read", "clipboard-sanitized-write", "fullscreen"]);
export function permitted(permission: string, requestingUrl: string, media: readonly string[] = []): boolean {
  if (localPort(requestingUrl) === null) return false;
  if (permission === "media") return media.length > 0 && media.every((kind) => kind === "audio");
  return GRANTED.has(permission);
}

// The chart's address, in a line it prints as it starts (scripts/launch.ts):
//   🔭 The star chart is up: http://localhost:4700/
export function chartAddressIn(line: string): string | null {
  const m = /star chart is up:\s*(http:\/\/\S+)/.exec(line.replace(/\x1b\[[0-9;]*m/g, ""));
  return m && localPort(m[1]) !== null ? m[1] : null;
}
