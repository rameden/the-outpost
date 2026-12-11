// Asking with a proof of a key instead of the key (keyedask.ts): what the server takes, once, and
// what whatever else is on the port gets.
import { test } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { randomBytes } from "node:crypto";
import { AskError, askWithKey, PROOF_WINDOW_MS, proofChecker, proofFor, seal, unseal } from "./keyedask.ts";

const key = randomBytes(24).toString("hex");
const asked = { method: "POST", path: "/api/login/link", host: "localhost:4747", body: "{}" };

test("a proof holds once, for the request it was made for, under the key, and not from before the server started", () => {
  let now = 1_800_000_000_000;
  const check = proofChecker(() => key, now - 1_000, () => now);
  const { proof, sealKey } = proofFor(key, asked, now);
  assert.ok(!proof.includes(key), "the proof isn't the key");
  for (const other of [{ ...asked, method: "GET" }, { ...asked, path: "/api/restart" }, { ...asked, host: "evil.test:4747" }, { ...asked, body: '{"id":"x"}' }]) {
    assert.equal(check(proof, other), null, JSON.stringify(other));
  }
  assert.equal(proofChecker(() => randomBytes(24).toString("hex"), 0, () => now)(proof, asked), null, "another key");
  assert.deepEqual(check(proof, asked), sealKey);
  assert.equal(check(proof, asked), null, "the same proof again");
  // Too old, or made before this server started (passed on across a restart, when its nonces are forgotten).
  const late = proofFor(key, asked, now).proof;
  now += PROOF_WINDOW_MS + 1;
  assert.equal(check(late, asked), null);
  assert.equal(proofChecker(() => key, now, () => now)(proofFor(key, asked, now - 1).proof, asked), null);
  for (const junk of [undefined, "", key, ["k1"], `k1.${now}.${"0".repeat(32)}.${"0".repeat(64)}`]) assert.equal(check(junk, asked), null);
});

test("a sealed answer opens only under its own seal, status and all", () => {
  const { sealKey } = proofFor(key, asked);
  const sealed = seal(sealKey, 200, { link: "http://localhost:4747/#k=abcd" });
  assert.ok(!JSON.stringify(sealed).includes("abcd"));
  assert.deepEqual(unseal(sealKey, sealed), { status: 200, body: { link: "http://localhost:4747/#k=abcd" } });
  assert.equal(unseal(proofFor(key, asked).sealKey, sealed), null, "another ask's seal");
  const tampered = { sealed: sealed.sealed.slice(0, -2) + (sealed.sealed.endsWith("A") ? "BB" : "AA") };
  assert.equal(unseal(sealKey, tampered), null);
  assert.equal(unseal(sealKey, { link: "http://localhost:4747/#k=abcd" }), null, "an answer that isn't sealed");
});

// A listener on the port that isn't the server: it keeps everything it was sent and answers as
// it likes.
function standIn(answer: (req: http.IncomingMessage, res: http.ServerResponse) => void) {
  const heard: string[] = [];
  const server = http.createServer(async (req, res) => {
    let body = "";
    for await (const c of req) body += c;
    heard.push(`${req.method} ${req.url}\n${JSON.stringify(req.headers)}\n${body}`);
    answer(req, res);
  });
  return new Promise<{ port: number; heard: string[]; close: () => Promise<void> }>((done) => server.listen(0, "127.0.0.1", () => done({
    port: (server.address() as { port: number }).port, heard,
    close: () => new Promise((shut) => { server.closeAllConnections(); server.close(() => shut()); }),
  })));
}

