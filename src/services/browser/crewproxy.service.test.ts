// The crew's proxy by itself, with no Chrome: who it answers, where it connects, and what it won't.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { createServer, request, type IncomingHttpHeaders, type Server } from "node:http";
import { spawn } from "node:child_process";
import { connect, createServer as createTcpServer, Socket } from "node:net";
import { networkInterfaces } from "node:os";
import { forgetLookups, keepOut, resolver } from "./address.service.ts";
import { startCrewProxy, type CrewProxy } from "./crewproxy.service.ts";

type Got = { status: number; headers: IncomingHttpHeaders; raw: string[]; body: string };
const closers: (() => void)[] = [];
after(() => { for (const c of closers) c(); });

// A server on a loopback port that says what it was asked.
async function serve(host = "127.0.0.1", at = 0): Promise<{ port: number; asked: { method: string; url: string; headers: IncomingHttpHeaders; body: string }[]; server: Server }> {
  const asked: { method: string; url: string; headers: IncomingHttpHeaders; body: string }[] = [];
  const server = createServer((req, res) => {
    let body = "";
    req.on("data", (d) => { body += d; });
    req.on("end", () => {
      asked.push({ method: req.method ?? "", url: req.url ?? "", headers: req.headers, body });
      if (req.url === "/events") {
        res.writeHead(200, { "Content-Type": "text/event-stream" });
        res.flushHeaders();
        setTimeout(() => res.write("data: one\n\n"), 30);
        return; // (left open, as an event stream is)
      }
      // (An origin that asks for a proxy's password, as if it were one.)
      if (req.url === "/as-a-proxy") { res.writeHead(407, { "Proxy-Authenticate": 'Basic realm="not the proxy"', "Proxy-Authentication-Info": "x" }); return res.end("give me the proxy's password"); }
      if (req.url === "/authenticate-later") { res.writeHead(200, { "Proxy-Authenticate": 'Basic realm="not the proxy"' }); return res.end("ok"); }
      res.writeHead(req.url === "/missing" ? 404 : 200, [["Set-Cookie", "a=1"], ["Set-Cookie", "b=2"], ["Content-Type", "text/plain"], ["X-Was", req.method ?? ""]] as never);
      res.end(`${req.method} ${req.url} ${body}`);
    });
  });
  await new Promise<void>((ok, no) => { server.once("error", no); server.listen(at, host, ok); });
  closers.push(() => { server.closeAllConnections(); server.close(); });
  return { port: (server.address() as { port: number }).port, asked, server };
}

const auth = (p: CrewProxy, password = p.password) => `Basic ${Buffer.from(`${p.username}:${password}`).toString("base64")}`;

// Ask the proxy for a page, as Chrome does: the whole address on the request line.
function through(p: CrewProxy, url: string, o: { method?: string; body?: string; headers?: Record<string, string>; password?: string | null; firstBytes?: boolean } = {}): Promise<Got | { closed: true }> {
  return new Promise((ok) => {
    const u = /^http:/.test(url) ? new URL(url) : null;
    const req = request({
      host: "127.0.0.1", port: p.port, method: o.method ?? "GET", path: url, agent: false,
      headers: { Host: u?.host ?? `127.0.0.1:${p.port}`, ...(o.password === null ? {} : { "Proxy-Authorization": auth(p, o.password ?? p.password) }), ...(o.body ? { "Content-Length": String(Buffer.byteLength(o.body)) } : {}), ...o.headers },
    });
    req.on("error", () => ok({ closed: true }));
    req.on("response", (res) => {
      let body = "";
      const done = () => ok({ status: res.statusCode ?? 0, headers: res.headers, raw: res.rawHeaders, body });
      res.on("data", (d) => { body += d; if (o.firstBytes) { done(); req.destroy(); } });
      res.on("end", done);
      res.on("error", () => ok({ closed: true }));
    });
    req.end(o.body);
  });
}

