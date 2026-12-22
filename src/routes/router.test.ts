// The route table's listener: a POST's body read into the fields its route names, and the one
// place a handler's errors are answered. A table of this test's own, on a port of its own.
import { after, test } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { connect } from "node:net";
import { enterSandbox } from "../../tests/helpers/sandbox.ts";
import { holdPort } from "../../tests/helpers/port.ts";

enterSandbox("router");
// (Held, listening, until the server below takes it over: tests/helpers/port.ts.)
const held = await holdPort();
const { port } = held;
process.env.CAMP_PORT = String(port);

const { get, post, guard, listener, router } = await import("./router.ts");
const { TOKEN } = await import("../services/outposts/key.service.ts");
const { recentErrors } = await import("../stores/errlog.store.ts");
const { fixableOr, refuse, send } = await import("../utils/http.ts");
const { flag, sent, text, whole } = await import("../utils/body.ts");
const { fixable } = await import("../utils/errors.ts");
const { WENT_THROUGH } = await import("../utils/once.ts");
const { askWithKey, proofFor, seal } = await import("../utils/keyedask.ts");

const boom = () => { throw new Error("It broke."); };
const server = http.createServer(listener([
  post("/echo", { id: text, on: flag, member: sent }, ({ res, body }) => send(res, 200, body)),
  post("/whole", whole, ({ res, body }) => send(res, 200, body)),
  post("/none", ({ res, body }) => send(res, 200, { body: body === undefined ? "nothing" : body })),
  post("/refuses", { id: text }, ({ body }) => { throw refuse(404, `No such thing as ${body.id}.`); }),
  post("/refuses-502", () => { throw refuse(502, "They didn't answer."); }),
  post("/fault", boom),
  post("/own-status", () => { throw Object.assign(new Error("The provider said no."), { status: 401 }); }),
  post("/fails-400", boom, { fails: 400 }),
  post("/fails-rule", { fix: flag }, ({ body }) => { throw body.fix ? fixable("Put it right.") : new Error("Not yours to fix."); }, { fails: fixableOr(502) }),
  post("/fails-refuses", () => { throw refuse(409, "Not now."); }, { fails: 400 }),
  post("/fails-own-status", () => { throw Object.assign(new Error("Upstream said 404."), { status: 404 }); }, { fails: 502 }),
  post("/fails-502-reads", { id: text }, boom, { fails: 502 }),
  get("/read", boom, { fails: 400 }),
  get("/read/refuses", () => { throw refuse(404, "Not found"); }),
  post("/group/", () => { throw refuse(404, "Not found"); }, { match: "prefix" }),
  post("/group/one", { id: text }, ({ res, body }) => send(res, 200, { one: body.id })),
  post("/proved", ({ res, sealKey }) => send(res, 200, sealKey ? seal(sealKey, 200, { proved: true }) : { proved: false }), { raw: true, byProof: true }),
  post("/unproved", ({ res, sealKey }) => send(res, 200, { sealKey: !!sealKey }), { raw: true }),
  post("/counted", { id: text }, async ({ res, body }) => { const n = ++counted; await slow; send(res, 200, { n, id: body.id }); }),
  post("/counted-refuses", { id: text }, ({ res }) => { if (++refused === 1) throw refuse(409, "Not yet."); send(res, 200, { n: refused }); }),
  post("/counted-fault", () => { faults++; throw new Error("It broke."); }, { fails: 502 }),
  post("/counted-pieces", ({ res }) => { pieces++; res.writeHead(200, { "content-type": "application/json" }); res.write("{\"n\":"); res.end(`${pieces}}`); }),
  post("/counted-own", ({ res }) => send(res, 200, { n: ++own }), { ownKey: true }),
  post("/counted-long", ({ res }) => send(res, 200, { n: ++long, list: "x".repeat(600_000) })),
]));
let counted = 0, refused = 0, faults = 0, pieces = 0, own = 0, long = 0;
let slow: Promise<void> = Promise.resolve();
await new Promise<void>((ok) => server.listen(held.server, ok));
after(() => { server.close(); server.closeAllConnections(); });

