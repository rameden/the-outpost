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

import { lookup } from "node:dns/promises";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { hostname, networkInterfaces } from "node:os";
import { join } from "node:path";
import { DEFAULT_PORT, OUTPOST, OUTPOST_FILE, outpostsHome, readOutpost } from "../../config/outpost.js";
import { CODE_ROOT } from "../../config/paths.js";
import { maskUrl } from "../../shared/masking.js";
import { accessFrom } from "../outposts/access.service.js";
import { doorsStamp, openDoors } from "../outposts/doors.service.js";
import { HUB_PORT, chartAddress } from "../outposts/hub.service.js";
import { profileDir } from "./chrome.service.js";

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
//   - the star chart (it starts outposts and hands out their sign-in links), wherever it is: its
//     usual port, the one this outpost was told, and any a running chart has left a note of
//     (doors.service.ts),
//   - this outpost's own server (mission control: signed in there, a crew member could approve
//     its own asks), by its port and by the names a proxy serves it under (CAMP_PROXY_NAMES),
//   - every other outpost on this machine, and the page a dev server puts in front of one,
//   - the port a browser is driven through, should one have a port: an outpost's own Chrome speaks
//     over a pipe and has none, but one started by an older build of another outpost still may
//     (it lists every tab, yours included).
// And the addresses a machine keeps for itself are where a cloud machine serves its own
// credentials, which no page a crew member is checking lives at: the link-local ones (169.254.…,
// fe80::…) and the clouds' metadata addresses that sit elsewhere.
//
// The ports are refused on any name or address that is this machine: localhost and names under it,
// the loopback addresses, 0.0.0.0, the machine's own name and the names it's told it goes by
// (CAMP_NAMES), and every address its network interfaces have. A name says nothing of where it
// leads, so a name is also looked up (crewRefusalAt) and refused if any address it has is one of
// these; and where a page really came from is checked again when it answers (arrivedRefusal).
//
// The private ranges (10.…, 172.16.…, 192.168.…, 100.64.…, fc00::…) are not refused: they're open to
// look at and asked about before acting on, as any page off this machine is.

// The ports kept from the crew (and what each is, for the words of the refusal), the names and
// addresses that are this machine, and the doors that are a name of their own ("host:port": a
// proxy's name for this outpost). Addresses are as ipOf writes them.
export type OffLimits = { ports: Map<number, string>; here: Set<string>; doors?: Map<string, string> };

// Ports that are known only while something runs (the crew's proxy), kept out for as long as it does.
// Each call is a hold of its own: two that keep the same port (a proxy on 127.0.0.1 and something
// else on ::1 can be given the same number) don't let it in until both have let go, whatever
// they're called. The newest hold names it.
const more = new Map<number, { what: string }[]>();
let moreChanged = 0;
export function keepOut(port: number, what: string): () => void {
  const hold = { what };
  more.set(port, [...(more.get(port) ?? []), hold]);
  moreChanged++;
  return () => {
    const holds = more.get(port);
    if (!holds?.includes(hold)) return;
    const left = holds.filter((h) => h !== hold);
    if (left.length) more.set(port, left); else more.delete(port);
    moreChanged++;
  };
}

let scanned: { at: number; home: string; doors: string; ports: [number, string][]; here: string[] } | null = null;
let answered: { key: string; scan: object | null; off: OffLimits } | null = null;
const SCAN_MS = 5000;
const ENV = ["CAMP_PORT", "HUB_PORT", "CAMP_CHART", "CAMP_LAN", "CAMP_HOST", "CAMP_NAMES", "CAMP_PROXY_NAMES"] as const;

// The port a folder's browser is driven through, if it has one running (or left its note behind).
function drivenAt(dir: string): number | null {
  try {
    const port = Number(readFileSync(join(profileDir(dir), "DevToolsActivePort"), "utf8").split("\n")[0]);
    return Number.isInteger(port) && port > 0 && port < 65536 ? port : null;
  } catch { return null; }
}