test("asked of a stand-in on the port, the key is never sent, and what it answers is refused", async () => {
  const answers: [string, (req: http.IncomingMessage, res: http.ServerResponse) => void][] = [
    ["a plain answer", (_q, res) => { res.writeHead(200, { "content-type": "application/json" }); res.end(JSON.stringify({ link: "http://localhost:1/#k=00" })); }],
    ["a refusal", (_q, res) => { res.writeHead(401); res.end(JSON.stringify({ error: "Missing or wrong camp token" })); }],
    ["a seal it made up", (_q, res) => { res.end(JSON.stringify(seal(randomBytes(32), 200, { link: "x" }))); }],
    ["something not JSON", (_q, res) => { res.end("hello"); }],
  ];
  for (const [what, answer] of answers) {
    const s = await standIn(answer);
    try {
      await assert.rejects(askWithKey({ port: s.port, key, header: "x-camp-proof", method: "POST", path: "/api/login/link" }), (e) => e instanceof AskError && e.why === "unproven", what);
      assert.equal(s.heard.length, 1, `${what}: asked once, then nothing more`);
      assert.ok(!s.heard[0].includes(key), `${what}: the key wasn't sent`);
    } finally { await s.close(); }
  }
});

test("asked of the server that holds the key, the answer comes back opened; with nothing on the port, it says so", async () => {
  const check = proofChecker(() => key);
  const s = await standIn((req, res) => {
    const sealKey = check(req.headers["x-hub-proof"], { method: req.method!, path: req.url!, host: req.headers.host!, body: '{"id":"work"}' });
    res.end(JSON.stringify(sealKey ? seal(sealKey, 202, { started: "work" }) : { error: "no" }));
  });
  try {
    assert.deepEqual(await askWithKey({ port: s.port, key, header: "x-hub-proof", path: "/api/launch", body: { id: "work" } }), { status: 202, body: { started: "work" } });
    assert.ok(!s.heard[0].includes(key));
  } finally { await s.close(); }
  await assert.rejects(askWithKey({ port: s.port, key, header: "x-hub-proof", path: "/" }), (e) => e instanceof AskError && e.why === "down");
});

test("a listener that passes the ask on to the real server learns neither the key nor the answer, and can't ask again with it", async () => {
  const check = proofChecker(() => key);
  const real = await standIn((req, res) => {
    const sealKey = check(req.headers["x-camp-proof"], { method: req.method!, path: req.url!, host: req.headers.host!, body: "" });
    res.writeHead(sealKey ? 200 : 401);
    res.end(JSON.stringify(sealKey ? seal(sealKey, 200, { link: "http://localhost:4747/#k=0123456789abcdef" }) : { error: "Missing or wrong camp token" }));
  });
  // In front of it: everything it's sent goes on to the real one, and every answer comes back, both kept.
  const saw: string[] = [];
  let last: { method: string; url: string; headers: http.IncomingHttpHeaders } | null = null;
  const pass = (m: string, url: string, headers: http.IncomingHttpHeaders) => new Promise<{ status: number; text: string }>((done) => {
    const out = http.request({ host: "127.0.0.1", port: real.port, method: m, path: url, headers }, (r) => {
      let text = ""; r.on("data", (d) => (text += d)); r.on("end", () => done({ status: r.statusCode!, text }));
    });
    out.end();
  });
  const relay = await standIn(async (req, res) => {
    last = { method: req.method!, url: req.url!, headers: req.headers };
    const a = await pass(req.method!, req.url!, req.headers);
    saw.push(JSON.stringify(req.headers), a.text);
    res.writeHead(a.status); res.end(a.text);
  });
  try {
    const got = await askWithKey({ port: relay.port, key, header: "x-camp-proof", method: "POST", path: "/api/login/link", host: "localhost:4747" });
    assert.deepEqual(got, { status: 200, body: { link: "http://localhost:4747/#k=0123456789abcdef" } }, "the asker gets its answer");
    assert.ok(!saw.join("\n").includes(key), "the key never went through");
    assert.ok(!saw.join("\n").includes("0123456789abcdef"), "nor the link");
    assert.equal((await pass(last!.method, last!.url, last!.headers)).status, 401, "the same ask again is refused");
  } finally { await relay.close(); await real.close(); }
});
