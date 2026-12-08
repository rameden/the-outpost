// The star chart: the way into the app, one command for every outpost.  npm start
//
// Starts a small server on this machine (port 4700; HUB_PORT to choose) and opens its page: a
// star chart with a star for each outpost (Mae, and those in ~/Outposts). Pick one to read about
// it, then Launch: the outpost's own server is started here, and the page goes to it, signed in.
//
//   npm start               the chart, opened in your browser
//   npm start -- --no-open  just print its address
//   npm start -- --dev      outposts start with the page reloading as you edit (like npm run ui)
//   npm start -- --prod     outposts start from the production build, dist/server.js under plain
//                           node (npm run prod builds it, then runs this)
//   --in-app                the desktop app started it (desktop/main.ts), so it may ask the app
//                           to start again after an update
//
// Outposts started from the chart run under this command: what they print shows here with their
// name in front, and stopping this (Ctrl-C) stops them. One that was already running by itself
// (npm run ui, npm run outpost -- start, launchd) is shown as running, and opened with a sign-in link
// asked of it.
//
// The chart keeps no outpost's key. To get you in, it passes on the one-time sign-in link the
// outpost's own server prints (src/services/outposts/hub.service.ts). For one started elsewhere it
// reads that outpost's key just long enough to ask it for a one-time link, as npm run outpost -- link
// does, and neither keeps the key nor sends it to the page. From this machine, only its own page can
// ask it for anything: each launch has a token, written into the page as it's served.
//
// From another machine (in LAN mode, CAMP_LAN=1 as for an outpost, or through the relay,
// scripts/relay/relay.sh chart) the page carries no token, and everything it asks takes the chart's
// own key (camp/.chart-key), which a one-time sign-in link sets in the browser (npm start -- --link).
// An outpost it sends you into is at the address that browser has for it: its port on the name you
// came in on, or its relay address. See hub.service.ts.
//
//   npm start -- --link     a one-time sign-in link for the running chart, for another machine
//
// Updates: the page's Updates panel asks here how far this checkout is behind what's been merged,
// and moves it forward (src/services/outposts/update.service.ts). What's running keeps its code
// until it starts again. Started by the desktop app, or kept running as a job (launchd or systemd,
// scripts/relay/service.sh: OUTPOST_SUPERVISED=1), the chart can do that too, after an update or
// whenever it's asked (Restart in the Updates panel, or npm start -- --restart on its machine): it
// stops its outposts and exits with RESTART_EXIT, the app or the job starts it again on the new
// code, and it starts the outposts it had going again (camp/.chart-again.json). Under a plain
// npm start there's nothing to start it again, so the page says to.
//
// Outposts are started from the chart and nothing else. Kept running as a job, the chart keeps
// that note of what it has going all the time, not only as it restarts: an outpost is noted when
// the chart starts it and dropped when it's stopped from the page, so whatever was going starts
// again whenever the chart does (the machine started up, its job was stopped and started).
//
//   npm start -- --restart  ask the running chart to start again, as its page's Restart does

import { spawn, type ChildProcess } from "node:child_process";
import { randomBytes } from "node:crypto";
import http from "node:http";
import { createConnection } from "node:net";
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { openDoor } from "../src/services/outposts/doors.service.ts";
import { hubTokenIn, stopsIn } from "../desktop/quitting.ts";
import { HUB_PORT, tailnetNameFor, atAddress, chartKey, hubAccess, hubHostOk, hubLanSettings, hubPage, hubProxyNames, hubRoute, outpostAddress, outpostFacts, runsGoing, signInLinkIn, type HubRoute } from "../src/services/outposts/hub.service.ts";
import { addressOf } from "../src/services/outposts/access.service.ts";
import { outpostSlug, outpostsHome } from "../src/config/outpost.ts";
import { campFile } from "../src/config/paths.ts";
import { SIGN_IN_LINK_ENV } from "../src/services/outposts/signin-print.service.ts";
import { readJsonFile } from "../src/utils/atomic.ts";
import { sameSecret } from "../src/utils/hash.ts";
import type { Releases } from "../src/services/outposts/releases.service.ts";
import { headNow, updater } from "../src/services/outposts/update.service.ts";
import { ASSET_CACHE, UI_CSP, UI_DIST, UI_NOT_BUILT, uiAsset } from "../src/services/outposts/ui-files.service.ts";
import { ROOT, buildPage, writeReleaseNotesNow, create, listening, outposts, signInLink, spawnOutpost, needServerBuild, type Place, type RunMode } from "./outpost.ts";

