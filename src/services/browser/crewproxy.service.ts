// The crew's way out to the network: a small forward proxy on a loopback port, which Chrome is
// told to send everything the crew's browser context asks for through (browser.service.ts gives
// it to that context alone, with loopback addresses going through it too). Whatever made the
// request (a page, a frame, a worker, a service worker, a beacon sent as its page goes, a
// prefetch, a WebSocket), it's a connection here before it's one anywhere else, and this is where
// it's decided: the name is looked up once (crewRoute, address.service.ts), every address it has
// is checked against what the crew is kept out of, and the connection is made to an address that
// was checked. Chrome never looks the name up itself, so there's nothing between the check and
// the connection for a name to change in.
//
// It isn't a proxy for anything else on the machine. It listens on 127.0.0.1 only, and every
// request has to carry a name and password made for this start of it, which only Chrome's crew
// context is given (browser.service.ts answers the proxy's first challenge with them). Its own
// port is one of the addresses the crew is kept out of.
//
// Where a request may go can change while its connection is open (a project's web access turned off),
// so whether it may go on (goesOn) is asked again before each address is tried, once the connection
// is made, and for every piece it carries, either way: the first piece that isn't to pass ends it,
// and nothing of that piece is passed on. sweep() asks it of everything that's under way at once,
// for one nothing is being said on, and is run each second as well, for a change nobody here is told
// of (another process saved it, or the file was edited by hand).
//
// What it doesn't see: anything that isn't TCP by way of an HTTP proxy. WebRTC's UDP would
// go straight out, so Chrome is started with it off (chromeArgs, chrome.service.ts). And it
// connects straight out itself: on a machine that reaches the web only through a proxy of its own,
// crew tabs reach what is local and nothing else.

import { randomBytes, timingSafeEqual } from "node:crypto";
import { STATUS_CODES, createServer, request, type ClientRequest, type IncomingMessage, type ServerResponse } from "node:http";
import { connect, type Socket } from "node:net";
import type { Duplex } from "node:stream";
import { crewRoute, keepOut, type CrewRoute } from "./address.service.js";

export type CrewProxy = {
  port: number;
  server: string; // as Chrome is told of it
  origin: string; // as Chrome names it when it asks for the name and password
  username: string;
  password: string;
  sweep(): void; // what may be gone to has changed: whatever is open to where nothing may go now is closed
  stop(): void;
};

// route: where a name leads, and whether it may be gone to. goesOn: whether a connection made to that
// host, at those addresses, may still carry anything. (dial and within are for tests: how a connection
// is made, and how long one is waited for.)
export type CrewProxySeams = { route?: (host: string, port: number) => Promise<CrewRoute>; goesOn?: (host: string, to: string[]) => boolean; dial?: (address: string, port: number) => Socket; within?: number; every?: number };

const DIAL_MS = 10_000;
const SWEEP_MS = 1000;
const HEADERS_MAX = 256 * 1024; // (what Chrome itself will send)
// What's said to this proxy, or about this connection, and isn't passed on.
const NOT_PASSED = new Set(["proxy-authorization", "proxy-connection", "connection", "keep-alive", "te", "trailer", "upgrade"]);
// (Nor what only a proxy may say: a server that asks for a proxy's password isn't the proxy, and
// Chrome would take its asking for this one's.)
const NOT_PASSED_BACK = new Set(["connection", "keep-alive", "transfer-encoding", "proxy-connection", "proxy-authenticate", "proxy-authentication-info"]);

// A message's headers as they came, less the ones that aren't passed on (and any its Connection header names).
function passed(raw: string[], not: Set<string>): string[] {
  const named = new Set<string>();
  for (let i = 0; i + 1 < raw.length; i += 2) if (raw[i].toLowerCase() === "connection") for (const n of raw[i + 1].split(",")) named.add(n.trim().toLowerCase());
  const out: string[] = [];
  for (let i = 0; i + 1 < raw.length; i += 2) {
    const name = raw[i].toLowerCase();
    if (!not.has(name) && !named.has(name)) out.push(raw[i], raw[i + 1]);
  }
  return out;
}

const why = (e: unknown) => {
  const code = (e as NodeJS.ErrnoException)?.code;
  if (code === "ERR_INVALID_CHAR" || code === "ERR_INVALID_HTTP_TOKEN" || code === "ERR_HTTP_INVALID_STATUS_CODE") return "its answer isn't one that can be passed on";
  return code === "ECONNREFUSED" ? "the connection was refused" : code === "ETIMEDOUT" || /timed out/.test(String((e as Error)?.message)) ? "it didn't answer in time" : code ?? (e instanceof Error ? e.message : String(e));
};

