// What you type in the in-app browser's address bar, made into an address Chrome is let go to.
//
// Text with a scheme is taken as it is. Without one: localhost, an IP address, or anything with a
// port is a server on your own network, so it's http://; any other host with a dot in it is a site
// on the web, so it's https://. Only web pages are let through (http:, https: and about:blank):
// not files on this machine (file:), Chrome's own pages (chrome:), scripts (javascript:) or
// inline documents (data:). Anything else, text with spaces in it included, is not an address.

const NOT = null;

export function toAddress(typed: string): string | null {
  const t = typed.trim();
  if (!t || /\s/.test(t)) return NOT;
  if (t.toLowerCase() === "about:blank") return "about:blank";
  // A scheme: letters, then "://", or one of the schemes that never take slashes. (Not just
  // "letters and a colon": URL would read "localhost:3000" as the scheme "localhost:".)
  const hasScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(t) || /^(javascript|data|file|chrome|about|blob|view-source|mailto|vbscript):/i.test(t);
  const candidate = hasScheme ? t : `${isLocalHost(t) ? "http" : "https"}://${t}`;
  let url: URL;
  try { url = new URL(candidate); } catch { return NOT; }
  if (url.protocol !== "http:" && url.protocol !== "https:") return NOT;
  if (!url.hostname) return NOT;
  if (!hasScheme && !isLocalHost(t) && !url.hostname.includes(".")) return NOT; // "hello" is a word, not a site
  return url.href;
}

// localhost (or a name under it), an IPv4 or bracketed IPv6 address, or any host:port.
function isLocalHost(t: string): boolean {
  const host = t.split(/[/?#]/)[0];
  if (/^\[[0-9a-f:.]+\](:\d+)?$/i.test(host)) return true;
  if (/:\d+$/.test(host)) return true;
  const name = host.toLowerCase();
  return name === "localhost" || name.endsWith(".localhost") || /^\d{1,3}(\.\d{1,3}){3}$/.test(name);
}

// A page on this machine, or a name kept for testing: localhost (and names under it), the
// loopback addresses, and *.test. A blank page counts too: there's nothing on it to harm.
export function isLocalPage(url: string): boolean {
  if (/^about:blank$/i.test(url)) return true;
  let u: URL;
  try { u = new URL(url); } catch { return false; }
  if (u.protocol !== "http:" && u.protocol !== "https:") return false;
  const host = u.hostname.toLowerCase().replace(/^\[|\]$/g, "").replace(/\.$/, "");
  return host === "localhost" || host.endsWith(".localhost") || host.endsWith(".test") || host === "::1" || /^127(\.\d{1,3}){3}$/.test(host);
}

// Whether a crew member may do something in the browser, on the page it's on now. Looking (opening
// a page, reading it, a picture, its console) is free anywhere. Acting (clicking, typing, keys) is
// free on a local page; elsewhere it follows the approval level as a shell command does: free in
// god mode, refused in a scheduled job (nobody is there to say yes), and otherwise asked.
export type BrowserGate = "free" | "ask" | "refuse";
export function browserGate(action: "look" | "act", url: string, o: { level: string; unattended: boolean }): BrowserGate {
  if (action === "look" || isLocalPage(url)) return "free";
  if (o.unattended) return "refuse";
  return o.level === "god" ? "free" : "ask";
}