// What src/services/outposts/releases.service.ts keeps, read as a file: importing that module would hold the terminal open (scripts/release-notes.ts).
const RELEASES_FILE = join(ROOT, campFile("releases.json"));
const readReleases = (): Releases => {
  const r = readJsonFile(RELEASES_FILE, null) as Releases | null;
  return r && Array.isArray(r.releases) ? r : { checked: "", repo: "", releases: [] };
};

// The exit that asks the desktop app to start again (desktop/main.ts has the same number).
export const RESTART_EXIT = 75;

const HERE_ID = "_here"; // this checkout's outpost; the others go by their folder's name, which never starts with _
const idOf = (o: Place) => (o.dir === ROOT ? HERE_ID : basename(o.dir));
// Its slug on the relay, as scripts/relay/outpost.sh has it: mae for this checkout's, else from its name.
const slugOf = (o: Place) => (o.dir === ROOT ? "mae" : outpostSlug(o.name));
const SIGN_IN_MINUTES = 10;
const KEY_FILE = (root: string) => join(root, campFile(".chart-key"));
// The outposts it had going when it was asked to restart, to start again once it's back.
const AGAIN_FILE = (root: string) => join(root, campFile(".chart-again.json"));

// Does something answer on this port at this address of this machine? (The one a browser on the
// network reached the chart at: an outpost started without LAN mode listens on 127.0.0.1 alone.)
const answersAt = (address: string, port: number) => new Promise<boolean>((done) => {
  const s = createConnection({ host: address.replace(/^::ffff:/, ""), port });
  s.setTimeout(400);
  s.once("connect", () => { s.destroy(); done(true); });
  s.once("error", () => done(false));
  s.once("timeout", () => { s.destroy(); done(false); });
});

// An outpost this command started.
type Kid = {
  child: ChildProcess;
  base: string;                              // where its page is, once it has said
  waiting: ((link: string | null) => void)[]; // launches waiting on its next sign-in link
  tail: string[];                            // the last things it printed, for when it fails to start
};