async function ask(method: "GET" | "POST", path: string, body?: unknown): Promise<[number, any]> {
  const r = await fetch(`http://127.0.0.1:${port}${path}`, {
    method, headers: { "x-camp-token": TOKEN, ...(method === "POST" ? { "content-type": "application/json" } : {}) },
    ...(method === "POST" ? { body: typeof body === "string" ? body : JSON.stringify(body ?? {}) } : {}),
  });
  return [r.status, await r.json()];
}
const onFile = () => recentErrors(200).filter((e) => e.source.startsWith("route:")).map((e) => e.source);

test("a handler is given the fields its route names, read the way it says", async () => {
  assert.deepEqual(await ask("POST", "/echo", { id: 7, on: "yes", member: { name: "x" }, extra: 1 }), [200, { id: "7", on: true, member: { name: "x" } }]);
  assert.deepEqual(await ask("POST", "/echo", {}), [200, { id: "", on: false }]);
  assert.deepEqual(await ask("POST", "/whole", { a: 1, b: [2] }), [200, { a: 1, b: [2] }]);
});

test("a body that isn't a JSON object is a 400 where the route reads fields, and nothing to a route that reads none", async () => {
  for (const raw of ["null", "5", "\"text\"", "[]"]) {
    assert.deepEqual(await ask("POST", "/echo", raw), [400, { error: "The request has to be a JSON object." }], raw);
    assert.deepEqual(await ask("POST", "/whole", raw), [400, { error: "The request has to be a JSON object." }], raw);
    assert.deepEqual(await ask("POST", "/none", raw), [200, { body: "nothing" }], raw);
  }
  assert.deepEqual(await ask("POST", "/echo", "{not json"), [400, { error: "The request wasn't valid JSON." }]);
  // Told so before it's told there's no such route, as it always was.
  assert.deepEqual(await ask("POST", "/nowhere", "{not json"), [400, { error: "The request wasn't valid JSON." }]);
  assert.deepEqual(await ask("POST", "/nowhere", "null"), [404, { error: "Not found" }]);
});

test("a refusal is answered with its status and its sentence, and isn't put on file", async () => {
  assert.deepEqual(await ask("POST", "/refuses", { id: "x" }), [404, { error: "No such thing as x." }]);
  assert.deepEqual(await ask("POST", "/refuses-502"), [502, { error: "They didn't answer." }]);
  assert.deepEqual(await ask("GET", "/read/refuses"), [404, { error: "Not found" }]);
  assert.deepEqual(onFile(), []);
});

test("what a handler throws is answered by its route's rule, and isn't put on file", async () => {
  assert.deepEqual(await ask("POST", "/fails-400"), [400, { error: "It broke." }]);
  assert.deepEqual(await ask("GET", "/read"), [400, { error: "It broke." }]);
  assert.deepEqual(await ask("POST", "/fails-rule", { fix: true }), [400, { error: "Put it right." }]);
  assert.deepEqual(await ask("POST", "/fails-rule", { fix: false }), [502, { error: "Not yours to fix." }]);
  // A refusal keeps its own status under a rule; a status some other error happens to carry doesn't.
  assert.deepEqual(await ask("POST", "/fails-refuses"), [409, { error: "Not now." }]);
  assert.deepEqual(await ask("POST", "/fails-own-status"), [502, { error: "Upstream said 404." }]);
  // The body is checked before the handler, so the rule has no say in it.
  assert.deepEqual(await ask("POST", "/fails-rule", "null"), [400, { error: "The request has to be a JSON object." }]);
  assert.deepEqual(await ask("POST", "/fails-502-reads", { id: { toString: 1 } }), [400, { error: "The request's \"id\" can't be read as text." }]);
  assert.deepEqual(await ask("POST", "/fails-502-reads", { id: "a" }), [502, { error: "It broke." }]);
  assert.deepEqual(onFile(), []);
});

test("a field no text can be made of is a 400 before the handler runs, and isn't put on file", async () => {
  assert.deepEqual(await ask("POST", "/echo", { id: { toString: 1 } }), [400, { error: "The request's \"id\" can't be read as text." }]);
  // Only a field read as text: one handed on as sent is the handler's to look at.
  assert.deepEqual(await ask("POST", "/echo", { member: { toString: 1 } }), [200, { id: "", on: false, member: { toString: 1 } }]);
  assert.deepEqual(onFile(), []);
});