// Ask it for a tunnel, as Chrome does for https and for a WebSocket.
function tunnel(p: CrewProxy, to: string, password: string | null = p.password): Promise<{ status: number; socket: Socket }> {
  return new Promise((ok, no) => {
    const req = request({ host: "127.0.0.1", port: p.port, method: "CONNECT", path: to, agent: false, headers: { Host: to, ...(password === null ? {} : { "Proxy-Authorization": auth(p, password) }) } });
    req.on("error", no);
    req.on("connect", (res, socket) => { socket.on("error", () => {}); ok({ status: res.statusCode ?? 0, socket }); });
    req.end();
  });
}
const getOver = (socket: Socket, host: string) => new Promise<string>((ok) => {
  let got = "";
  socket.on("data", (d) => { got += d; });
  socket.on("close", () => ok(got));
  socket.write(`GET /over-a-tunnel HTTP/1.1\r\nHost: ${host}\r\nConnection: close\r\n\r\n`);
});

async function started(seams: Parameters<typeof startCrewProxy>[0] = {}): Promise<CrewProxy> {
  const p = await startCrewProxy(seams);
  closers.push(() => p.stop());
  return p;
}

test("it answers nobody who doesn't have the name and password made for this start of it, and nothing is connected to for them", async () => {
  const site = await serve();
  const dialed: string[] = [];
  const p = await started({ dial: (address, port) => { dialed.push(`${address}:${port}`); return connect({ host: address, port }); } });
  const other = await started();
  assert.notEqual(p.password, other.password);
  for (const password of [null, "", "guess", other.password, p.password.slice(0, -1), `${p.password}x`]) {
    const got = await through(p, `http://127.0.0.1:${site.port}/x`, { password });
    assert.ok("status" in got && got.status === 407, `a page with ${password === null ? "no password" : JSON.stringify(password)}`);
    assert.match(String(got.headers["proxy-authenticate"]), /^Basic /);
    const t = await tunnel(p, `127.0.0.1:${site.port}`, password);
    assert.equal(t.status, 407, "a tunnel");
    t.socket.destroy();
  }
  assert.deepEqual(dialed, []);
  assert.equal(site.asked.length, 0);
  // It's a proxy and nothing else: asked for a page of its own, it has none (a page in some browser can ask this much).
  for (const path of ["/", "/json/version"]) {
    const got = await through(p, path);
    assert.ok("status" in got && got.status === 400, path);
    const unsigned = await through(p, path, { password: null });
    assert.ok("status" in unsigned && unsigned.status === 407, path);
  }
  assert.deepEqual(dialed, []);
});

test("a page asked for through it comes back as the server sent it, and the server is asked what the page asked", async () => {
  const site = await serve();
  const p = await started();
  const got = await through(p, `http://127.0.0.1:${site.port}/a/b?c=d%20e&f`, { headers: { Cookie: "x=1", "Proxy-Connection": "keep-alive" } });
  assert.ok("status" in got);
  assert.equal(got.status, 200);
  assert.equal(got.body, "GET /a/b?c=d%20e&f ");
  assert.deepEqual(got.headers["set-cookie"], ["a=1", "b=2"]);
  assert.equal(got.headers["x-was"], "GET");
  const asked = site.asked[0];
  assert.equal(asked.headers.host, `127.0.0.1:${site.port}`);
  assert.equal(asked.headers.cookie, "x=1");
  // (What was said to the proxy stays with the proxy: its password above all.)
  assert.equal(asked.headers["proxy-authorization"], undefined);
  assert.equal(asked.headers["proxy-connection"], undefined);

  const posted = await through(p, `http://127.0.0.1:${site.port}/form`, { method: "POST", body: "name=mae&n=2" });
  assert.ok("status" in posted && posted.body === "POST /form name=mae&n=2");
  const missing = await through(p, `http://127.0.0.1:${site.port}/missing`);
  assert.ok("status" in missing && missing.status === 404);
  // An event stream's first event comes while the stream is still open.
  const first = await through(p, `http://127.0.0.1:${site.port}/events`, { firstBytes: true });
  assert.ok("status" in first && first.body === "data: one\n\n");

  // A tunnel carries whatever is put through it, to the same server.
  const t = await tunnel(p, `127.0.0.1:${site.port}`);
  assert.equal(t.status, 200);
  assert.match(await getOver(t.socket, `127.0.0.1:${site.port}`), /^HTTP\/1\.1 200 [\s\S]*GET \/over-a-tunnel \r\n/);
});

