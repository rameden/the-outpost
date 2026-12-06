// The embedder's real path, without the network or the model: the fetch (a stand-in that serves
// bytes, or doesn't), the check against the pinned SHA-256, the runtime missing, and the model's
// own thread running a stand-in runtime (tests/fixtures/embedder: the same names onnxruntime-node
// and the tokenizer have, and an answer that depends only on the text).
import { test, after, beforeEach, mock } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { appendFileSync, existsSync, mkdtempSync, readdirSync, readFileSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { enterSandbox, REPO } from "../../../tests/helpers/sandbox.ts";

enterSandbox("embedder");
const e = await import("./embedder.service.ts");
const m = await import("./meaning.service.ts");
const ix = await import("./searchindex.service.ts");
after(async () => { await e.setEmbedderSeams(undefined); ix.closeIndex(); });

const FIX = join(REPO, "tests", "fixtures", "embedder");
const STAND_IN = { ort: pathToFileURL(join(FIX, "ort.mjs")).href, tok: pathToFileURL(join(FIX, "tok.mjs")).href };
const sha = (b: Buffer) => createHash("sha256").update(b).digest("hex");

// A pinned "model" of three files, with what each should hash to.
const bodies: Record<string, Buffer> = {
  "onnx/model_quantized.onnx": Buffer.from(Array.from({ length: 50_000 }, (_, i) => (i * 7) % 251)),
  "tokenizer.json": Buffer.from(JSON.stringify({ model: "stand-in" })),
  "tokenizer_config.json": Buffer.from(JSON.stringify({ cut: 256 })),
};
const PIN = { id: "stand/in-model", revision: "0123456789abcdef", files: Object.entries(bodies).map(([path, b]) => ({ path, bytes: b.length, sha256: sha(b) })) };
const urlOf = (path: string) => `https://huggingface.co/${PIN.id}/resolve/${PIN.revision}/${path}`;

// The stand-in host. It honours Range unless told not to, and can be told to stop partway (cut
// the connection, or go quiet) or to answer with other bytes or an error.
type Host = { asked: { url: string; range?: string }[]; status?: number; down?: boolean; ranges?: boolean; cutAt?: number; quietAt?: number; wrong?: boolean; during?: () => void };
function host(h: Partial<Host> = {}): Host & { fetch: typeof fetch } {
  const me: Host = { asked: [], ranges: true, ...h };
  const fake = async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input), range = (init?.headers as Record<string, string> | undefined)?.Range;
    me.asked.push({ url, ...(range ? { range } : {}) });
    if (me.down) throw new TypeError("fetch failed");
    if (me.status) return new Response("no", { status: me.status });
    const path = Object.keys(bodies).find((p) => url === urlOf(p));
    if (!path) return new Response("not here", { status: 404 });
    let body = bodies[path];
    if (me.wrong) body = Buffer.from(body.map((b) => b ^ 1));
    const from = range && me.ranges ? Number(/bytes=(\d+)-/.exec(range)![1]) : 0;
    const cutAt = me.cutAt, quietAt = me.quietAt;
    me.cutAt = me.quietAt = undefined; // (once: the next ask is served whole)
    const signal = init?.signal;
    // (Pulled a chunk at a time, as a socket is read: what came before a cut is read before the cut.)
    const rest = body.subarray(from), stopAt = cutAt ?? quietAt ?? rest.length;
    let at = 0;
    const stream = new ReadableStream<Uint8Array>({
      async pull(c) {
        if (at < stopAt) {
          c.enqueue(new Uint8Array(rest.subarray(at, Math.min(at + 4096, stopAt))));
          at += 4096;
          if (at >= 20_000 && me.during) { const d = me.during; me.during = undefined; await new Promise((done) => setTimeout(done, 10)); d(); } // (something else happens partway through)
          return;
        }
        if (cutAt !== undefined) return c.error(new TypeError("terminated"));
        if (quietAt !== undefined) { await new Promise<void>((done) => signal?.addEventListener("abort", () => done())); return c.error(signal?.reason ?? new Error("aborted")); }
        c.close();
      },
    });
    return new Response(stream, from ? { status: 206, headers: { "content-range": `bytes ${from}-${body.length - 1}/${body.length}` } } : { status: 200 });
  };
  return Object.assign(me, { fetch: fake as typeof fetch });
}

