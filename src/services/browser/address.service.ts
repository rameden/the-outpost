// What you type in the in-app browser's address bar, made into an address Chrome is let go to.
//
// Text with a scheme is taken as it is. Without one: localhost, an IP address, or anything with a
// port is a server on your own network, so it's http://; any other host with a dot in it is a site
// on the web, so it's https://. Only web pages are let through (http:, https: and about:blank):
// not files on this machine (file:), Chrome's own pages (chrome:), scripts (javascript:) or
// inline documents (data:). Anything else, text with spaces in it included, is not an address.
//
// The crew is let onto fewer addresses than you are (crewRefusal, below): never the outpost's own
// pages, and never the addresses a machine keeps for itself.

import { existsSync, readdirSync } from "node:fs";
import { hostname, networkInterfaces } from "node:os";
import { join } from "node:path";
import { DEFAULT_PORT, OUTPOST, OUTPOST_FILE, outpostsHome, readOutpost } from "../../config/outpost.js";
import { CODE_ROOT } from "../../config/paths.js";
import { HUB_PORT, chartAddress } from "../outposts/hub.service.js";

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

// ---- where the crew's browser is never let go ----
//
// A dev server on this machine is the crew's to open and use freely, and so are the other machines
// on your network (192.168.…, 10.…): that's where the things they're asked to check are. But some
// local addresses are doors into the outpost itself, and a page that talked a crew member into
// opening one would be handing them your key:
//   - this outpost's own server (mission control: signed in there, a crew member could approve
//     its own asks),
//   - the star chart (it starts outposts and hands out their sign-in links),
//   - every other outpost on this machine,
//   - the port the browser itself is driven through (it lists every tab, yours included).
// And the link-local addresses (169.254.…, fe80::…, fd00:ec2::254) are where a cloud machine serves
// its own credentials, which no page a crew member is checking lives at.
//
// The ports are refused on any name or address that is this machine: localhost and names under it,
// the loopback addresses, 0.0.0.0, the machine's own name, and every address its network
// interfaces have. A name that only resolves to this machine isn't known to be it here: the
// outpost's server and the star chart turn away a Host they don't go by, and Chrome's port does too.

// The ports kept from the crew (and what each is, for the words of the refusal), and the names and
// addresses that are this machine. Addresses are as ipOf writes them.
export type OffLimits = { ports: Map<number, string>; here: Set<string> };

// Ports that are known only while something runs (Chrome's own), kept out for as long as it does.
const more = new Map<number, string>();
export function keepOut(port: number, what: string): () => void {
  more.set(port, what);
  return () => { if (more.get(port) === what) more.delete(port); };
}

let scanned: { at: number; home: string; ports: [number, string][]; here: string[] } | null = null;
const SCAN_MS = 5000;

// What's off limits now. The outposts' folder and the network interfaces are looked at again every
// few seconds (an outpost made meanwhile is kept out too); the rest is read each time.
export function offLimits(env: NodeJS.ProcessEnv = process.env): OffLimits {
  const home = outpostsHome();
  if (!scanned || scanned.home !== home || Date.now() - scanned.at > SCAN_MS) {
    const ports: [number, string][] = [];
    try {
      if (existsSync(home)) for (const d of readdirSync(home, { withFileTypes: true })) {
        if (!d.isDirectory() || !existsSync(join(home, d.name, OUTPOST_FILE))) continue;
        const o = readOutpost(join(home, d.name));
        ports.push([o.port, `Outpost ${o.name}`]);
      }
    } catch { /* unreadable: the rest still holds */ }
    const first = readOutpost(CODE_ROOT);
    ports.push([DEFAULT_PORT, "an outpost's own page"], [first.port, `Outpost ${first.name}`]);
    const name = hostname().toLowerCase().replace(/\.local$/, "");
    const here = name ? [name, `${name}.local`] : [];
    for (const list of Object.values(networkInterfaces())) for (const a of list ?? []) { const ip = ipOf(a.address); if (ip) here.push(ip); }
    scanned = { at: Date.now(), home, ports, here };
  }
  const ports = new Map<number, string>(scanned.ports);
  const chart = "the star chart, which starts outposts and signs you in to them";
  ports.set(HUB_PORT, chart);
  const hub = Number(env.HUB_PORT);
  if (Number.isInteger(hub) && hub > 0 && hub < 65536) ports.set(hub, chart);
  const told = chartAddress(env.CAMP_CHART);
  if (told) ports.set(Number(new URL(told).port), chart);
  for (const [port, what] of more) ports.set(port, what);
  // (Last, so it's named as what it is to this crew: CAMP_PORT wins, as it does for the server.)
  const own = Number(env.CAMP_PORT ?? OUTPOST.port);
  if (Number.isInteger(own) && own > 0 && own < 65536) ports.set(own, "this outpost's own page, where the user is signed in");
  return { ports, here: new Set(scanned.here) };
}

