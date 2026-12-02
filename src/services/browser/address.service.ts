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