export async function startCrewProxy(seams: CrewProxySeams = {}): Promise<CrewProxy> {
  const username = "crew", password = randomBytes(24).toString("base64url");
  const expected = Buffer.from(`Basic ${Buffer.from(`${username}:${password}`).toString("base64")}`);
  const knows = (req: IncomingMessage) => {
    const said = Buffer.from(String(req.headers["proxy-authorization"] ?? ""));
    return said.length === expected.length && timingSafeEqual(said, expected);
  };
  const route = seams.route ?? ((host: string, port: number) => crewRoute(host, port));
  // (Not known is no.)
  const goesOn = (host: string, to: string[]) => { try { return seams.goesOn?.(host, to) ?? true; } catch { return false; } };
  // What's under way for one request, from when it was let through until its end: the socket it came
  // on, and the one made for it.
  type Line = { up?: Socket; may(): boolean; end(): void };
  const lines = new Set<Line>();
  const line = (host: string, to: string[], from: Duplex, ending?: () => void): Line => {
    let ended = false;
    const l: Line = {
      may: () => !ended && goesOn(host, to),
      end() { ended = true; lines.delete(l); ending?.(); l.up?.destroy(); from.destroy(); },
    };
    lines.add(l);
    return l;
  };
  // Heard before the pipe it's put on is: what's destroyed here is written nothing.
  const gate = (from: { on(event: "data", heard: () => void): unknown }, l: Line) => void from.on("data", () => { if (!l.may()) l.end(); });
  const dialOne = seams.dial ?? ((address: string, port: number) => connect({ host: address, port }));
  const within = seams.within ?? DIAL_MS;
  const open = new Set<Duplex>();
  const timers = new Set<NodeJS.Timeout>(); // the waits on connections being made: none outlives a stop
  let stopped = false;
  const kept = <S extends Duplex>(s: S): S => {
    open.add(s);
    s.on("error", () => {}); // (a connection that breaks is its own end, not this process's)
    s.once("close", () => open.delete(s));
    return s;
  };

  // Connect to the first of these addresses that answers. They're the ones that were checked: no
  // name is given to the system here.
  const dial = (l: Line, to: string[], port: number) => new Promise<Socket>((ok, no) => {
    let i = 0, last: unknown = new Error("it has no address");
    const next = () => {
      if (stopped || i >= to.length) return no(last);
      if (!l.may()) { l.end(); return no(new Error("it may not be gone to any more")); }
      const s = l.up = kept(dialOne(to[i++], port));
      let settled = false;
      const timer = setTimeout(() => s.destroy(Object.assign(new Error("timed out"), { code: "ETIMEDOUT" })), within);
      timer.unref();
      timers.add(timer);
      const settle = () => { settled = true; clearTimeout(timer); timers.delete(timer); };
      const failed = (e: unknown) => { if (settled) return; settle(); s.destroy(); last = e; try { next(); } catch (e2) { no(e2); } };
      s.once("error", failed);
      s.once("close", () => failed(new Error("the connection closed"))); // (stopped, or closed, before it was made)
      s.once("connect", () => { if (settled) return; settle(); s.removeListener("error", failed); ok(s); });
    };
    next();
  });

  // Where a request is to go, by the host and port it names. null: it's answered already.
  const AUTH = { "Proxy-Authenticate": 'Basic realm="Outpost crew browser"' };
  const hostOf = (written: string): string | null => {
    try { return new URL(`http://${written}/`).hostname; } catch { return null; }
  };

  const server = createServer({ maxHeaderSize: HEADERS_MAX, keepAliveTimeout: 30_000, requestTimeout: 0 });

  // A page asked for (http only: anything else comes as a tunnel, below).
  const plain = async (req: IncomingMessage, res: ServerResponse) => {
    // (Whatever goes wrong with this request ends here, as an answer of the proxy's own or a closed
    // connection: a page chooses what its server says, and none of it may reach past the proxy.)
    req.on("error", () => {});
    res.on("error", () => {});
    let answered = false; // the proxy has said its own piece: what happens to the connections after that is nothing more to say
    const answer = (status: number, text: string, more: Record<string, string> = {}) => {
      if (answered) return;
      if (res.headersSent || res.destroyed) return void res.destroy();
      answered = true;
      // (The status text is said outright: a writeHead that threw leaves the text it was given behind.)
      try { res.writeHead(status, STATUS_CODES[status] ?? "", { "Content-Type": "text/plain; charset=utf-8", "Content-Length": Buffer.byteLength(text), Connection: "close", ...more }).end(text); }
      catch { res.destroy(); }
    };
    if (!knows(req)) return answer(407, "", AUTH);
    let u: URL | null = null;
    try { u = /^http:\/\//i.test(req.url ?? "") ? new URL(req.url!) : null; } catch { u = null; }
    if (!u) return answer(400, "This is a proxy: it answers nothing of its own.");
    const port = Number(u.port) || 80;
    const at = `${u.hostname}:${port}`;
    const r = await route(u.hostname, port).catch((): CrewRoute => ({ no: "unchecked" }));
    if (res.destroyed) return;
    // (Refused: nothing is said back, so it reads as the failure it is and not as an answer from there.)
    if ("no" in r) return void req.socket.destroy();
    const l = line(u.hostname, r.to, req.socket, () => { answered = true; });
    res.once("close", () => { lines.delete(l); });
    let up: Socket;
    try {
      if (!r.to.length) throw new Error("there's no such name");
      up = await dial(l, r.to, port);
    } catch (e) { return answer(502, `The outpost couldn't reach ${at}: ${why(e)}.`); }
    if (res.destroyed) return void up.destroy();
    if (!l.may()) return l.end();
    const rest = req.url!.replace(/^http:\/\/[^/?#]*/i, "");
    let out: ClientRequest;
    try {
      out = request({
        createConnection: () => up, setHost: false, method: req.method, // (no agent: the connection is the one made above, and it's this request's alone)
        path: rest.startsWith("/") ? rest : `/${rest}`, headers: passed(req.rawHeaders, NOT_PASSED),
        maxHeaderSize: HEADERS_MAX, insecureHTTPParser: true, // (as forgiving of a dev server's answer as Chrome is)
      });
    } catch (e) { up.destroy(); return answer(502, `The outpost couldn't ask ${at}: ${why(e)}.`); }
    out.on("error", (e) => answer(502, `The outpost couldn't reach ${at}: ${why(e)}.`));
    // (Gone with nothing said: a server that hung up, or one that changed protocol unasked.)
    out.on("close", () => { if (!res.headersSent && !res.destroyed) answer(502, `The outpost couldn't reach ${at}: it closed the connection without an answer.`); });
    out.on("response", (got) => {
      if (!l.may()) return l.end();
      got.on("error", () => { if (!answered) res.destroy(); });
      got.on("aborted", () => { if (!answered) res.destroy(); });
      // The server's answer is forgiven a lot on the way in, and what's handed on has to be an
      // answer all the same: one that can't be written (a header or a status with a character
      // no header may have) is a 502 here. So is a 407, which is a proxy's to give and would be
      // taken for this one's.
      try {
        if (got.statusCode === 407) throw new Error("it asked for a proxy's password, which isn't its to ask for");
        res.writeHead(got.statusCode ?? 502, got.statusMessage, passed(got.rawHeaders, NOT_PASSED_BACK));
        res.flushHeaders(); // (an event stream's headers go before its first event)
        gate(got, l);
        got.pipe(res);
      } catch (e) {
        // The proxy's own answer first: letting go of theirs is heard above as an answer cut short.
        answer(502, `The outpost couldn't pass on what ${at} answered: ${why(e)}.`);
        got.destroy();
        out.destroy();
      }
    });
    res.once("close", () => { answered = true; out.destroy(); up.destroy(); });
    gate(req, l);
    req.pipe(out);
  };
  server.on("request", (req, res) => void plain(req, res).catch(() => res.destroy()));

  // A tunnel asked for (https, and every WebSocket): to host:port, and only to an address that was checked.
  const tunnel = async (req: IncomingMessage, client: Duplex, head: Buffer) => {
    kept(client);
    req.on("error", () => {});
    const say = (line: string, more = "") => void client.end(`HTTP/1.1 ${line}\r\n${more}Content-Length: 0\r\nConnection: close\r\n\r\n`);
    if (!knows(req)) return say("407 Proxy Authentication Required", `Proxy-Authenticate: ${AUTH["Proxy-Authenticate"]}\r\n`);
    const m = /^(.+):(\d{1,5})$/.exec(req.url ?? "");
    const host = m && hostOf(m[1]), port = Number(m?.[2]);
    if (!host || port < 1 || port > 65535) return say("400 Bad Request");
    const r = await route(host, port).catch((): CrewRoute => ({ no: "unchecked" }));
    if ("no" in r) return say("403 Forbidden");
    if (client.destroyed) return;
    const l = line(host, r.to, client);
    client.once("close", () => { lines.delete(l); });
    let up: Socket;
    try {
      if (!r.to.length) throw new Error("there's no such name");
      up = await dial(l, r.to, port);
    } catch { return say("502 Bad Gateway"); }
    if (client.destroyed) return void up.destroy();
    if (!l.may()) return l.end();
    client.write("HTTP/1.1 200 Connection Established\r\n\r\n");
    if (head.length) up.write(head);
    gate(up, l);
    gate(client, l);
    up.pipe(client);
    client.pipe(up);
    up.once("close", () => client.destroy());
    client.once("close", () => up.destroy());
  };
  server.on("connect", (req, client, head) => void tunnel(req, client, head).catch(() => client.destroy()));
  server.on("clientError", (_e, socket) => socket.destroy());

  await new Promise<void>((ok, no) => { server.once("error", no); server.listen(0, "127.0.0.1", () => { server.removeListener("error", no); ok(); }); });
  server.on("error", () => {});
  server.unref();
  const { port } = server.address() as { port: number };
  const sweep = () => { for (const l of [...lines]) if (!l.may()) l.end(); };
  const sweeps = setInterval(sweep, seams.every ?? SWEEP_MS);
  sweeps.unref();
  const letIn = keepOut(port, "the port your browser's own requests go out through");
  return {
    port, username, password,
    server: `http://127.0.0.1:${port}`,
    origin: `http://127.0.0.1:${port}`,
    sweep,
    stop() {
      if (stopped) return;
      stopped = true;
      clearInterval(sweeps);
      for (const t of timers) clearTimeout(t);
      timers.clear();
      letIn();
      server.close();
      server.closeAllConnections();
      for (const s of open) s.destroy();
    },
  };
}