test("with no rule, what a handler throws is a 500 put on file, whatever status the error carries", async () => {
  assert.deepEqual(await ask("POST", "/fault"), [500, { error: "It broke." }]);
  assert.deepEqual(onFile(), ["route:/fault"]);
  // Somebody else's 401 (a provider's) is not this server's: the page would sign itself out on one.
  assert.deepEqual(await ask("POST", "/own-status"), [500, { error: "The provider said no." }]);
  assert.deepEqual(onFile(), ["route:/fault", "route:/own-status"]);
});

test("an address no URL can be made of is a 400, and isn't put on file", async () => {
  const before = onFile().length;
  const answer = await new Promise<string>((ok) => {
    let got = "";
    const socket = connect(port, "127.0.0.1", () => socket.write(`GET // HTTP/1.1\r\nhost: 127.0.0.1:${port}\r\nconnection: close\r\n\r\n`));
    socket.on("data", (d) => { got += d; });
    socket.on("close", () => ok(got));
  });
  assert.match(answer, /^HTTP\/1\.1 400 /);
  assert.match(answer, /"error":"Bad request"/);
  assert.equal(onFile().length, before);
});

test("a body cut off half-way is a fault put on file, whether or not the route has a rule", async () => {
  // The headers promise 100 bytes, 9 arrive, and the connection is dropped.
  const cutOff = (path: string) => new Promise<void>((ok) => {
    const socket = connect(port, "127.0.0.1", () => {
      socket.write(`POST ${path} HTTP/1.1\r\nhost: 127.0.0.1:${port}\r\nx-camp-token: ${TOKEN}\r\ncontent-type: application/json\r\ncontent-length: 100\r\n\r\n{"id":"a"`, () => socket.destroy());
    });
    socket.on("close", () => ok());
  });
  const before = onFile().length;
  for (const path of ["/fails-400", "/fails-502-reads", "/echo"]) await cutOff(path);
  for (let i = 0; i < 100 && onFile().length < before + 3; i++) await new Promise((ok) => setTimeout(ok, 20));
  assert.deepEqual(onFile().slice(before).sort(), ["route:/echo", "route:/fails-400", "route:/fails-502-reads"]);
});

test("an exact route under a wider one has its own handler and fields; the wider one answers the rest", async () => {
  assert.deepEqual(await ask("POST", "/group/one", { id: "a" }), [200, { one: "a" }]);
  assert.deepEqual(await ask("POST", "/group/two", { id: "a" }), [404, { error: "Not found" }]);
});

test("a table that asks different things of the same address is refused as it's read", () => {
  const h = () => {};
  assert.throws(() => router([post("/a/", h, { match: "prefix" }), post("/a/b", h, { public: true })]), /would answer the same address differently/);
  assert.throws(() => router([post("/a/", h, { match: "prefix", localOnly: true }), post("/a/b", h)]), /would answer the same address differently/);
  assert.throws(() => router([guard("/a/", { match: "prefix" }), post("/a/b", h)]), /would answer the same address differently/);
  assert.doesNotThrow(() => router([guard("/a/", { match: "prefix" }), post("/a/b", h, { localOnly: true })]));
  assert.doesNotThrow(() => router([post("/a/", h, { match: "prefix" }), post("/a/b", () => {})]));
  assert.throws(() => router([post("/a", h), post("/a", h)]), /answered twice/);
});

