// The crew's proxy by itself, with no Chrome: who it answers, where it connects, and what it won't.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { createServer, request, type IncomingHttpHeaders, type Server } from "node:http";
import { connect, type Socket } from "node:net";
import { forgetLookups, keepOut, resolver } from "./address.service.ts";
import { startCrewProxy, type CrewProxy } from "./crewproxy.service.ts";

type Got = { status: number; headers: IncomingHttpHeaders; raw: string[]; body: string };
const closers: (() => void)[] = [];
after(() => { for (const c of closers) c(); });

// A server on a loopback port that says what it was asked.
async function serve(): Promise<{ port: number; asked: { method: string; url: string; headers: IncomingHttpHeaders; body: string }[]; server: Server }> {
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
      res.writeHead(req.url === "/missing" ? 404 : 200, [["Set-Cookie", "a=1"], ["Set-Cookie", "b=2"], ["Content-Type", "text/plain"], ["X-Was", req.method ?? ""]] as never);
      res.end(`${req.method} ${req.url} ${body}`);
    });
  });
  await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok));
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
  const p = await started({ within: 60, dial: (address, port) => (dials++ === 0 && port === site.port ? connect({ host: "10.255.255.1", port: 9 }) : connect({ host: address, port })) });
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