// What's off limits now. The outposts' folder and the network interfaces are looked at again every
// few seconds (an outpost made meanwhile is kept out too), and at once when a door is noted or
// taken away (doorsStamp); between two looks the answer is the same one, since every request a
// crew tab makes asks for it.
export function offLimits(env: NodeJS.ProcessEnv = process.env): OffLimits {
  const home = outpostsHome();
  // (A door noted or shut since the last look is looked at now: a door is shut to the crew from the moment it's noted.)
  const noted = doorsStamp(home);
  if (!scanned || scanned.home !== home || scanned.doors !== noted || Date.now() - scanned.at > SCAN_MS) {
    const ports: [number, string][] = [];
    const driven = (dir: string, name: string) => { const port = drivenAt(dir); if (port) ports.push([port, `the port Outpost ${name}'s browser is driven through`]); };
    try {
      if (existsSync(home)) for (const d of readdirSync(home, { withFileTypes: true })) {
        if (!d.isDirectory() || !existsSync(join(home, d.name, OUTPOST_FILE))) continue;
        const o = readOutpost(join(home, d.name));
        driven(join(home, d.name), o.name);
        ports.push([o.port, `Outpost ${o.name}`]);
      }
    } catch { /* unreadable: the rest still holds */ }
    const first = readOutpost(CODE_ROOT);
    driven(CODE_ROOT, first.name);
    // (Doors after the browsers' ports, outposts after both: what's surest is what a port is called.)
    for (const d of openDoors(home)) ports.push([d.port, d.what === "chart" ? CHART : d.what === "outpost" ? `Outpost ${d.name ?? "another"}` : `Outpost ${d.name ?? "another"}'s page, as its dev server serves it`]);
    ports.push([DEFAULT_PORT, "an outpost's own page"], [first.port, `Outpost ${first.name}`]);
    const name = hostname().toLowerCase().replace(/\.local$/, "");
    const here = name ? [name, `${name}.local`] : [];
    for (const list of Object.values(networkInterfaces())) for (const a of list ?? []) { const ip = ipOf(a.address); if (ip) here.push(ip); }
    scanned = { at: Date.now(), home, doors: noted, ports, here };
  }
  const key = `${moreChanged}|${ENV.map((k) => env[k] ?? "").join("|")}|${OUTPOST.port}`;
  if (answered && answered.scan === scanned && answered.key === key) return answered.off;
  const ports = new Map<number, string>(scanned.ports);
  const chart = CHART;
  ports.set(HUB_PORT, chart);
  const hub = Number(env.HUB_PORT);
  if (Number.isInteger(hub) && hub > 0 && hub < 65536) ports.set(hub, chart);
  const told = chartAddress(env.CAMP_CHART);
  if (told) ports.set(Number(new URL(told).port), chart);
  for (const [port, holds] of more) ports.set(port, holds[holds.length - 1].what);
  // (Last, so it's named as what it is to this crew: CAMP_PORT wins, as it does for the server.)
  const own = Number(env.CAMP_PORT ?? OUTPOST.port);
  if (Number.isInteger(own) && own > 0 && own < 65536) ports.set(own, OWN);
  // The names this outpost is told it goes by: on the network they're this machine, and a proxy's
  // name for it is the outpost's page whatever machine the name leads to.
  const access = accessFrom(env, hostname(), networkInterfaces());
  const doors = new Map<string, string>();
  for (const n of access.proxied) doors.set(n.includes(":") ? n : `${n}:443`, OWN);
  const off = { ports, here: new Set([...scanned.here, ...access.names]), doors };
  answered = { key, scan: scanned, off };
  return off;
}
const CHART = "the star chart, which starts outposts and signs you in to them";
const OWN = "this outpost's own page, where the user is signed in";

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

// An address that is this machine's own: 127.*, ::1.
export const isLoopback = (address: string): boolean => { const ip = ipOf(address); return !!ip && (/^127\./.test(ip) || ip === "0:0:0:0:0:0:0:1"); };

// Is this host the machine itself? By its name or by its address.
function isHere(host: string, here: Set<string>): boolean {
  const ip = ipOf(host);
  if (!ip) return host === "localhost" || host.endsWith(".localhost") || here.has(host);
  return /^127\./.test(ip) || ip === "0.0.0.0" || ip === "0:0:0:0:0:0:0:1" || ip === "0:0:0:0:0:0:0:0" || here.has(ip);
}