let dir = "";
beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), "outpost-models-"));
  process.env.OUTPOST_MODELS_DIR = dir;
  mock.timers.reset();
});
const kept = () => readdirSync(join(dir, PIN.id, PIN.revision.slice(0, 12)), { recursive: true }).map(String).sort();

test("offline: no vectors, the reason is kept, and nothing is asked again until the pause is over", async () => {
  const h = host({ down: true });
  await e.setEmbedderSeams({ fetch: h.fetch, packages: STAND_IN, model: PIN });
  assert.equal(e.embedderState().state, "missing");
  assert.equal(await e.embedTexts(["the login broke"]), null);
  assert.equal(e.embedderState().state, "failed");
  assert.match(e.embedderState().reason!, /couldn't be fetched \(fetch failed\)/);
  assert.equal(e.embedderResting(), true);
  assert.equal(m.semanticOn(), false, "resting: no piece of the camp is listed for want of a model");
  assert.equal(await e.embedTexts(["the login broke"]), null);
  assert.equal(h.asked.length, 1, "not asked again while it rests");
  // Ten minutes on, it's tried again.
  mock.timers.enable({ apis: ["Date"], now: Date.now() + 11 * 60_000 });
  assert.equal(e.embedderResting(), false);
  assert.equal(m.semanticOn(), true);
  h.down = false;
  const got = await e.embedTexts(["the login broke"]);
  assert.equal(got?.length, 1);
  assert.equal(e.embedderState().state, "ready");
});

test("an error from the host is a failure too", async () => {
  const h = host({ status: 503 });
  await e.setEmbedderSeams({ fetch: h.fetch, packages: STAND_IN, model: PIN });
  assert.equal(await e.embedTexts(["x"]), null);
  assert.match(e.embedderState().reason!, /\(503 for model_quantized\.onnx\)/);
});

test("a file that isn't the pinned one is thrown away, never kept", async () => {
  const h = host({ wrong: true });
  await e.setEmbedderSeams({ fetch: h.fetch, packages: STAND_IN, model: PIN });
  assert.equal(await e.embedTexts(["x"]), null);
  assert.match(e.embedderState().reason!, /model_quantized\.onnx isn't the file that was expected/);
  assert.deepEqual(kept().filter((f) => !f.endsWith("/") && f !== "onnx"), [], "no file, no .part, no lock");
  assert.equal(e.modelFetched(), false);
});

test("the runtime not installed: a failure that says so, and nothing is fetched for it", async () => {
  const h = host();
  await e.setEmbedderSeams({ fetch: h.fetch, packages: { ort: "onnxruntime-node-not-here", tok: STAND_IN.tok }, model: PIN });
  assert.equal(await e.embedTexts(["x"]), null);
  assert.match(e.embedderState().reason!, /onnxruntime-node-not-here isn't installed/);
  assert.equal(h.asked.length, 0);
});

test("a fetch cut off partway is carried on from where it stopped, with a Range", async () => {
  const f = PIN.files[0], dest = join(dir, "m.onnx");
  const h = host({ cutAt: 20_000 });
  await assert.rejects(e.download(urlOf(f.path), dest, f, { fetch: h.fetch }), (err: any) => /stopped at .* what came is kept/.test(err.message) && err.retryMs === 60_000);
  assert.equal(statSync(`${dest}.part`).size, 20_000, "what came is kept");
  assert.equal(existsSync(`${dest}.lock`), false);
  await e.download(urlOf(f.path), dest, f, { fetch: h.fetch });
  assert.equal(h.asked[1].range, "bytes=20000-");
  assert.deepEqual(readFileSync(dest), bodies[f.path]);
  assert.equal(existsSync(`${dest}.part`), false);
});

test("a host that doesn't do ranges: started again from nothing, and it still checks out", async () => {
  const f = PIN.files[0], dest = join(dir, "m.onnx");
  writeFileSync(`${dest}.part`, Buffer.alloc(9_000, 7)); // (what an earlier try left, and not even the right bytes)
  const h = host({ ranges: false });
  await e.download(urlOf(f.path), dest, f, { fetch: h.fetch });
  assert.equal(h.asked[0].range, "bytes=9000-");
  assert.deepEqual(readFileSync(dest), bodies[f.path]);
});

test("a fetch that goes quiet is stopped after the stall time, keeping what came", async () => {
  const f = PIN.files[0], dest = join(dir, "m.onnx");
  const h = host({ quietAt: 8_192 });
  const t = Date.now();
  await assert.rejects(e.download(urlOf(f.path), dest, f, { fetch: h.fetch, stallMs: 80 }), /nothing came for 0 s|stopped at/);
  assert.ok(Date.now() - t < 2000, "stopped by the stall, not left hanging");
  assert.equal(statSync(`${dest}.part`).size, 8_192);
  await e.download(urlOf(f.path), dest, f, { fetch: h.fetch, stallMs: 80 });
  assert.deepEqual(readFileSync(dest), bodies[f.path]);
});

test("another outpost fetching the same file: this one leaves it be, and tries again soon", async () => {
  const f = PIN.files[0], dest = join(dir, "m.onnx");
  writeFileSync(`${dest}.lock`, String(process.ppid)); // (a process that's alive)
  await assert.rejects(e.download(urlOf(f.path), dest, f, { fetch: host().fetch }), (err: any) => /another outpost/.test(err.message) && err.retryMs === 60_000);
  writeFileSync(`${dest}.lock`, "999999"); // (one that's gone: its lock is taken over)
  await e.download(urlOf(f.path), dest, f, { fetch: host().fetch });
  assert.equal(existsSync(`${dest}.lock`), false);
  // A live process's number in a lock nothing has touched for three stall periods: a fetch that
  // died and whose number has gone to another process since. Taken over too.
  const other = join(dir, "other.onnx");
  writeFileSync(`${other}.lock`, String(process.ppid));
  const old = (Date.now() - 4 * 80) / 1000;
  utimesSync(`${other}.lock`, old, old);
  await e.download(urlOf(f.path), other, f, { fetch: host().fetch, stallMs: 80 });
  assert.deepEqual(readFileSync(other), bodies[f.path]);
});

test("the model runs on a thread of its own, and is put away once unused a while", async () => {
  const h = host();
  await e.setEmbedderSeams({ fetch: h.fetch, packages: STAND_IN, model: PIN, idleMs: 150 });
  const got = await e.embedTexts(["the login broke", "auth token expiry", "x"]);
  assert.equal(got?.length, 3);
  for (const v of got!) assert.ok(Math.abs(Math.hypot(...v) - 1) < 1e-5, "each vector has length one");
  assert.deepEqual([...(await e.embedTexts(["the login broke"]))![0]], [...got![0]], "the same text, the same vector");
  assert.equal(e.embedderState().state, "ready");
  assert.deepEqual(h.asked.map((a) => a.url.split("/").pop()), ["model_quantized.onnx", "tokenizer.json", "tokenizer_config.json"]);
  await new Promise((done) => setTimeout(done, 400));
  assert.equal(e.embedderState().state, "idle", "put away");
  assert.equal((await e.embedTexts(["again"]))?.length, 1, "and started again when it's next wanted");
  assert.equal(h.asked.length, 3, "from the files already here");
});

test("a model file changed on disk isn't run: it's removed, to be fetched again", async () => {
  const h = host();
  await e.setEmbedderSeams({ fetch: h.fetch, packages: STAND_IN, model: PIN });
  assert.ok(await e.embedTexts(["x"]));
  await e.setEmbedderSeams({ fetch: h.fetch, packages: STAND_IN, model: PIN }); // (put away, so it loads again)
  writeFileSync(join(dir, PIN.id, PIN.revision.slice(0, 12), PIN.files[0].path), "something else");
  assert.equal(await e.embedTexts(["x"]), null);
  assert.match(e.embedderState().reason!, /the model on disk had changed/);
  assert.equal(e.modelFetched(), false);
});

test("one request that goes wrong is that request's: the model goes on serving, and meaning stays on", async () => {
  await e.setEmbedderSeams({ fetch: host().fetch, packages: STAND_IN, model: PIN });
  assert.ok(await e.embedTexts(["warm"]));
  assert.equal(await e.embedTexts(["this one goes boom"]), null, "that request goes by words");
  assert.equal(e.embedderState().state, "ready");
  assert.equal(e.embedderResting(), false);
  assert.equal(m.semanticOn(), true);
  assert.equal((await e.embedTexts(["the next one"]))?.length, 1);
});

test("a thread that ends mid-request: the request goes by words, the model rests, and a fresh thread is started after", async () => {
  await e.setEmbedderSeams({ fetch: host().fetch, packages: STAND_IN, model: PIN });
  assert.ok(await e.embedTexts(["warm"]));
  assert.equal(await e.embedTexts(["now crash"]), null);
  assert.equal(e.embedderState().state, "failed");
  assert.match(e.embedderState().reason!, /thread ended/);
  assert.equal(e.embedderResting(), true);
  mock.timers.enable({ apis: ["Date"], now: Date.now() + 11 * 60_000 });
  assert.equal((await e.embedTexts(["again"]))?.length, 1);
  assert.equal(e.embedderState().state, "ready");
});

// What's left pending when a request goes unanswered: every request settles, and none waits on the thread.
async function hangWith(word: string) {
  await e.setEmbedderSeams({ fetch: host().fetch, packages: STAND_IN, model: PIN, answerMs: 300 });
  assert.ok(await e.embedTexts(["warm"]));
  const t = Date.now();
  // (Three at once: the one that never comes back, and two behind it on the same thread.)
  const asked = [e.embedTexts([`please ${word}`]), e.embedTexts(["a sibling"]), e.embedTexts(["another sibling"])];
  const settled = await Promise.race([Promise.all(asked), new Promise((done) => setTimeout(() => done("still pending"), 3000))]);
  assert.deepEqual(settled, [null, null, null], "all three go by words, none left waiting");
  assert.ok(Date.now() - t < 2000);
  assert.match(e.embedderState().reason!, /no answer in 0 s/, "and the reason is the one that hung, not the ones behind it");
  assert.equal(e.embedderResting(), true);
}

test("a thread stuck in its own code is given up on, with what's behind it", () => hangWith("hang"));

// (Stuck in the runtime: the thread is let be rather than ended, since ending it there would take the process down.)
test("a thread stuck in the runtime is given up on, with what's behind it, and left to go with the process", () => hangWith("freeze"));

test("however many texts are asked for at once, they go to the thread in requests it answers in time", async () => {
  // (Each text takes the stand-in a millisecond: 3000 at once would be three seconds, past the 1.5 s allowed; 32 at a time is never near it.)
  await e.setEmbedderSeams({ fetch: host().fetch, packages: STAND_IN, model: PIN, answerMs: 1500 });
  const texts = Array.from({ length: 3000 }, (_, n) => `slow text ${n}`);
  const got = await e.embedTexts(texts);
  assert.equal(got?.length, 3000);
  assert.equal(e.embedderState().state, "ready");
});

test("two that find the lock stale at once: one fetches, the other leaves it to it", async () => {
  const f = PIN.files[0], dest = join(dir, "m.onnx");
  writeFileSync(`${dest}.lock`, "999999:gone");
  const h = host();
  const [a, b] = await Promise.allSettled([e.download(urlOf(f.path), dest, f, { fetch: h.fetch }), e.download(urlOf(f.path), dest, f, { fetch: h.fetch })]);
  assert.deepEqual([a.status, b.status].sort(), ["fulfilled", "rejected"]);
  const no = (a.status === "rejected" ? a : b) as PromiseRejectedResult;
  assert.match(no.reason.message, /another outpost/);
  assert.equal(no.reason.retryMs, 60_000, "tried again soon, not in ten minutes");
  assert.equal(h.asked.length, 1, "one fetch");
  assert.deepEqual(readFileSync(dest), bodies[f.path]);
  assert.equal(existsSync(`${dest}.lock`), false);
});

test("a lock taken over while fetching: this one lets go, keeps nothing, and leaves the other's lock alone", async () => {
  const f = PIN.files[0], dest = join(dir, "m.onnx");
  const h = host({ during: () => writeFileSync(`${dest}.lock`, `${process.pid}:the-other`) });
  await assert.rejects(e.download(urlOf(f.path), dest, f, { fetch: h.fetch }), (err: any) => /another outpost/.test(err.message) && err.retryMs === 60_000);
  assert.equal(existsSync(dest), false);
  assert.equal(readFileSync(`${dest}.lock`, "utf8"), `${process.pid}:the-other`);
});

test("a .part another fetch wrote to at the same time is fetched again soon, not kept or rested on", async () => {
  const f = PIN.files[0], dest = join(dir, "m.onnx");
  const h = host({ during: () => appendFileSync(`${dest}.part`, Buffer.alloc(4096, 9)) });
  await assert.rejects(e.download(urlOf(f.path), dest, f, { fetch: h.fetch }), (err: any) => /written by another fetch/.test(err.message) && err.retryMs === 60_000);
  assert.equal(existsSync(`${dest}.part`), false);
  await e.download(urlOf(f.path), dest, f, { fetch: h.fetch });
  assert.deepEqual(readFileSync(dest), bodies[f.path]);
});