// An IP address written one way, whatever way it came: "127.0.0.1", or an IPv6 address as its
// eight groups in full ("0:0:0:0:0:0:0:1"). An IPv4 address carried inside an IPv6 one
// (::ffff:127.0.0.1) is that IPv4 address. null: a name, not an address.
export function ipOf(host: string): string | null {
  const h = host.toLowerCase().replace(/^\[|\]$/g, "").replace(/%.*$/, "");
  const v4 = (t: string) => { const m = t.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/); return m && m.slice(1).every((n) => Number(n) < 256) ? m.slice(1).map(Number) : null; };
  const four = v4(h);
  if (four) return four.join(".");
  if (!h.includes(":") || !/^[0-9a-f:.]+$/.test(h)) return null;
  const halves = h.split("::");
  if (halves.length > 2) return null;
  const groups = (part: string): number[] | null => {
    if (!part) return [];
    const out: number[] = [];
    const bits = part.split(":");
    for (const [i, b] of bits.entries()) {
      if (b.includes(".")) { // (dotted, at the end)
        const tail = i === bits.length - 1 ? v4(b) : null;
        if (!tail) return null;
        out.push((tail[0] << 8) | tail[1], (tail[2] << 8) | tail[3]);
      } else if (/^[0-9a-f]{1,4}$/.test(b)) out.push(parseInt(b, 16));
      else return null;
    }
    return out;
  };
  const head = groups(halves[0]), tail = halves.length === 2 ? groups(halves[1]) : [];
  if (!head || !tail) return null;
  const gap = 8 - head.length - tail.length;
  if (halves.length === 2 ? gap < 1 : gap !== 0) return null;
  const all = [...head, ...Array<number>(Math.max(0, gap)).fill(0), ...tail];
  // ::ffff:a.b.c.d, and the older ::a.b.c.d (but not :: and ::1, which are addresses of their own).
  const mapped = all.slice(0, 5).every((g) => g === 0) && (all[5] === 0xffff || (all[5] === 0 && all[6] !== 0));
  if (mapped) return [all[6] >> 8, all[6] & 255, all[7] >> 8, all[7] & 255].join(".");
  return all.map((g) => g.toString(16)).join(":");
}

const bare = (hostname: string) => hostname.toLowerCase().replace(/^\[|\]$/g, "").replace(/\.$/, "");

// Is this host the machine itself? By its name or by its address.
function isHere(host: string, here: Set<string>): boolean {
  const ip = ipOf(host);
  if (!ip) return host === "localhost" || host.endsWith(".localhost") || here.has(host);
  return /^127\./.test(ip) || ip === "0.0.0.0" || ip === "0:0:0:0:0:0:0:1" || ip === "0:0:0:0:0:0:0:0" || here.has(ip);
}

// The addresses a machine keeps for itself and its own link: 169.254.0.0/16 (a cloud machine's
// metadata is at 169.254.169.254), fe80::/10, AWS's metadata address on IPv6, and the names the
// clouds give theirs.
const METADATA_NAMES = new Set(["metadata.google.internal", "metadata.goog", "instance-data", "instance-data.ec2.internal"]);
function isLinkLocal(host: string): boolean {
  const ip = ipOf(host);
  if (!ip) return METADATA_NAMES.has(host);
  if (ip.includes(".")) return ip.startsWith("169.254.");
  const first = parseInt(ip.split(":")[0], 16);
  return (first & 0xffc0) === 0xfe80 || ip === "fd00:ec2:0:0:0:0:0:254";
}

// Why a crew member's tab may not be at this address, or null when it may. Asked of the address
// they give, and again of wherever the tab ends up (browser.service.ts): a page can send it on.
export function crewRefusal(url: string, off: OffLimits = offLimits()): string | null {
  if (!url || /^about:(blank|srcdoc)$/i.test(url)) return null;
  let u: URL;
  try { u = new URL(url); } catch { return null; } // (not an address at all: toAddress turns those away)
  // (Pages a page makes for itself, and Chrome's own page for an address that couldn't be reached.)
  if (u.protocol === "data:" || u.protocol === "blob:" || u.protocol === "chrome-error:" || u.protocol === "about:") return null;
  const shown = `${u.protocol}//${u.host}/`;
  if (u.protocol !== "http:" && u.protocol !== "https:") return `${url.slice(0, 200)} isn't a web page: your browser only opens http and https addresses.`;
  const host = bare(u.hostname);
  if (isLinkLocal(host)) return `${shown} is a link-local address, where a machine serves things about itself (a cloud machine's own credentials, for one). Your browser is kept out of those.`;
  if (!isHere(host, off.here)) return null;
  const what = off.ports.get(Number(u.port) || (u.protocol === "https:" ? 443 : 80));
  return what ? `${shown} is ${what}. Your browser is kept out of it: it's for the user alone. Other pages on this machine (a dev server, say) are yours to open.` : null;
}

// Whether a crew member may do something in the browser, on the page it's on now. Nothing at all
// where their browser is kept out (crewRefusal). Otherwise looking (opening a page, reading it, a
// picture, its console) is free anywhere. Acting (clicking, typing, keys) is free on a local page;
// elsewhere it follows the approval level as a shell command does: free in god mode, refused in a
// scheduled job (nobody is there to say yes), and otherwise asked.
export type BrowserGate = "free" | "ask" | "refuse";
export function browserGate(action: "look" | "act", url: string, o: { level: string; unattended: boolean; off?: OffLimits }): BrowserGate {
  if (crewRefusal(url, o.off)) return "refuse";
  if (action === "look" || isLocalPage(url)) return "free";
  if (o.unattended) return "refuse";
  return o.level === "god" ? "free" : "ask";
}