test("nothing is connected to where the crew is kept out: a door by its address, by a name that leads to it, and the proxy's own port", async () => {
  const door = await serve(), site = await serve();
  const letIn = keepOut(door.port, "a door of the outpost's");
  const was = resolver.lookup;
  resolver.lookup = async (host) => (host === "door.test" || host === "site.test" ? ["127.0.0.1"] : host === "both.test" ? ["93.184.216.34", "127.0.0.1"] : []);
  forgetLookups();
  const dialed: string[] = [];
  const p = await started({ dial: (address, port) => { dialed.push(`${address}:${port}`); return connect({ host: address, port }); } });
  try {
    for (const host of ["127.0.0.1", "localhost", "[::1]", "[::ffff:127.0.0.1]", "door.test", "both.test", "0.0.0.0", "127.1", "2130706433", "0x7f.0.0.1"]) {
      assert.deepEqual(await through(p, `http://${host}:${door.port}/secret`), { closed: true }, `a page at ${host}`);
      const posted = await through(p, `http://${host}:${door.port}/secret`, { method: "POST", body: "x" });
      assert.deepEqual(posted, { closed: true }, `a POST to ${host}`);
      const t = await tunnel(p, `${host}:${door.port}`);
      assert.equal(t.status, 403, `a tunnel to ${host}`);
      t.socket.destroy();
    }
    // A door that listens on this machine's other addresses is the same door: its IPv6 one, and the one it has on the network.
    const lan = Object.values(networkInterfaces()).flat().find((a) => a && !a.internal && a.family === "IPv4")?.address;
    // (On the proxy's own number, where it can be: the two holds on that port mustn't undo each other.)
    const six = await serve("::1", p.port).catch(() => serve("::1")).catch(() => null);
    const letIn6 = six ? keepOut(six.port, "a door of the outpost's") : () => {};
    try {
      for (const to of [...(six ? [`[::1]:${six.port}`, `localhost:${six.port}`, `[0:0:0:0:0:0:0:1]:${six.port}`] : []), ...(lan ? [`${lan}:${door.port}`] : [])]) {
        assert.deepEqual(await through(p, `http://${to}/secret`), { closed: true }, to);
        const t = await tunnel(p, to);
        assert.equal(t.status, 403, to);
        t.socket.destroy();
      }
      assert.equal(six?.asked.length ?? 0, 0);
    } finally { letIn6(); }
    for (const to of [`127.0.0.1:${p.port}`, `localhost:${p.port}`, "169.254.169.254:80", "metadata.google.internal:80", "[fe80::1]:80"]) {
      assert.deepEqual(await through(p, `http://${to}/`), { closed: true }, to);
      const t = await tunnel(p, to);
      assert.equal(t.status, 403, to);
      t.socket.destroy();
    }
    assert.deepEqual(dialed, []);
    assert.equal(door.asked.length, 0);
    // The same machine on a port that isn't a door is the crew's to open, by address or by a name
    // only the proxy's own lookup knows: it connects to the address it checked, not to the name.
    for (const host of ["127.0.0.1", "localhost", "site.test"]) {
      const got = await through(p, `http://${host}:${site.port}/ok`);
      assert.ok("status" in got && got.status === 200, host);
      assert.equal(site.asked.at(-1)?.headers.host, `${host}:${site.port}`);
    }
    const t = await tunnel(p, `site.test:${site.port}`);
    assert.equal(t.status, 200);
    t.socket.destroy();
    for (const d of dialed) assert.match(d, new RegExp(`^(127\\.0\\.0\\.1|0:0:0:0:0:0:0:1):${site.port}$`));
  } finally { resolver.lookup = was; forgetLookups(); letIn(); }
});

