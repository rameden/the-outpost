// The ear's on-machine engine (listenmachine.service.ts), through the ear and its routes: a model
// fetched when asked and checked, a clip heard by the real helper process with a stand-in for
// sherpa-onnx in it (tests/fixtures/listenmachine/sherpa.mjs), the word list as hot words and as
// the fix-up, a long clip cut into pieces, a helper that dies or hangs, the idle shut-down, a
// model that won't load, removing a model, and nothing left on disk but the model's files.
import { test, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { enterSandbox } from "../../../tests/helpers/sandbox.ts";
import { holdPort } from "../../../tests/helpers/port.ts";

const camp = enterSandbox("listenmachine");
const held = await holdPort();
process.env.CAMP_PORT = String(held.port);
const MODELS = mkdtempSync(join(tmpdir(), "listenmachine-models-"));
process.env.OUTPOST_MODELS_DIR = MODELS;

const m = await import("./listenmachine.service.ts");
const { hear, listenState, chooseListener, LISTEN_PATH, OUR_WORDS } = await import("./listen.service.ts");
const crew = await import("../crew/crew.service.ts");
const { listener } = await import("../../routes/router.ts");
const { listenRoutes } = await import("../../routes/listen.routes.ts");
const { TOKEN } = await import("../outposts/key.service.ts");

const server = http.createServer(listener(listenRoutes));
server.keepAliveTimeout = 0;
await new Promise<void>((ok) => server.listen(held.server, ok));
const base = `http://127.0.0.1:${held.port}`;
after(async () => { await m.setMachineSeams(undefined); server.close(); rmSync(MODELS, { recursive: true, force: true }); });

// ---------- Stand-in models, served by a stand-in fetch ----------
const sha = (b: Buffer) => createHash("sha256").update(b).digest("hex");
type Served = Map<string, Buffer>; // file path → what the stand-in host sends for it
function standIn(id: "moonshine-base" | "parakeet", files: Record<string, string>, opts: { serve?: Record<string, string> } = {}) {
  const revision = `${id.replace(/\W/g, "")}0000000000000000`;
  const repo = `test/${id}`;
  const served: Served = new Map(Object.entries({ ...files, ...opts.serve }).map(([p, c]) => [p, Buffer.from(c)]));
  const model: import("./listenmachine.service.ts").MachineModel = {
    id, name: id === "parakeet" ? "Stand-in Parakeet" : "Stand-in Moonshine", about: "A stand-in.", repo, revision,
    kind: id === "parakeet" ? "transducer" : "moonshine", words: id === "parakeet",
    files: Object.entries(files).map(([path, c]) => ({ path, bytes: Buffer.byteLength(c), sha256: sha(Buffer.from(c)) })),
  };
  return { model, served, prefix: `https://huggingface.co/${repo}/resolve/${revision}/` };
}
const MOONSHINE_FILES = { "preprocess.onnx": "pre", "encode.int8.onnx": "enc", "uncached_decode.int8.onnx": "unc", "cached_decode.int8.onnx": "cac", "tokens.txt": "▁the 0\nthe 1\n" };
// Parakeet's pieces spell some of the list's words ("▁work" "t" "ree"…) and not others.
const PARAKEET_FILES = { "encoder.int8.onnx": "enc", "decoder.int8.onnx": "dec", "joiner.int8.onnx": "joi", "tokens.txt": ["▁work", "t", "ree", "▁sc", "out", "▁w", "iz", "ard", "▁or", "b", "it", "▁el", "f"].map((p, i) => `${p} ${i}`).join("\n") };

let asked: string[] = [];
let models = [standIn("moonshine-base", MOONSHINE_FILES), standIn("parakeet", PARAKEET_FILES)];
const fetcher: typeof fetch = async (url) => {
  asked.push(String(url));
  for (const s of models) if (String(url).startsWith(s.prefix)) {
    const body = s.served.get(String(url).slice(s.prefix.length));
    if (body) return new Response(new Uint8Array(body), { status: 200 });
  }
  return new Response("not here", { status: 404 });
};
const STAND_IN = pathToFileURL(join(import.meta.dirname, "../../../tests/fixtures/listenmachine/sherpa.mjs")).href;
async function use(o: { idleMs?: number; answerMs?: number; pkg?: string } = {}) {
  await m.setMachineSeams({ fetch: fetcher, pkg: STAND_IN, models: models.map((s) => s.model), ...o });
}

beforeEach(async () => {
  models = [standIn("moonshine-base", MOONSHINE_FILES), standIn("parakeet", PARAKEET_FILES)];
  asked = [];
  await use();
  rmSync(MODELS, { recursive: true, force: true });
  rmSync(LISTEN_PATH, { force: true });
});

// A WAV clip, 16 kHz mono 16-bit, whose first sample says what the stand-in does with it (see sherpa.mjs).
function wav(seconds: number, code = 1000, rate = 16000): Buffer {
  const n = Math.round(seconds * rate) * 2;
  const b = Buffer.alloc(44 + n);
  b.write("RIFF", 0, "latin1"); b.writeUInt32LE(36 + n, 4); b.write("WAVE", 8, "latin1");
  b.write("fmt ", 12, "latin1"); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22);
  b.writeUInt32LE(rate, 24); b.writeUInt32LE(rate * 2, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34);
  b.write("data", 36, "latin1"); b.writeUInt32LE(n, 40);
  for (let i = 0; i < n / 2; i++) b.writeInt16LE(i === 0 ? code : Math.round(8000 * Math.sin(i / 8)), 44 + i * 2);
  return b;
}
const post = (path: string, body: unknown) => fetch(`${base}${path}`, { method: "POST", headers: { "x-camp-token": TOKEN, "content-type": "application/json" }, body: JSON.stringify(body) });
const clip = (b: Buffer) => fetch(`${base}/api/listen/clip`, { method: "POST", headers: { "x-camp-token": TOKEN, "content-type": "audio/wav" }, body: new Uint8Array(b) });
async function fetched(model = "moonshine-base") {
  const res = await post("/api/listen/fetch", { model });
  assert.equal(res.status, 200);
  await m.fetchDone();
}
const alive = (pid: number | undefined) => { if (!pid) return false; try { process.kill(pid, 0); return true; } catch { return false; } };
async function until(ok: () => boolean, ms = 5000) {
  for (const end = Date.now() + ms; Date.now() < end; await new Promise((r) => setTimeout(r, 20))) if (ok()) return;
  assert.fail("waited too long");
}
// Every file under a folder.
function files(dir: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir).flatMap((name) => { const at = join(dir, name); return statSync(at).isDirectory() ? files(at) : [at]; });
}