export function startHub({
  port = HUB_PORT, mode = "src" as RunMode, log = (s: string) => console.log(s), root = ROOT, restart = null as (() => void) | null,
  proxied = hubProxyNames(), relay = process.env.HUB_RELAY, keyFile = KEY_FILE(root), againFile = AGAIN_FILE(root),
  lan = hubLanSettings(root), reachable = answersAt, remember = false, tailnet = process.env.HUB_TAILNET ?? "",
} = {}) {
  const access = hubAccess(lan);
  const token = randomBytes(24).toString("hex");
  // This start's own mark, on every answer: a page waiting through a restart knows it's back when it changes.
  const boot = randomBytes(6).toString("hex");
  // The key for a browser elsewhere: read (or made) when it's first needed, so a chart that's never
  // reached through a proxy never makes one.
  let kept: string | null = null;
  const key = () => (kept ??= chartKey(keyFile));
  const keyIfAny = () => (kept ??= chartKey(keyFile, false));
  const codes = new Map<string, number>(); // one-time sign-in codes → when each lapses
  const newCode = () => {
    const code = randomBytes(16).toString("hex");
    codes.set(code, Date.now() + SIGN_IN_MINUTES * 60_000);
    if (codes.size > 20) codes.delete(codes.keys().next().value!); // the oldest unused ones lapse
    return code;
  };
  const takeCode = (code: string) => { const until = codes.get(code); codes.delete(code); return until !== undefined && Date.now() < until; };
  const addressFor = (route: HubRoute, o: Place) => outpostAddress(route, { port: o.port, slug: slugOf(o) }, relay);
  // In LAN mode the outposts it starts are on the network too, under the same names.
  const lanFor = access.lan ? { CAMP_LAN: "1", ...(lan.CAMP_NAMES ? { CAMP_NAMES: lan.CAMP_NAMES } : {}) } : {};
  const updates = updater({ root, running: headNow(root), canRestart: !!restart });
  const kids = new Map<string, Kid>();
  const starting = new Map<string, Promise<string>>();
  // remember (a job): the outposts it has going, noted in againFile as they change.
  const going = new Set<string>();
  const note = () => {
    if (!remember) return;
    try { writeFileSync(againFile, JSON.stringify({ ids: [...going] }) + "\n"); }
    catch (e) { log(`Couldn't note the outposts going: ${e instanceof Error ? e.message : String(e)}`); }
  };

  const nextLink = (kid: Kid, ms: number) => new Promise<string | null>((done) => {
    const got = (link: string | null) => { clearTimeout(timer); done(link); };
    const timer = setTimeout(() => { kid.waiting = kid.waiting.filter((w) => w !== got); done(null); }, ms);
    kid.waiting.push(got);
  });

  function run(o: Place): Kid {
    const id = idOf(o);
    // On the tailnet too, when this machine is on one: the name Tailscale Serve hands it requests under.
    const served = tailnetNameFor(tailnet, o.dir === root, o.port);
    const child = spawnOutpost(o, mode, ["pipe", "pipe", "pipe"], { CAMP_CHART: `http://localhost:${port}/`, [SIGN_IN_LINK_ENV]: "1", ...lanFor, ...(served ? { CAMP_PROXY_NAMES: served } : {}) }); // so it prints its sign-in link to us (signin-print.ts)
    const kid: Kid = { child, base: "", waiting: [], tail: [] };
    kids.set(id, kid);
    const read = (stream: NodeJS.ReadableStream | null) => {
      let pending = "";
      stream?.on("data", (chunk: Buffer) => {
        pending += chunk.toString("utf8");
        const lines = pending.split("\n");
        pending = lines.pop() ?? "";
        for (const line of lines) {
          const link = signInLinkIn(line);
          if (link) {
            kid.base = link.replace(/#.*$/, "");
            // A link someone here is waiting for goes to them alone: it works once.
            const first = kid.waiting.shift();
            if (first) { first(link); continue; }
          }
          kid.tail.push(line); if (kid.tail.length > 12) kid.tail.shift();
          log(`[${o.name}] ${line}`);
        }
      });
    };
    read(child.stdout); read(child.stderr);
    // Writing to an outpost that has just gone fails on its pipe a moment later, as an event:
    // with nobody listening for it, that would take the chart and every other outpost down.
    child.stdin?.on("error", () => {});
    child.on("exit", (code) => {
      if (kids.get(id) === kid) kids.delete(id);
      for (const w of kid.waiting.splice(0)) w(null);
      log(`[${o.name}] stopped${code ? ` (exit ${code})` : ""}.`);
    });
    return kid;
  }

  // Where to send the page so it lands in this outpost: a fresh sign-in link, from what it prints
  // when it's one we started, else asked of it with its key (a window with no address bar and no
  // past visits, like the desktop app's, has no other way in). If that asking fails, its plain
  // address: a browser that has been there before opens it by itself.
  async function launch(o: Place): Promise<string> {
    const id = idOf(o);
    const plain = `http://localhost:${o.port}/`;
    const ours = kids.get(id);
    if (ours && ours.base) {
      // Enter in an outpost's terminal prints a new link: press it for them.
      const wait = nextLink(ours, 4000);
      // (One that's on its way out has no pipe to write to: the wait below then gives its plain address.)
      try { if (ours.child.stdin?.writable) ours.child.stdin.write("\n"); } catch { /* it has gone */ }
      return (await wait) ?? ours.base;
    }
    if (starting.has(id)) { await starting.get(id); return launch(o); }
    if (await listening(o.port)) {
      // Never longer than a few seconds: an outpost that's stuck still gets its plain address.
      let timer: NodeJS.Timeout | undefined;
      const late = new Promise<string>((done) => { timer = setTimeout(() => done(plain), 4000); });
      try { return await Promise.race([signInLink(o).catch(() => plain), late]); } finally { clearTimeout(timer); }
    }
    const kid = run(o);
    const up = nextLink(kid, 120_000).then((link) => {
      if (link) return link;
      const said = kid.tail.slice(-6).join("\n");
      if (kid.child.exitCode === null) kid.child.kill("SIGTERM");
      throw new Error(`Outpost ${o.name} didn't start.${said ? `\n${said}` : ""}`);
    });
    starting.set(id, up);
    try {
      const link = await up;
      going.add(id); note();
      return link;
    } finally { starting.delete(id); }
  }

  const stop = (id: string) => new Promise<void>((done) => {
    const kid = kids.get(id);
    if (!kid || kid.child.exitCode !== null) return done();
    const hard = setTimeout(() => kid.child.kill("SIGKILL"), 8000);
    kid.child.once("exit", () => { clearTimeout(hard); done(); });
    kid.child.kill("SIGTERM");
  });

  // route: the way the page asking came, so each outpost says where it is for that page.
  async function chart(route: HubRoute = { via: "here" }) {
    const all = outposts();
    const up = await Promise.all(all.map((o) => listening(o.port)));
    return {
      home: outpostsHome(),
      outposts: all.map((o, i) => {
        const id = idOf(o);
        return { id, name: o.name, description: o.description ?? "", port: o.port, dir: o.dir, here: o.dir === ROOT, running: up[i], starting: starting.has(id), ours: kids.has(id), ...outpostFacts(o.dir), ...(route.via !== "here" ? { address: addressFor(route, o) } : {}) };
      }),
    };
  }

  const send = (res: http.ServerResponse, status: number, body: unknown, type = "application/json") => {
    res.writeHead(status, { "content-type": type, "cache-control": "no-store", "x-content-type-options": "nosniff", "referrer-policy": "no-referrer", "x-chart-boot": boot });
    res.end(type === "application/json" ? JSON.stringify(body) : String(body));
  };
  const readJson = async (req: http.IncomingMessage) => {
    const chunks: Buffer[] = []; let size = 0;
    for await (const c of req) { size += c.length; if (size > 10_000) throw new Error("Request too large"); chunks.push(c); }
    try { return chunks.length ? JSON.parse(Buffer.concat(chunks).toString("utf8")) ?? {} : {}; } catch { return {}; }
  };

  const answer = async (req: http.IncomingMessage, res: http.ServerResponse) => {
    try {
      if (!hubHostOk(req.headers.host, port, proxied, access.names)) return send(res, 403, { error: "Bad host" });
      const route = hubRoute(req, port, proxied);
      const here = route.via === "here";
      const linkHow = route.via === "relay" ? "scripts/relay/relay.sh chart link" : "npm start -- --link";
      const path = new URL(req.url ?? "/", "http://x").pathname;
      if (req.method === "GET" && path === "/") {
        // (Served elsewhere, it has no token in it: it signs in with the chart's key.)
        const page = hubPage(UI_DIST, here ? token : "");
        if (!page) return send(res, 503, UI_NOT_BUILT, "text/plain; charset=utf-8");
        res.setHeader("content-security-policy", UI_CSP);
        return send(res, 200, page, "text/html; charset=utf-8");
      }
      if (req.method === "GET" && path.startsWith("/assets/")) {
        const asset = uiAsset(path, undefined, String(req.headers["accept-encoding"] ?? ""));
        if (!asset) return send(res, 404, { error: "Not found" });
        res.writeHead(200, { "content-type": asset.type, "cache-control": ASSET_CACHE, vary: "accept-encoding", ...(asset.encoding ? { "content-encoding": asset.encoding } : {}), "x-content-type-options": "nosniff" });
        return res.end(asset.body);
      }
      // A sign-in code for the chart's key: once. { code } → { key }. (Only for a browser elsewhere: here the page has its token.)
      if (req.method === "POST" && path === "/api/login") {
        const code = String((await readJson(req)).code ?? "");
        if (!takeCode(code)) return send(res, 401, { error: `That sign-in link has been used or has lapsed. Make a new one on the chart's machine: ${linkHow}` });
        return send(res, 200, { key: key() });
      }
      // From here: this launch's token (the page's) or the key (npm start -- --link). From elsewhere: the key alone.
      const given = req.headers["x-hub-token"];
      const chartsKey = keyIfAny();
      const authed = (here && sameSecret(given, token)) || (!!chartsKey && sameSecret(given, chartsKey));
      if (!authed) return send(res, 401, here
        ? { error: "This page is from an earlier launch. Reload it." }
        : { error: `Sign in to the star chart with a link made on its machine: ${linkHow}`, signIn: true });
      if (req.method === "GET" && path === "/api/outposts") return send(res, 200, await chart(route));
      // Release notes (src/services/outposts/releases.service.ts): what changed in Outpost itself, kept in this checkout's camp/. The page's
      // drawer reads them; Check now writes the next ones from the pull requests merged since.
      if (req.method === "GET" && path === "/api/releases") return send(res, 200, readReleases());
      // What stopping the chart now would stop: the outposts it started, each with the runs going
      // in it. The desktop app asks before it quits (desktop/main.ts), to warn before cutting one off.
      // Updates: how far behind this checkout is (fetched afresh with ?fresh=1, else at most every half hour).
      if (req.method === "GET" && path === "/api/update") return send(res, 200, await updates.status(new URL(req.url ?? "/", "http://x").searchParams.has("fresh")));
      if (req.method === "GET" && path === "/api/quitting") return send(res, 200, { stops: outposts().filter((o) => kids.has(idOf(o))).map((o) => ({ name: o.name, runs: runsGoing(o.dir) })) });
      if (req.method !== "POST") return send(res, 404, { error: "Not found" });
      const body = await readJson(req);
      const pick = () => outposts().find((o) => idOf(o) === String(body.id ?? ""));
      // { } → { link, minutes }: a one-time sign-in link for a browser elsewhere, at the address it was
      // asked through (a proxy's name, over HTTPS; a name on the network), else this machine's
      // (npm start -- --link and relay.sh chart link put the address for elsewhere in front of it).
      if (path === "/api/login/link") {
        const origin = route.via === "relay" && proxied.includes(route.host) ? `https://${route.host}/`
          : route.via === "lan" ? addressOf(route.name, port) : `http://localhost:${port}/`;
        key(); // (made now, if it's the first time)
        return send(res, 200, { link: `${origin}#k=${newCode()}`, minutes: SIGN_IN_MINUTES });
      }
      if (path === "/api/releases/refresh") { await writeReleaseNotesNow(); return send(res, 200, readReleases()); }
      if (path === "/api/update") {
        try { return send(res, 200, await updates.apply()); }
        catch (e) { return send(res, 409, { error: e instanceof Error ? e.message : String(e), status: await updates.status() }); }
      }
      if (path === "/api/restart") {
        if (!restart) return send(res, 409, { error: "The star chart was started in a terminal: stop it there (Ctrl-C) and run npm start again." });
        const again = [...new Set([...kids.keys(), ...starting.keys()])];
        try { writeFileSync(againFile, JSON.stringify({ ids: again }) + "\n"); }
        catch (e) { log(`Couldn't note the outposts to start again: ${e instanceof Error ? e.message : String(e)}`); }
        log(`Starting again: stopping the outposts started here${again.length ? ", to start them again once it's back" : ""}.`);
        send(res, 200, { restarting: true, boot });
        setImmediate(restart);
        return;
      }
      if (path === "/api/launch") {
        const o = pick();
        if (!o) return send(res, 404, { error: "That outpost isn't on the chart any more." });
        // The way in is the outpost's address for that browser: from elsewhere, not this machine's;
        // from here, localhost, whatever name the outpost's own link gives it.
        const at = addressFor(route, o);
        if (!at) return send(res, 409, { error: `Outpost ${o.name} has no address through the relay: the star chart's job needs HUB_RELAY (scripts/relay/relay.sh chart install).` });
        let url: string;
        try { url = await launch(o); }
        catch (e) { return send(res, 500, { error: e instanceof Error ? e.message : String(e) }); }
        // Across the network, the outpost has to be listening there too: one the chart started is
        // (it's given LAN mode), one started elsewhere without it isn't.
        if (route.via === "lan" && !(await reachable(req.socket.localAddress ?? "", o.port))) {
          return send(res, 409, { error: `Outpost ${o.name} isn't reachable from the network: it was started without LAN mode. Stop it where it was started and launch it from here, or start it with CAMP_LAN=1.` });
        }
        return send(res, 200, { url: atAddress(url, at) });
      }
      if (path === "/api/stop") {
        const o = pick();
        if (!o || !kids.has(idOf(o))) return send(res, 409, { error: "That outpost wasn't started from the chart, so it's stopped where it was started." });
        await stop(idOf(o));
        going.delete(idOf(o)); note();
        return send(res, 200, await chart(route));
      }
      if (path === "/api/new") {
        try { const o = create(String(body.name ?? ""), undefined, String(body.description ?? "")); return send(res, 200, { id: idOf(o), ...(await chart(route)) }); }
        catch (e) { return send(res, 400, { error: (e instanceof Error ? e.message : String(e)).replace(/: npm run outpost.*$/, ".") }); }
      }
      return send(res, 404, { error: "Not found" });
    } catch (e) {
      send(res, 500, { error: e instanceof Error ? e.message : String(e) });
    }
  };
  // In LAN mode on one address (CAMP_HOST), a second listener keeps it on 127.0.0.1 for this machine.
  const servers = [http.createServer(answer), ...(access.lan && access.listen !== "0.0.0.0" && access.listen !== "127.0.0.1" ? [http.createServer(answer)] : [])];

  const close = async () => {
    await Promise.all([...kids.keys()].map(stop));
    await Promise.all(servers.map((s) => new Promise<void>((done) => { if (!s.listening) return done(); s.close(() => done()); })));
  };
  const listenOn = (s: http.Server, at: string, on: number) => new Promise<number>((done, fail) => {
    s.once("error", fail);
    s.listen(on, at, () => { s.off("error", fail); done((s.address() as { port: number }).port); });
  });
  const listen = async () => {
    // Reachable from elsewhere, the key is there from the start, for npm start -- --link to ask with.
    if (proxied.length || access.lan) key();
    // Port 0 takes a free one from the system (the tests do, so two never land on the same port):
    // what it got is the port from then on, for the host check and the outposts it starts.
    port = await listenOn(servers[0], access.listen, port);
    if (servers[1]) await listenOn(servers[1], "127.0.0.1", port);
    return `http://localhost:${port}/`;
  };
  // After a restart (or, kept as a job, whenever it starts): start the outposts it had going again,
  // each on its own, so one that fails doesn't hold up the rest. What it started, by name. A job
  // keeps the note, now of what came back; otherwise it's used once.
  const bringBack = async () => {
    const was = readJsonFile(againFile, null) as { ids?: unknown } | null;
    if (!was) return [];
    if (!remember) rmSync(againFile, { force: true });
    const ids = Array.isArray(was.ids) ? was.ids.filter((x): x is string => typeof x === "string") : [];
    const all = outposts();
    const back = ids.map((id) => all.find((o) => idOf(o) === id)).filter((o): o is Place => !!o);
    const done = await Promise.all(back.map((o) => launch(o).then(() => { going.add(idOf(o)); return o.name; }, (e) => { log(`Couldn't start Outpost ${o.name} again: ${e instanceof Error ? e.message : String(e)}`); return null; })));
    note();
    const names = done.filter((n): n is string => !!n);
    if (names.length) log(`Started again: ${names.join(", ")}.`);
    return names;
  };
  return { listen, close, bringBack, token, key, access };
}

function openInBrowser(url: string) {
  const [cmd, args] = process.platform === "darwin" ? ["open", [url]] : ["xdg-open", [url]];
  try { spawn(cmd, args as string[], { stdio: "ignore", detached: true }).on("error", () => {}).unref(); } catch { /* the address is printed too */ }
}

// npm start -- --link: a one-time sign-in link for another machine, asked of the chart that's running
// here with its key, at each address it's reached by from elsewhere. Good once, for ten minutes.
async function printLink(port: number) {
  let key = "";
  try { key = readFileSync(KEY_FILE(ROOT), "utf8").trim(); } catch { /* none yet */ }
  const access = hubAccess(hubLanSettings(ROOT));
  const proxied = hubProxyNames();
  if (!access.lan && !proxied.length) throw new Error("The star chart is for this machine alone: turn on LAN mode (CAMP_LAN=1 in .env, or HUB_LAN=1) or the relay (scripts/relay/relay.sh chart) and start it again.");
  if (!key) throw new Error("The star chart has no key yet: it makes one when it starts in LAN mode or behind the relay. Start it again.");
  let r: Response;
  try { r = await fetch(`http://127.0.0.1:${port}/api/login/link`, { method: "POST", headers: { "x-hub-token": key, "content-type": "application/json" }, body: "{}" }); }
  catch { throw new Error(`The star chart isn't running on port ${port}: start it with npm start.`); }
  const j = (await r.json().catch(() => ({}))) as { link?: string; error?: string };
  if (!r.ok || !j.link) throw new Error(j.error ?? `The star chart answered ${r.status}.`);
  const at = [...(access.lan ? access.names.map((n) => addressOf(n, port)) : []), ...proxied.map((n) => `https://${n}/`)];
  console.log(`Sign in to the star chart from another machine (once, within ten minutes), at whichever address that machine reaches:`);
  for (const a of at) console.log(`   ${atAddress(j.link, a)}`);
}

// npm start -- --restart: asked on the chart's machine (over SSH, say), the way its page asks:
// with the token its page carries for this machine. A run going in one of its outposts would be
// cut off, so that waits for --anyway.
async function askRestart(port: number, anyway: boolean) {
  const at = `http://127.0.0.1:${port}/`;
  let token: string | null = null;
  try { token = hubTokenIn(await (await fetch(at)).text()); }
  catch { throw new Error(`The star chart isn't running on port ${port}: start it with npm start.`); }
  if (!token) throw new Error("The star chart's page isn't built, so there's nothing to ask it with. Start it again by hand.");
  const ask = (path: string, post = false) => fetch(`${at}${path}`, { method: post ? "POST" : "GET", headers: { "x-hub-token": token, "content-type": "application/json" }, ...(post ? { body: "{}" } : {}) });
  const stops = stopsIn(await (await ask("api/quitting")).json().catch(() => null));
  const runs = stops.reduce((n, x) => n + x.runs, 0);
  if (runs && !anyway) throw new Error(`${runs} run${runs === 1 ? " is" : "s are"} going (${stops.filter((x) => x.runs).map((x) => x.name).join(", ")}), and restarting now would cut ${runs === 1 ? "it" : "them"} off. Wait, or: npm start -- --restart --anyway`);
  const r = await ask("api/restart", true);
  const j = (await r.json().catch(() => ({}))) as { error?: string };
  if (!r.ok) throw new Error(j.error ?? `The star chart answered ${r.status}.`);
  console.log(`The star chart is starting again${stops.length ? `, and with it ${stops.map((x) => x.name).join(", ")}` : ""}.`);
}

async function main(args: string[]) {
  const port = Number(process.env.HUB_PORT ?? HUB_PORT);
  if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new Error("HUB_PORT takes a number from 1024 to 65535.");
  if (args.includes("--link")) return printLink(port);
  if (args.includes("--restart")) return askRestart(port, args.includes("--anyway"));
  const taken = outposts().find((o) => o.port === port);
  if (taken) throw new Error(`Port ${port} is Outpost ${taken.name}'s. Set HUB_PORT to another.`);
  const mode: RunMode = args.includes("--dev") ? "dev" : args.includes("--prod") ? "prod" : "src";
  if (mode === "prod") needServerBuild(); // npm run prod has just built the page and the server
  else { const built = buildPage(); if (built !== 0) process.exit(built); }
  // Started by the desktop app, or kept running as a job: restarting is stopping the outposts and
  // exiting with the code that asks it to start again. (A job starts it again whatever the code.)
  let closing = false;
  const restart = () => { if (closing) return; closing = true; void hub.close().then(() => process.exit(RESTART_EXIT)); };
  const job = process.env.OUTPOST_SUPERVISED === "1";
  const kept = args.includes("--in-app") || job;
  const hub = startHub({ port, mode, restart: kept ? restart : null, remember: job });
  let url: string;
  try { url = await hub.listen(); }
  catch (e) {
    if ((e as NodeJS.ErrnoException).code === "EADDRINUSE") throw new Error(`Port ${port} is taken: the star chart may already be up at http://localhost:${port}/. Or set HUB_PORT to another.`);
    throw e;
  }
  // Where it is, for the outposts it didn't start (HUB_PORT may be anything): their crews' browsers are kept out of it.
  openDoor({ port, what: "chart" });
  console.log(`🔭 The star chart is up: ${url}${mode === "prod" ? " (outposts run the production build)" : ""}`);
  console.log("   Pick an outpost there to launch it. Ctrl-C here stops the chart and the outposts it started.");
  if (hub.access.lan) {
    const names = hub.access.names.map((n) => addressOf(n, port));
    console.log(`   ⚠️  LAN mode: other machines on this network can reach it${names.length ? ` (${names.join(", ")})` : ", but this machine has no network address just now"}. Sign in there with a link from: npm start -- --link`);
  }
  const proxied = hubProxyNames();
  if (proxied.length) console.log(`   Through the relay: https://${proxied[0]}/ (sign in with a link from: scripts/relay/relay.sh chart link)`);
  if (!args.includes("--no-open")) openInBrowser(url);
  // The chart holds the outposts it started, so one stray error (a socket that reset) is said and
  // it carries on, as an outpost's own server does (src/server.ts), instead of taking them all down.
  process.on("uncaughtException", (err) => console.error("💥 Unexpected error (the star chart keeps running):", err));
  process.on("unhandledRejection", (err) => console.error("💥 Unhandled rejection (the star chart keeps running):", err));
  // However it ends (Ctrl-C, `kill`, a closed terminal window), the outposts it started end with it.
  for (const sig of ["SIGINT", "SIGTERM", "SIGHUP"] as const) process.on(sig, () => { if (closing) return; closing = true; void hub.close().then(() => process.exit(0)); });
  // Back from a restart, or (a job) started at all: the outposts it had going start again.
  void hub.bringBack();
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).catch((e) => { console.error(e instanceof Error ? e.message : String(e)); process.exit(1); });
}