test("a name that leads somewhere else the second time it's asked: each connection goes to an address checked for it, and to a door never", async () => {
  const door = await serve(), outside = await serve();
  const letIn = keepOut(door.port, "a door of the outpost's");
  const was = resolver.lookup;
  let asks = 0;
  resolver.lookup = async () => (asks++ === 0 ? ["93.184.216.34"] : ["127.0.0.1"]);
  forgetLookups();
  const dialed: string[] = [];
  // (The address out on the web is played by a server here; what matters is which address the proxy went to.)
  const p = await started({ dial: (address, port) => { dialed.push(`${address}:${port}`); return connect({ host: "127.0.0.1", port: address === "93.184.216.34" ? outside.port : port }); } });
  try {
    const first = await through(p, `http://flip.test:${door.port}/`);
    assert.ok("status" in first && first.status === 200);
    // Asked again within the time the answer is kept: not looked up again, so there's no second answer to differ.
    await through(p, `http://flip.test:${door.port}/`);
    assert.equal(asks, 1);
    assert.deepEqual(dialed, [`93.184.216.34:${door.port}`, `93.184.216.34:${door.port}`]);
    // Once it's asked again and says the door: refused, by the page and by the tunnel.
    forgetLookups();
    assert.deepEqual(await through(p, `http://flip.test:${door.port}/`), { closed: true });
    const t = await tunnel(p, `flip.test:${door.port}`);
    assert.equal(t.status, 403);
    t.socket.destroy();
    assert.equal(dialed.length, 2);
    assert.equal(door.asked.length, 0);
    assert.equal(outside.asked.length, 2);
  } finally { resolver.lookup = was; forgetLookups(); letIn(); }
});