test("chosen with no model fetched: not ready, saying where to fetch one, and nothing is fetched by itself", async () => {
  const res = await post("/api/listen/set", { engine: "machine" });
  assert.equal(res.status, 200);
  const { listen } = await res.json();
  assert.equal(listen.engine, "machine");
  assert.equal(listen.provider, "machine");
  assert.equal(listen.providerName, "this machine");
  assert.equal(listen.ready, false);
  assert.match(listen.reason, /Download Stand-in Moonshine in Settings → Voice/);
  assert.equal(listen.where, m.MACHINE_WHERE);
  assert.equal(listen.machine.state, "missing");
  assert.equal(listen.machine.model, "moonshine-base");
  assert.equal(listen.machine.language, "en");
  assert.equal(listen.machine.languages, "English only for now.");
  assert.deepEqual(listen.machine.models.map((x: any) => [x.id, x.fetched, x.words]), [["moonshine-base", false, false], ["parakeet", false, true]]);
  assert.equal(listen.machine.models[0].bytes, m.bytesOf(models[0].model));
  // The providers are all still there, for a page that offers them.
  assert.deepEqual(listen.providers.map((p: any) => p.id), ["gemini", "elevenlabs", "openai"]);
  await assert.rejects(hear(wav(1)), /Download Stand-in Moonshine/);
  assert.equal((await clip(wav(1))).status, 400);
  assert.deepEqual(asked, []);
  assert.equal(m.machinePid(), undefined);
});

test("fetched when asked, each file checked; then a clip gives its words through the helper", async () => {
  chooseListener(null, { engine: "machine" });
  await fetched();
  assert.equal(asked.length, 5);
  const s = listenState();
  assert.equal(s.ready, true);
  assert.equal(s.machine.state, "idle");
  assert.equal(s.machine.models[0].fetched, true);
  assert.equal(s.machine.fetch, undefined);
  const res = await clip(wav(1.5));
  assert.equal(res.status, 200);
  // The list's words put back as they're spelled ("work tree" → "worktree"); Moonshine takes no hot words.
  assert.deepEqual(await res.json(), { text: "the worktree is ready" });
  assert.equal(listenState().machine.state, "ready");
  assert.ok(alive(m.machinePid()));
  // Fetching again asks for nothing: it's here.
  await fetched();
  assert.equal(asked.length, 5);
});

test("Parakeet takes the list as hot words, in its own pieces, leaving out what it can't spell", async () => {
  chooseListener("machine", { model: "parakeet" });
  await fetched("parakeet");
  const { text } = await hear(wav(1));
  const hot = Buffer.from(/\(hot: ([0-9a-f]+)\)/.exec(text)![1], "hex").toString();
  assert.deepEqual(hot.split("/"), ["▁sc out :1.5", "▁w iz ard :1.5", "▁work t ree :1.5", "▁or b it :1.5"]);
  assert.ok(text.startsWith("the worktree is ready"));
  // The same, as hotwordsFor makes it.
  assert.equal(m.hotwordsFor(new Set(["▁star", "▁ch", "art"]), ["star chart", "Barnstorm"]), "▁star ▁ch art :1.5");
  assert.ok(OUR_WORDS.includes("worktree"));
});

