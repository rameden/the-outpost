// The star chart (`npm start`, scripts/launch.ts): one page that shows every outpost on this
// machine and starts the one you pick. These are the parts of it that decide things without
// running anything: what the chart may say about an outpost, which requests it answers, and how
// it reads an outpost's sign-in link out of what that outpost prints.
//
// The chart is a launcher, not a way in. It keeps no outpost's key: it starts the outpost's own
// server and passes on the one-time sign-in link that server prints (signin.service.ts, "Signing
// in"), exactly as you'd have copied it from the terminal. For an outpost started elsewhere it
// reads that outpost's key just long enough to ask it for a one-time link (as npm run outpost --
// link does), and neither keeps the key nor sends it to the page.
//
// From another machine: from this machine the chart is keyless, as it always was. A request from
// anywhere else needs the chart's own key: kept in camp/.chart-key, and set in a browser by a
// one-time sign-in link (npm start -- --link), as an outpost's is. And the chart sends you into an
// outpost by the way you came: there are two.
//
// LAN mode, as an outpost has it (access.service.ts): CAMP_LAN=1, with CAMP_HOST and CAMP_NAMES,
// from the environment or this checkout's .env (only those, so nothing else of Mae's settings
// reaches the outposts it starts); HUB_LAN=1 or 0 decides for the chart alone. The chart then
// listens on the network as well and answers to this machine's names and addresses, and Enter
// goes to the outpost's port on the name you came in on. It's plain HTTP: a network you trust.
//
// Through a proxy (the relay, scripts/relay/relay.sh chart):
//   HUB_PROXY_NAMES=outposts.outpostmae.app    the names a proxy on this machine serves the chart
//                                               under (HTTPS, as CAMP_PROXY_NAMES is for an outpost)
//   HUB_RELAY=https://{slug}.outpostmae.app/    where each outpost is through the relay ({slug}: mae
//                                               for this checkout's, else the outpost's own slug)