test("only a POST behind the key that has its body read may name its fields", () => {
  const h = () => {};
  assert.throws(() => router([post("/a", { id: text }, h, { raw: true })]), /names its body's fields/);
  assert.throws(() => router([post("/a", { id: text }, h, { public: true })]), /names its body's fields/);
});

test("a route that takes a proof of the key is let in by one, once, and its handler told what to seal under; no other route is", async () => {
  assert.deepEqual(await askWithKey({ port, key: TOKEN, header: "x-camp-proof", method: "POST", path: "/proved" }), { status: 200, body: { proved: true } });
  // (fetch sends the Host it connects to, which the proof covers.)
  const proof = (path: string) => proofFor(TOKEN, { method: "POST", path, host: `127.0.0.1:${port}` }).proof;
  const once = proof("/proved");
  const send = (path: string, p: string) => fetch(`http://127.0.0.1:${port}${path}`, { method: "POST", headers: { "x-camp-proof": p } });
  assert.equal((await send("/proved", once)).status, 200);
  assert.equal((await send("/proved", once)).status, 401, "the same proof again");
  assert.equal((await send("/unproved", proof("/unproved"))).status, 401, "a route that doesn't take one");
  assert.equal((await send("/proved", proof("/unproved"))).status, 401, "a proof made for another route");
  assert.equal((await send("/proved", "k1.0.0.0")).status, 401);
});

test("only an exact POST behind the key that reads no body may take a proof of the key", () => {
  const h = () => {};
  for (const flags of [{}, { raw: true, public: true }, { raw: true, localOnly: true }, { raw: true, bodyLimit: 10 }, { raw: true, match: "prefix" as const }]) {
    assert.throws(() => router([post("/a", h, { byProof: true, ...flags })]), /takes a proof of the key/, JSON.stringify(flags));
  }
  assert.throws(() => router([get("/a", h, { byProof: true })]), /takes a proof of the key/);
  assert.doesNotThrow(() => router([post("/a", h, { raw: true, byProof: true })]));
});

// ---------- A change sent with a key is done once ----------
async function keyed(path: string, key: string, body: unknown = {}): Promise<[number, any]> {
  const r = await fetch(`http://127.0.0.1:${port}${path}`, { method: "POST", headers: { "x-camp-token": TOKEN, "content-type": "application/json", "x-idempotency-key": key }, body: JSON.stringify(body) });
  return [r.status, await r.json()];
}

test("a POST sent again with the same key is answered with the first answer, on any route, also while the first is still being done", async () => {
  let open!: () => void;
  slow = new Promise<void>((ok) => { open = ok; });
  const first = keyed("/counted", "key-aaaa0001", { id: "a" });
  const second = keyed("/counted", "key-aaaa0001", { id: "a" });
  await new Promise((ok) => setTimeout(ok, 30));
  open();
  assert.deepEqual(await first, [200, { n: 1, id: "a" }]);
  assert.deepEqual(await second, [200, { n: 1, id: "a" }]);
  assert.deepEqual(await keyed("/counted", "key-aaaa0001", { id: "a" }), [200, { n: 1, id: "a" }], "and after it has answered");
  assert.equal(counted, 1);
  // Another key, no key, another body under the same key, the same key at another address: each its own.
  assert.deepEqual(await keyed("/counted", "key-aaaa0002", { id: "a" }), [200, { n: 2, id: "a" }]);
  assert.deepEqual(await ask("POST", "/counted", { id: "a" }), [200, { n: 3, id: "a" }]);
  assert.deepEqual(await keyed("/counted", "key-aaaa0001", { id: "b" }), [200, { n: 4, id: "b" }]);
  assert.deepEqual(await keyed("/counted?x=1", "key-aaaa0001", { id: "a" }), [200, { n: 5, id: "a" }]);
  assert.deepEqual(await keyed("/counted", "short", { id: "a" }), [200, { n: 6, id: "a" }], "a key that isn't one is no key");
});

test("a refusal or a fault isn't kept: the same key tried again is done again", async () => {
  assert.deepEqual(await keyed("/counted-refuses", "key-bbbb0001"), [409, { error: "Not yet." }]);
  assert.deepEqual(await keyed("/counted-refuses", "key-bbbb0001"), [200, { n: 2 }]);
  assert.deepEqual(await keyed("/counted-refuses", "key-bbbb0001"), [200, { n: 2 }]);
  assert.deepEqual(await keyed("/counted-fault", "key-bbbb0002"), [502, { error: "It broke." }]);
  assert.deepEqual(await keyed("/counted-fault", "key-bbbb0002"), [502, { error: "It broke." }]);
  assert.equal(faults, 2);
});

test("an answer sent in pieces isn't kept, and a route that reads the key itself is left to it", async () => {
  assert.deepEqual(await keyed("/counted-pieces", "key-cccc0001"), [200, { n: 1 }]);
  assert.deepEqual(await keyed("/counted-pieces", "key-cccc0001"), [200, { n: 2 }]);
  assert.deepEqual(await keyed("/counted-own", "key-cccc0002"), [200, { n: 1 }]);
  assert.deepEqual(await keyed("/counted-own", "key-cccc0002"), [200, { n: 2 }]);
});

test("an answer too long to keep is still done once: its repeat is told it went through", async () => {
  const [status, first] = await keyed("/counted-long", "key-dddd0001");
  assert.equal(status, 200);
  assert.equal((first as { n: number }).n, 1);
  assert.deepEqual(await keyed("/counted-long", "key-dddd0001"), [409, { error: WENT_THROUGH }]);
  assert.equal(long, 1);
});