test("a clip of Velocity's gives Parakeet Velocity's words as well: the Winter pack's Elf among them", async () => {
  chooseListener("machine", { model: "parakeet" });
  await fetched("parakeet");
  const hotOf = (text: string) => Buffer.from(/\(hot: ([0-9a-f]+)\)/.exec(text)![1], "hex").toString().split("/");
  crew.setPack("winter");
  try {
    assert.deepEqual(hotOf((await hear(wav(1), { velocity: true })).text), ["▁sc out :1.5", "▁w iz ard :1.5", "▁work t ree :1.5", "▁or b it :1.5", "▁el f :1.5"]);
    assert.deepEqual(hotOf((await hear(wav(1))).text), ["▁sc out :1.5", "▁w iz ard :1.5", "▁work t ree :1.5", "▁or b it :1.5"]);
  } finally { crew.setPack("guild"); }
});

test("a download whose file isn't the pinned one is thrown away, and says so", async () => {
  models = [standIn("moonshine-base", MOONSHINE_FILES, { serve: { "encode.int8.onnx": "ENC" } }), standIn("parakeet", PARAKEET_FILES)];
  await use();
  chooseListener("machine");
  await fetched();
  const s = listenState().machine;
  assert.equal(s.state, "missing");
  assert.match(s.fetch?.failed ?? "", /encode\.int8\.onnx isn't the file that was expected, so it wasn't kept/);
  assert.equal(s.fetch?.model, "moonshine-base");
  // Nothing of it is kept, not even partway: the files that came before it are, and the one after was never asked for.
  const kept = files(MODELS).map((f) => f.split("/").pop());
  assert.deepEqual(kept.sort(), ["preprocess.onnx"]);
  assert.equal(asked.length, 2);
  await assert.rejects(hear(wav(1)), /Download Stand-in Moonshine/);
});

test("the helper dying under a clip says so plainly, and starts again for the next", async () => {
  chooseListener("machine");
  await fetched();
  await hear(wav(1));
  const first = m.machinePid();
  const res = await clip(wav(1, 2000));
  assert.equal(res.status, 502);
  assert.match((await res.json()).error, /The on-machine model stopped while it was listening \(its process ended with 3\)\. Try again/);
  assert.equal(m.machinePid(), undefined);
  assert.deepEqual(await hear(wav(1)), { text: "the worktree is ready" });
  assert.notEqual(m.machinePid(), first);
});

test("a helper that doesn't answer is given up on, and ended", async () => {
  await use({ answerMs: 300 });
  chooseListener("machine");
  await fetched();
  await hear(wav(1));
  const pid = m.machinePid();
  await assert.rejects(hear(wav(1, 3000)), /stopped while it was listening \(it gave no answer in 0 s\)/);
  await until(() => !alive(pid));
  assert.deepEqual(await hear(wav(1)), { text: "the worktree is ready" });
});

test("the helper is ended once it's gone unused a while, and started again when a clip wants it", async () => {
  await use({ idleMs: 150 });
  chooseListener("machine");
  await fetched();
  await hear(wav(1));
  const pid = m.machinePid();
  assert.ok(alive(pid));
  await until(() => m.machinePid() === undefined && !alive(pid));
  assert.equal(listenState().machine.state, "idle");
  assert.deepEqual(await hear(wav(1)), { text: "the worktree is ready" });
});

test("a long clip is cut into pieces of at most 20 s, at its quiet moments", async () => {
  chooseListener("machine");
  await fetched();
  const { text } = await hear(wav(45, 7));
  const sizes = [...text.matchAll(/a piece of (\d+) samples at 16000/g)].map((x) => Number(x[1]));
  assert.equal(sizes.length, 3);
  assert.equal(sizes.reduce((a, b) => a + b, 0), 45 * 16000);
  for (const n of sizes) assert.ok(n <= 20 * 16000);
  // The cut falls at the quietest stretch past 12 s.
  const s = new Float32Array(30 * 16000).fill(0.5);
  s.fill(0, 15 * 16000, 15 * 16000 + 1600);
  const pieces = m.piecesOf(s, 16000);
  assert.equal(pieces.length, 2);
  assert.ok(Math.abs(pieces[0].length - (15 * 16000 + 400)) <= 800);
  // A clip at another rate is heard at its own rate (the model resamples it).
  assert.match((await hear(wav(1, 7, 48000))).text, /a piece of 48000 samples at 48000/);
});