// The addresses a machine keeps for itself and its own link: 169.254.0.0/16 (a cloud machine's
// metadata is at 169.254.169.254), fe80::/10, the metadata addresses that sit outside those
// (AWS's on IPv6, Alibaba's, Azure's), and the names the clouds give theirs.
const METADATA_NAMES = new Set(["metadata", "metadata.google.internal", "metadata.goog", "instance-data", "instance-data.ec2.internal", "metadata.azure.internal", "metadata.tencentyun.com"]);
const METADATA_ADDRESSES = new Set(["100.100.100.200", "168.63.129.16", "fd00:ec2:0:0:0:0:0:254"]);
function isMachinesOwn(host: string): boolean {
  const ip = ipOf(host);
  if (!ip) return METADATA_NAMES.has(host);
  if (METADATA_ADDRESSES.has(ip)) return true;
  if (ip.includes(".")) return ip.startsWith("169.254.");
  const first = parseInt(ip.split(":")[0], 16);
  return (first & 0xffc0) === 0xfe80;
}

// An address in the words of a refusal. It's the page's own text (a page chooses the name it sends
// a tab to), so it goes in a <page> tag as the tools put a page's address, cut short and with
// nothing in it that could close the tag.
const shownAs = (url: string) => { const address = maskUrl(url); return `<page url=${JSON.stringify(address.length > 200 ? `${address.slice(0, 200)}…` : address).replace(/</g, "\\u003c").replace(/>/g, "\\u003e")}/>`; };

// Why this host and port are kept from the crew, if they are.
type Kept = { own: true } | { what: string };
function kept(host: string, port: number, off: OffLimits): Kept | null {
  if (isMachinesOwn(host)) return { own: true };
  const door = off.doors?.get(`${host}:${port}`);
  if (door) return { what: door };
  if (!isHere(host, off.here)) return null;
  const what = off.ports.get(port);
  return what ? { what } : null;
}
const said = (shown: string, k: Kept) => "own" in k
  ? `${shown} is a link-local or metadata address, where a machine serves things about itself (a cloud machine's own credentials, for one). Your browser is kept out of those.`
  : `${shown} is ${k.what}. Your browser is kept out of it: it's for the user alone. Other pages on this machine (a dev server, say) are yours to open.`;

// A web address taken apart, or why it isn't one. A WebSocket's is a web address too (ws: goes
// where http: does).
function parted(url: string): { u: URL; host: string; port: number; shown: string } | { no: string | null } {
  if (!url || /^about:(blank|srcdoc)$/i.test(url)) return { no: null };
  let u: URL;
  try { u = new URL(url); } catch { return { no: null }; } // (not an address at all: toAddress turns those away)
  // (Pages a page makes for itself, and Chrome's own page for an address that couldn't be reached.)
  if (u.protocol === "data:" || u.protocol === "blob:" || u.protocol === "chrome-error:" || u.protocol === "about:") return { no: null };
  const secure = u.protocol === "https:" || u.protocol === "wss:";
  if (!secure && u.protocol !== "http:" && u.protocol !== "ws:") return { no: `${shownAs(url)} isn't a web page: your browser only opens http and https addresses.` };
  return { u, host: bare(u.hostname), port: Number(u.port) || (secure ? 443 : 80), shown: shownAs(`${u.protocol}//${u.host}/`) };
}

// Why a crew member's tab may not be at this address, or null when it may, going by the address
// as it's written. Asked of the address they give, and again of wherever the tab ends up
// (browser.service.ts): a page can send it on.
export function crewRefusal(url: string, off: OffLimits = offLimits()): string | null {
  const a = parted(url);
  if ("no" in a) return a.no;
  const k = kept(a.host, a.port, off);
  return k ? said(a.shown, k) : null;
}