test("what can't be reached says so: a port nothing listens on, a name there isn't, a server that never answers", async () => {
  const gone = await serve();
  const closed = gone.port;
  gone.server.close();
  await new Promise((ok) => setTimeout(ok, 20));
  const was = resolver.lookup;
  resolver.lookup = async (host) => (host === "two.test" ? ["127.0.0.1"] : []);
  forgetLookups();
  const site = await serve();
  // (The first address of a name never answers; the second is the server.)
  let dials = 0;
  const p = await started({ within: 60, dial: (address, port) => (dials++ === 0 && port === site.port ? new Socket() : connect({ host: address, port })) });
  try {
    const refused = await through(p, `http://127.0.0.1:${closed}/`);
    assert.ok("status" in refused && refused.status === 502);
    assert.match(refused.body, new RegExp(`couldn't reach 127\\.0\\.0\\.1:${closed}: the connection was refused`));
    const unknown = await through(p, "http://nowhere.test/");
    assert.ok("status" in unknown && unknown.status === 502);
    assert.match(unknown.body, /there's no such name/);
    for (const to of [`127.0.0.1:${closed}`, "nowhere.test:443"]) {
      const t = await tunnel(p, to);
      assert.equal(t.status, 502, to);
      t.socket.destroy();
    }
    // An address that doesn't answer is given up on, and the next one the name has is tried.
    const second = await through(p, `http://localhost:${site.port}/second`);
    assert.ok("status" in second && second.status === 200, JSON.stringify(second));
  } finally { resolver.lookup = was; forgetLookups(); }
});

test("an answer that can't be passed on is a 502 from the proxy, and nothing of it gets past the proxy into the process", async () => {
  // A server that says exactly these bytes, whatever it's asked.
  const answers: Record<string, string> = {
    "a header value with a control character": "HTTP/1.1 200 OK\r\nX-Bad: a\x01b\r\nContent-Length: 2\r\n\r\nhi",
    "a header name with a space": "HTTP/1.1 200 OK\r\nX Bad: 1\r\nContent-Length: 2\r\n\r\nhi",
    "a status text with a control character": "HTTP/1.1 200 O\x01K\r\nContent-Length: 2\r\n\r\nhi",
    "a status below 100": "HTTP/1.1 99 Odd\r\nContent-Length: 2\r\n\r\nhi",
    "a status of 999": "HTTP/1.1 999 Odd\r\nContent-Length: 2\r\n\r\nhi",
    "a change of protocol nobody asked for": "HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n\r\n",
    "a length and chunks at once": "HTTP/1.1 200 OK\r\nContent-Length: 2\r\nTransfer-Encoding: chunked\r\n\r\n2\r\nhi\r\n0\r\n\r\n",
    "not HTTP at all": "\x16\x03\x01\x00\x05hello",
    "nothing": "",
    "a status text and a header in Latin-1": "HTTP/1.1 200 \xd6sterreich\r\nX-Name: caf\xe9\r\nContent-Length: 2\r\n\r\nhi",
    "an ordinary answer": "HTTP/1.1 200 OK\r\nContent-Length: 2\r\n\r\nhi",
  };
  let which = "";
  const up = createTcpServer((c) => { c.on("error", () => {}); c.once("data", () => { if (answers[which]) c.write(Buffer.from(answers[which], "latin1")); setTimeout(() => c.destroy(), 100); }); });
  await new Promise<void>((ok) => up.listen(0, "127.0.0.1", ok));
  closers.push(() => up.close());
  const port = (up.address() as { port: number }).port;
  const p = await started();
  const escaped: unknown[] = [];
  const caught = (e: unknown) => { escaped.push(e); };
  process.on("uncaughtException", caught);
  try {
    const got: Record<string, number | "closed"> = {};
    for (which of Object.keys(answers)) {
      const r = await through(p, `http://127.0.0.1:${port}/x`);
      got[which] = "status" in r ? r.status : "closed";
      if ("status" in r && r.status === 502) assert.match(r.body, new RegExp(`^The outpost couldn't (reach|pass on what) 127\\.0\\.0\\.1:${port}`), which);
      await new Promise((ok) => setImmediate(ok)); // (what would escape does so a turn later)
    }
    assert.deepEqual(escaped.map((e) => (e as NodeJS.ErrnoException).code ?? String(e)), [], "nothing was thrown past the proxy");
    for (const one of ["a header value with a control character", "a header name with a space", "a status text with a control character", "a status below 100", "a change of protocol nobody asked for", "not HTTP at all", "nothing"]) assert.equal(got[one], 502, one);
    assert.equal(got["an ordinary answer"], 200);
    assert.equal(got["a status text and a header in Latin-1"], 200, "what Chrome would take is still passed on");
    // (The rest are answered one way or the other; what matters is that they were.)
    // A tunnel carries bytes and reads none of them; what can go wrong with one is a connection
    // broken off at either end, and that ends the tunnel and nothing else.
    which = "";
    const far = new Promise<Socket>((ok) => up.once("connection", ok));
    const t = await tunnel(p, `127.0.0.1:${port}`);
    assert.equal(t.status, 200);
    t.socket.on("error", () => {});
    const shut = new Promise((ok) => t.socket.once("close", ok));
    (await far).resetAndDestroy();
    await shut;
    const far2 = new Promise<Socket>((ok) => up.once("connection", ok));
    const t2 = await tunnel(p, `127.0.0.1:${port}`);
    const farShut = new Promise((ok) => far2.then((c) => c.once("close", ok)));
    t2.socket.on("error", () => {});
    t2.socket.write("\x16\x03\x01 not a hello");
    t2.socket.resetAndDestroy();
    await farShut;
    await new Promise((ok) => setImmediate(ok));
    assert.deepEqual(escaped.map((e) => (e as NodeJS.ErrnoException).code ?? String(e)), [], "nor by a tunnel broken off at either end");
    // And it still serves.
    which = "an ordinary answer";
    const after = await through(p, `http://127.0.0.1:${port}/again`);
    assert.ok("status" in after && after.status === 200 && after.body === "hi");
  } finally { process.removeListener("uncaughtException", caught); }
});

test("a server that asks for a proxy's password isn't taken for the proxy: its 407 isn't passed on, nor its Proxy-Authenticate", async () => {
  const site = await serve();
  const p = await started();
  const got = await through(p, `http://127.0.0.1:${site.port}/as-a-proxy`);
  assert.ok("status" in got);
  assert.equal(got.status, 502);
  assert.match(got.body, /asked for a proxy's password/);
  assert.equal(got.headers["proxy-authenticate"], undefined);
  assert.equal(site.asked.length, 1);
  // Nor is the header passed on with any other answer.
  const later = await through(p, `http://127.0.0.1:${site.port}/authenticate-later`);
  assert.ok("status" in later && later.status === 200 && later.body === "ok");
  assert.equal(later.headers["proxy-authenticate"], undefined);
});

test("stopped while a connection is still being made, it keeps nothing waiting: the request ends and the process is free to go", { timeout: 60_000 }, async () => {
  // Here: the request it was making for ends as it stops, not when the wait for the connection would have.
  const p = await started({ dial: () => new Socket() }); // (a connection that's never made)
  const site = await serve();
  const asked = through(p, `http://127.0.0.1:${site.port}/never`);
  await new Promise((ok) => setTimeout(ok, 100));
  const at = Date.now();
  p.stop();
  await asked;
  assert.ok(Date.now() - at < 2000, `the request ended ${Date.now() - at} ms after the stop`);

  // And in a process of its own, which ends by itself once it has stopped the proxy (the wait is ten seconds).
  const script = `
    import { Socket, connect } from "node:net";
    const { startCrewProxy } = await import(${JSON.stringify(new URL("./crewproxy.service.ts", import.meta.url).href)});
    const p = await startCrewProxy({ dial: () => new Socket() });
    const c = connect(p.port, "127.0.0.1", () => c.write("GET http://127.0.0.1:9/ HTTP/1.1\\r\\nHost: 127.0.0.1:9\\r\\nProxy-Authorization: Basic " + Buffer.from(p.username + ":" + p.password).toString("base64") + "\\r\\n\\r\\n"));
    c.on("error", () => {});
    setTimeout(() => { p.stop(); c.destroy(); console.log("stopped " + Date.now()); }, 300);
    process.on("exit", () => console.log("ended " + Date.now()));`;
  const child = spawn(process.execPath, ["--import", "tsx", "--input-type=module", "-e", script], { stdio: ["ignore", "pipe", "pipe"] });
  let said = "";
  child.stdout.on("data", (d) => { said += d; });
  child.stderr.on("data", (d) => { said += d; });
  const code = await new Promise((ok) => { const kill = setTimeout(() => { child.kill("SIGKILL"); ok("killed"); }, 30_000); child.on("exit", (c) => { clearTimeout(kill); ok(c); }); });
  assert.equal(code, 0, said);
  const stopped = Number(/stopped (\d+)/.exec(said)?.[1]), ended = Number(/ended (\d+)/.exec(said)?.[1]);
  assert.ok(ended - stopped < 3000, `the process ended ${ended - stopped} ms after the stop`);
});

test("what's allowed is asked again while a connection is open: the first piece that isn't to pass ends it, and is passed on to neither side", async () => {
  // A server that says what it was sent, sends when it's told to, and says when it was hung up on.
  const heard: string[] = [], there: Socket[] = [];
  const far = createTcpServer((s) => { there.push(s); s.on("error", () => {}); s.on("data", (d) => heard.push(String(d))); });
  await new Promise<void>((ok) => far.listen(0, "127.0.0.1", ok));
  closers.push(() => { for (const s of there) s.destroy(); far.close(); });
  const at = `127.0.0.1:${(far.address() as { port: number }).port}`;
  let may: () => boolean = () => true;
  const asked: [string, string[]][] = [];
  const HOUR = 3_600_000; // (its own look each second is kept out of what's told apart here)
  const goesOn = (host: string, to: string[]) => { asked.push([host, to]); return may(); };
  let p = await started({ goesOn, every: HOUR });
  const gone = (s: Socket) => new Promise<void>((ok) => { if (s.destroyed) ok(); else s.once("close", () => ok()); });
  const until = async (ok: () => boolean) => { while (!ok()) await new Promise((r) => setTimeout(r, 5)); };
  // One of each, open and already used: a tunnel, and a page whose answer is still coming.
  const opened = async (kind: "tunnel" | "page") => {
    may = () => true; heard.length = 0;
    const n = there.length;
    let got = "";
    const near = kind === "tunnel" ? (await tunnel(p, at)).socket : connect(p.port, "127.0.0.1");
    near.on("error", () => {});
    near.on("data", (d) => { got += d; });
    near.write(kind === "tunnel" ? "before" : `POST http://${at}/ HTTP/1.1\r\nHost: ${at}\r\nProxy-Authorization: ${auth(p)}\r\nContent-Length: 100\r\n\r\nbefore`);
    await until(() => heard.join("").endsWith("before"));
    there[n].write(kind === "tunnel" ? "answer" : "HTTP/1.1 200 OK\r\nContent-Length: 100\r\n\r\nanswer");
    await until(() => got.endsWith("answer"));
    return { near, far: there[n], got: () => got };
  };
  for (const kind of ["tunnel", "page"] as const) {
    for (const [how, no] of [["no", () => false], ["it can't be known", () => { throw new Error("the settings can't be read"); }]] as const) {
      const out = await opened(kind);
      may = no;
      out.near.write("after");
      await Promise.all([gone(out.near), gone(out.far)]);
      assert.ok(heard.join("").endsWith("before"), `${kind}, ${how}: sent on`);
      const back = await opened(kind);
      may = no;
      back.far.write("after");
      await Promise.all([gone(back.near), gone(back.far)]);
      assert.ok(back.got().endsWith("answer"), `${kind}, ${how}: handed back`);
    }
  }
  assert.deepEqual(asked[0], ["127.0.0.1", ["127.0.0.1"]]);

  // And told that it has changed, with nothing being said on either: both are closed there and then.
  for (const kind of ["tunnel", "page"] as const) {
    const idle = await opened(kind);
    p.sweep();
    assert.ok(!idle.near.destroyed && !idle.far.destroyed, `${kind}: still allowed, it's left alone`);
    may = () => false;
    p.sweep();
    await Promise.all([gone(idle.near), gone(idle.far)]);
    assert.ok(heard.join("").endsWith("before") && idle.got().endsWith("answer"), kind);
  }
  // And told nothing, with nothing said: its own look finds it.
  p = await started({ goesOn, every: 5 });
  for (const kind of ["tunnel", "page"] as const) {
    const idle = await opened(kind);
    may = () => false;
    await Promise.all([gone(idle.near), gone(idle.far)]);
  }
});

test("a request let through isn't connected for once it's not allowed any more, and one that's just been connected for says nothing", async () => {
  const site = await serve();
  const at = `127.0.0.1:${site.port}`;
  const dialed: string[] = [];
  // Which goes first is said here and not by the clock: `asked` turns it off as the route is answered, `made` as a connection is made.
  let allowed = true, asked = () => {}, made = (_s: Socket) => {}, lost = false;
  const p = await started({
    route: async () => { asked(); return { to: lost ? ["127.0.0.2", "127.0.0.1"] : ["127.0.0.1"] }; },
    goesOn: () => allowed,
    dial: (address, port) => {
      dialed.push(address);
      const s = address === "127.0.0.2" ? new Socket() : connect({ host: address, port });
      made(s);
      return s;
    },
  });
  const both = async (what: string) => {
    for (const kind of ["page", "tunnel"] as const) {
      allowed = true; dialed.length = 0;
      if (kind === "page") assert.deepEqual(await through(p, `http://${at}/x`), { closed: true }, `${what}, ${kind}`);
      else await assert.rejects(tunnel(p, at), `${what}, ${kind}`);
    }
  };
  asked = () => { allowed = false; };
  await both("off before it's connected for");
  assert.deepEqual(dialed, []);
  asked = () => {};
  made = (s) => { s.once("connect", () => { allowed = false; }); };
  await both("off as it's connected");
  assert.deepEqual(dialed, ["127.0.0.1"]);
  // Off while the first of two addresses is waited for: that wait ends, and the second isn't tried.
  lost = true;
  made = () => { setImmediate(() => { allowed = false; p.sweep(); }); };
  await both("off with an address left to try");
  assert.deepEqual(dialed, ["127.0.0.2"]);
  assert.equal(site.asked.length, 0);
});

test("stopped, it's gone: nothing listens, what was open through it is closed, and its port is no longer a door", async () => {
  const site = await serve();
  const p = await startCrewProxy();
  const { crewRefusal } = await import("./address.service.ts");
  assert.match(crewRefusal(`http://127.0.0.1:${p.port}/`) ?? "", /the port your browser's own requests go out through/);
  const t = await tunnel(p, `127.0.0.1:${site.port}`);
  const closed = new Promise((ok) => t.socket.once("close", ok));
  p.stop();
  p.stop();
  await closed;
  assert.deepEqual(await through(p, `http://127.0.0.1:${site.port}/`), { closed: true });
  assert.equal(crewRefusal(`http://127.0.0.1:${p.port}/`), null);
});