test("the list's words are put back as spelled, and nothing else is touched", () => {
  const words = ["Quartermaster", "worktree", "Parts Catalog", "mainframe"];
  assert.equal(m.rejoin("ask the quarter master to check the work-tree in the parts catalog on the main frame", words), "ask the Quartermaster to check the worktree in the Parts Catalog on the mainframe");
  assert.equal(m.rejoin("a networked tree and a quarterly master plan", words), "a networked tree and a quarterly master plan");
});

test("a model that won't load says why, isn't ready, and the providers are still there to choose", async () => {
  models = [standIn("moonshine-base", { ...MOONSHINE_FILES, "tokens.txt": "won't load" }), standIn("parakeet", PARAKEET_FILES)];
  await use();
  chooseListener("machine");
  await fetched();
  await assert.rejects(hear(wav(1)), /Stand-in Moonshine wouldn't start on this machine: this model won't load here\./);
  const s = listenState();
  assert.equal(s.ready, false);
  assert.equal(s.machine.state, "failed");
  // sherpa-onnx not there at all: the same, in words that say what it is.
  await use({ pkg: pathToFileURL(join(MODELS, "nowhere.mjs")).href });
  await fetched();
  await assert.rejects(hear(wav(1)), /wouldn't start on this machine/);
  // Either way, choosing a provider again needs nothing from the machine.
  assert.equal(chooseListener("gemini").engine, "provider");
});

test("removing a model takes its files and its helper; a fetch partway through is stopped", async () => {
  chooseListener("machine");
  await fetched();
  await hear(wav(1));
  const pid = m.machinePid();
  const res = await post("/api/listen/remove", { model: "moonshine-base" });
  assert.equal(res.status, 200);
  assert.equal((await res.json()).listen.machine.state, "missing");
  assert.deepEqual(files(MODELS), []);
  assert.ok(!alive(pid));
  // A fetch that's partway: stopped and removed.
  let release!: () => void;
  const slow: typeof fetch = async (url, init) => {
    await new Promise<void>((r) => { release = r; init?.signal?.addEventListener("abort", () => r()); });
    return fetcher(url, init);
  };
  await m.setMachineSeams({ fetch: slow, pkg: STAND_IN, models: models.map((s) => s.model) });
  const coming = (await (await post("/api/listen/fetch", {})).json()).listen.machine;
  assert.equal(coming.state, "fetching");
  assert.deepEqual(coming.fetch, { model: "moonshine-base", got: 0, bytes: m.bytesOf(models[0].model) });
  // Another model can't be fetched alongside it.
  const other = await post("/api/listen/fetch", { model: "parakeet" });
  assert.equal(other.status, 400);
  assert.match((await other.json()).error, /still coming in/);
  await post("/api/listen/remove", { model: "moonshine-base" });
  release?.();
  assert.equal(listenState().machine.fetch, undefined);
  assert.deepEqual(files(MODELS), []);
});

test("a model, engine or provider there's no such one of is refused", async () => {
  for (const [path, body, said] of [
    ["/api/listen/set", { model: "whisper-large" }, /no on-machine model called "whisper-large"/],
    ["/api/listen/set", { engine: "cloud" }, /through a provider or on this machine/],
    ["/api/listen/fetch", { model: "nope" }, /no on-machine model called "nope"/],
    ["/api/listen/remove", {}, /Say which on-machine model to remove/],
  ] as const) {
    const res = await post(path, body);
    assert.equal(res.status, 400, path);
    assert.match((await res.json()).error, said);
  }
  // engine "provider" goes back to the provider chosen before.
  chooseListener("openai");
  chooseListener(null, { engine: "machine", model: "parakeet" });
  assert.deepEqual(JSON.parse(readFileSync(LISTEN_PATH, "utf8")), { provider: "openai", engine: "machine", model: "parakeet" });
  assert.equal(chooseListener(null, { engine: "provider" }).provider, "openai");
});

test("nothing of a clip is left on disk: the camp holds only the choice, the models folder only the model", async () => {
  chooseListener("machine");
  await fetched();
  const before = new Set(files(camp));
  for (const code of [1000, 2000, 1000]) await hear(wav(2, code)).catch(() => undefined);
  const after = files(camp).filter((f) => !before.has(f));
  assert.deepEqual(after, []);
  const want = models[0].model.files.map((f) => join(MODELS, models[0].model.repo, models[0].model.revision.slice(0, 12), f.path)).sort();
  assert.deepEqual(files(MODELS).sort(), want);
  for (const f of files(MODELS)) assert.ok(!/RIFF|WAVE/.test(readFileSync(f, "latin1")));
});