// The addresses a name has, asked of this machine's resolver and kept a short while (every request
// a crew tab makes asks). A name the resolver says doesn't exist has none. One that can't be
// answered (the resolver failed, or took too long) is an error, and whoever asked refuses the
// address: what couldn't be checked isn't let through.
//
// Node asks the system's resolver on one of four threads it shares with reading files, and a
// question that hangs keeps its thread until the system gives up. So only two are ever out at
// once, one per name: the rest wait their turn, and give up waiting after the same two seconds.
export type Lookup = (host: string) => Promise<string[]>;
const LOOKUP_MS = 2000, LOOKED_MS = 30_000, FAILED_MS = 5000, LOOKED_MAX = 500, AT_ONCE = 2, WAITING_MAX = 200;
let lookupWait = LOOKUP_MS;
const looked = new Map<string, { at: number; failed?: boolean; ips: Promise<string[]> }>();
const asking = new Map<string, Promise<string[]>>(); // the questions that are out, or waiting to go, by name
const waiting: (() => void)[] = [];
let out = 0;
function asked(host: string): Promise<string[]> {
  const had = asking.get(host);
  if (had) return had;
  if (out >= AT_ONCE && waiting.length >= WAITING_MAX) return Promise.reject(new Error("too many names are waiting to be looked up"));
  const turn = new Promise<void>((go) => { if (out < AT_ONCE) { out++; go(); } else waiting.push(go); });
  const answer = turn
    .then(() => resolver.system(host))
    .then((all) => all, (e) => { if ((e as NodeJS.ErrnoException)?.code === "ENOTFOUND") return []; throw e; })
    .finally(() => {
      asking.delete(host);
      const next = waiting.shift();
      if (next) next(); else out--; // (its turn goes to the next in line)
    });
  asking.set(host, answer);
  // (An answer that comes after its askers stopped waiting is still the answer: it's kept for the next.)
  answer.then((ips) => { if (looked.get(host)?.failed) looked.set(host, { at: Date.now(), ips: Promise.resolve(ips) }); }, () => {});
  return answer;
}
const system: Lookup = (host) => new Promise<string[]>((ok, no) => {
  const timer = setTimeout(() => no(new Error(`${host} wasn't looked up in time`)), lookupWait);
  timer.unref();
  asked(host).then(ok, no).finally(() => clearTimeout(timer));
});
// (For tests: a resolver that answers what they say, or the system's own question replaced.)
export const resolver: { lookup: Lookup; system: Lookup } = { lookup: system, system: async (host) => (await lookup(host, { all: true })).map((a) => a.address) };
export const lookupWithin = (ms = LOOKUP_MS) => { lookupWait = ms; };
function addressesOf(host: string): Promise<string[]> {
  const had = looked.get(host);
  if (had && Date.now() - had.at < (had.failed ? FAILED_MS : LOOKED_MS)) return had.ips;
  if (looked.size >= LOOKED_MAX) looked.clear();
  const kept: { at: number; failed?: boolean; ips: Promise<string[]> } = { at: Date.now(), ips: resolver.lookup(host) };
  kept.ips.catch(() => { kept.failed = true; kept.at = Date.now(); });
  looked.set(host, kept);
  return kept.ips;
}
export const forgetLookups = () => looked.clear();

const UNCHECKED = "couldn't be looked up just now, so where it leads couldn't be checked and it wasn't asked for. Try again in a moment.";

// The same, and going by where the name leads as well: a name that isn't refused as written is
// looked up, and refused if any address it has is. (169.254.169.254.nip.io is the metadata
// address under another name, and any name can be pointed at 127.0.0.1.) This is what a crew
// member is told; what keeps a request from being sent is crewRoute, below.
export async function crewRefusalAt(url: string, off: OffLimits = offLimits()): Promise<string | null> {
  const a = parted(url);
  if ("no" in a) return a.no;
  const r = await routed(a.host, a.port, a.shown, off);
  return "no" in r ? r.no : null;
}

// Where a request of the crew's to this host and port is to be sent: the addresses it has, every
// one of them checked, or why it isn't sent at all. The crew's proxy (crewproxy.service.ts)
// connects to these and to nothing else, so what was checked is what is reached: the name isn't
// asked about a second time. No addresses: there's no such name.
export type CrewRoute = { to: string[] } | { no: string };
export function crewRoute(hostname: string, port: number, off: OffLimits = offLimits()): Promise<CrewRoute> {
  const host = bare(hostname);
  return routed(host, port, shownAs(`${host.includes(":") ? `[${host}]` : host}:${port}`), off);
}
async function routed(host: string, port: number, shown: string, off: OffLimits): Promise<CrewRoute> {
  const k = kept(host, port, off);
  if (k) return { no: said(shown, k) };
  const ip = ipOf(host);
  if (ip) return { to: [ip] }; // (an address is what it is)
  // (As Chrome has it: these names are this machine whatever a resolver says.)
  if (host === "localhost" || host.endsWith(".localhost")) return { to: ["0:0:0:0:0:0:0:1", "127.0.0.1"] };
  let found: string[];
  try { found = await addressesOf(host); } catch { return { no: `${shown} ${UNCHECKED}` }; }
  const to: string[] = [];
  for (const address of found) {
    const at = ipOf(address);
    if (!at) continue;
    const led = kept(at, port, off);
    if (led) return { no: said(`${shown} leads to ${at}, which`, led) };
    to.push(at);
  }
  return { to };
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