import { existsSync, readFileSync, statSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { hostname, networkInterfaces } from "node:os";
import { join } from "node:path";
import { parseEnv } from "node:util";
import type http from "node:http";
import { BUILT_IN } from "../../config/builtin.js";
import { OUTPOST_FILE } from "../../config/outpost.js";
import { accessFrom, isLocal, proxyNames, relayed, type Access } from "./access.service.js";
import { writeAtomic } from "../../utils/atomic.js";
import { QUEUE_PATH, loadQueue } from "../../stores/queuefile.store.js";
import { campFile, campOf } from "../../config/paths.js";

export const HUB_PORT = 4700;

// The chart answers only to its own address on this machine, and to the names a proxy here serves
// it under (HUB_PROXY_NAMES): a page elsewhere that has the browser look up a name pointing at
// 127.0.0.1 arrives with that name as its Host.
// In LAN mode, also to this machine's names and addresses on the network (names), with the port.
export function hubHostOk(host: string | undefined, port: number, proxied: string[] = [], names: string[] = []): boolean {
  const h = (host ?? "").toLowerCase();
  return h === `127.0.0.1:${port}` || h === `localhost:${port}` || proxied.some((n) => h === n || h === `${n}:443`) || names.some((n) => h === `${n}:${port}`);
}

// The chart's LAN settings: CAMP_LAN, CAMP_HOST and CAMP_NAMES (or their OUTPOST_ names) from the
// environment, else from the .env text given; HUB_LAN, when set, decides LAN mode for the chart alone.
export function hubLanEnv(env: Record<string, string | undefined>, dotenv: string | null): Record<string, string | undefined> {
  let file: Record<string, string | undefined> = {};
  try { file = dotenv ? parseEnv(dotenv) : {}; } catch { /* unreadable: the environment alone */ }
  const pick = (k: string) => env[`CAMP_${k}`] ?? env[`OUTPOST_${k}`] ?? file[`CAMP_${k}`] ?? file[`OUTPOST_${k}`];
  return { CAMP_LAN: env.HUB_LAN ?? pick("LAN"), CAMP_HOST: pick("HOST"), CAMP_NAMES: pick("NAMES") };
}
// The same, read for the checkout in root (its .env).
export function hubLanSettings(root: string, env: Record<string, string | undefined> = process.env) {
  let dotenv: string | null = null;
  try { dotenv = readFileSync(join(root, ".env"), "utf8"); } catch { /* none */ }
  return hubLanEnv(env, dotenv);
}
// Who can reach the chart with those settings: this machine only, or (LAN mode) the network too.
export const hubAccess = (lan: Record<string, string | undefined>): Access => accessFrom(lan, hostname(), networkInterfaces());

// Which way a request reached the chart: from this machine; through a proxy (the relay: its
// forwarding headers, or a proxy's name), with the name it was asked under; or across the network
// in LAN mode, with the name or address the browser used.
export type HubRoute = { via: "here" } | { via: "relay"; host: string } | { via: "lan"; name: string };
export function hubRoute(req: Pick<http.IncomingMessage, "headers" | "socket">, port: number, proxied: string[] = []): HubRoute {
  if (hubFromHere(req, port)) return { via: "here" };
  const host = String(req.headers.host ?? "").toLowerCase().replace(/:443$/, "");
  if (relayed(req.headers) || proxied.includes(host)) return { via: "relay", host };
  return { via: "lan", name: host.replace(/:\d+$/, "") };
}
// Where an outpost is for a browser that came that way: its relay address (from HUB_RELAY's
// pattern), its own port on the name the browser used, or localhost from this machine (which an
// SSH tunnel's far end is too: the desktop app's remote mode). Never the outpost's own say: in LAN
// mode its sign-in links name it on the network, which a tunnel's browser can't reach and the
// desktop app opens outside its windows. null: it has none that way.
export function outpostAddress(route: HubRoute, o: { port: number; slug: string }, relay: string | undefined): string | null {
  if (route.via === "relay") return relayAddress(relay, o.slug);
  if (route.via === "lan") return `http://${route.name}:${o.port}/`;
  return `http://localhost:${o.port}/`;
}

// Is this request from this machine, the chart's own page in a browser here? Addressed to the
// chart's own address, from this machine, and not passed on by a proxy: the relay's tunnel connects
// from here too, but its Caddy adds X-Forwarded-For, which can only take "here" away.
export function hubFromHere(req: Pick<http.IncomingMessage, "headers" | "socket">, port: number): boolean {
  const h = String(req.headers.host ?? "").toLowerCase();
  return (h === `127.0.0.1:${port}` || h === `localhost:${port}`) && isLocal(req.socket.remoteAddress) && !relayed(req.headers);
}

// The name an outpost the chart starts answers to on the tailnet (Tailscale Serve, scripts/tailscale.sh),
// given this machine's tailnet name (HUB_TAILNET on the chart's job): Mae on the standard port, every
// other outpost on its own port, as Serve serves them. It goes to the outpost as CAMP_PROXY_NAMES.
// None without a tailnet name.
export function tailnetNameFor(tailnet: string, mae: boolean, port: number): string {
  const name = tailnet.trim().toLowerCase().replace(/\.$/, "");
  if (!name) return "";
  return mae ? name : `${name}:${port}`;
}

// The names the chart is served under through a proxy (HUB_PROXY_NAMES), as an outpost reads CAMP_PROXY_NAMES.
export const hubProxyNames = (env: Record<string, string | undefined> = process.env) => proxyNames(env.HUB_PROXY_NAMES);

// Where an outpost is through the relay, from HUB_RELAY's pattern and the outpost's slug: an https
// address with {slug} in its host, nothing after the slash. null when there's no pattern, or it
// isn't one.
export function relayAddress(pattern: string | undefined, slug: string): string | null {
  const p = (pattern ?? "").trim();
  if (!slug || !/^[a-z0-9-]+$/.test(slug) || !/^https:\/\/[^/]*\{slug\}[^/]*\/?$/i.test(p)) return null;
  try {
    const u = new URL(p.replace("{slug}", slug));
    return u.protocol === "https:" && !u.username && !u.password && u.pathname === "/" && !u.search && !u.hash ? `${u.origin}/` : null;
  } catch { return null; }
}

// A sign-in link (or plain address) on this machine, moved to the address the same outpost has for
// the browser (outpostAddress): what goes after the # (the one-time code) is kept.
export const atAddress = (link: string, origin: string) => origin + link.replace(/^[^#]*/, "");

// The chart's own key, for when it's reached through a proxy: kept in `file` (yours alone to read,
// and off limits to the crew's tools, as camp/.token is), made the first time it's asked for.
// null when there's none yet and `make` is false.
export function chartKey(file: string, make = true): string | null {
  try {
    const kept = readFileSync(file, "utf8").trim();
    if (/^[0-9a-f]{48}$/.test(kept)) return kept;
  } catch { /* none yet */ }
  if (!make) return null;
  const fresh = randomBytes(24).toString("hex");
  writeAtomic(file, fresh + "\n", { mode: 0o600 });
  return fresh;
}

// An outpost the chart starts is told where the chart is (CAMP_CHART), so its header can offer the
// way back. Only the chart's own shape of address is taken: this machine, a port, nothing after.
export function chartAddress(said: string | undefined): string | null {
  const m = (said ?? "").match(/^http:\/\/(?:127\.0\.0\.1|localhost):(\d{4,5})\/$/);
  return m && Number(m[1]) >= 1024 && Number(m[1]) <= 65535 ? m[0] : null;
}

// The sign-in link in a line an outpost printed ("…is up: http://localhost:4748/#k=…"), if any.
// An outpost prints its code only when it's told the chart is reading (CAMP_SIGN_IN_LINK=1,
// signin-print.service.ts) or it has a terminal; one started elsewhere prints its plain address.
export function signInLinkIn(line: string): string | null {
  return line.match(/http:\/\/(?:127\.0\.0\.1|localhost):\d+\/#k=[0-9a-f]+/)?.[0] ?? null;
}

export type OutpostFacts = { crew: number | null; lastActive: number | null; since: number | null };

const mtime = (file: string) => { try { return statSync(file).mtimeMs; } catch { return null; } };

// What the chart says about an outpost before you enter it: how many are in its crew, when it
// last did anything, and when it was made. Counts and dates only, never what its records say.
// The crew is the six built in (src/config/builtin.ts) plus the ones you added, which are all that
// camp/crew.json holds; an entry there with a built-in's handle goes on as that one (crew.service.ts).
export function outpostFacts(dir: string): OutpostFacts {
  let crew: number | null = null;
  const file = join(dir, campFile("crew.json"));
  if (existsSync(file)) {
    try {
      const j = JSON.parse(readFileSync(file, "utf8"));
      if (Array.isArray(j?.crew)) {
        const added = new Set(j.crew.map((m: { id?: unknown }) => String(m?.id ?? "")).filter((id: string) => id && !(BUILT_IN as readonly string[]).includes(id)));
        crew = BUILT_IN.length + added.size;
      }
    } catch { /* unreadable: say nothing */ }
  } else if (existsSync(campOf(dir))) crew = BUILT_IN.length; // set up, nobody added yet

  const active = (["feed.jsonl", "quest-log.jsonl", "threads.jsonl"] as const).map((f) => mtime(join(dir, campFile(f)))).filter((t): t is number => t !== null);
  let since: number | null = null;
  try { since = statSync(join(dir, OUTPOST_FILE)).birthtimeMs || null; } catch { /* Mae has no outpost.json until it's renamed */ }
  return { crew, lastActive: active.length ? Math.max(...active) : null, since };
}

// How many runs are going in the outpost in `dir`, by the queue it keeps on disk as it works
// (stores/queuefile.store.ts): what stopping the outpost now would cut off. Read from the file, so
// the chart needs no key for it.
export function runsGoing(dir: string): number {
  return loadQueue(join(dir, QUEUE_PATH)).running.length;
}

// The page, with this launch's token in it (or none, for a page served through a proxy: it signs in
// with the chart's key instead). null when ui/dist hasn't been built.
export function hubPage(dist: string, token: string): string | null {
  const file = join(dist, "hub.html");
  return existsSync(file) ? readFileSync(file, "utf8").replace("__HUB_TOKEN__", token) : null;
}
