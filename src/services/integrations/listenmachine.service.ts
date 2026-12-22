// The ear's other engine: a speech model that runs on this machine, for an outpost with no speech
// key or one that wants nothing to leave the machine. listen.service.ts sends a clip here when the
// outpost has chosen it, and the words come back the way a provider's do.
//
// The model runs in sherpa-onnx (sherpa-onnx-node, an optional dependency, ready-built for macOS
// and Linux on ARM and Intel, about 40 MB for the one platform npm installs), in a helper process
// of its own (listenmachine.helper.mjs): sherpa-onnx carries a copy of onnxruntime, as the memory
// model does (embedder.service.ts), and two copies of one runtime in a process may clash. The helper
// is started when a clip first wants it and ended once it has gone unused a while (IDLE_MS), which
// gives back all its memory (some 300 MB to 1.3 GB, by model). The clip goes to it over the IPC
// channel, in memory: nothing is written to disk and nothing of it is logged.
//
// Three models, pinned like the memory model's: each file at one revision, checked against its
// SHA-256 when it's fetched, kept in ~/Outposts/.models (modelsDir()) for every outpost on the
// machine. Fetched only when the person asks (Settings → Voice), never by itself. English only.
// - Moonshine base, 287 MB, the default: about 6 words in 100 wrong on the spike's clips.
// - Moonshine tiny, 124 MB: lighter and quicker, about 10 in 100 wrong.
// - Parakeet, 661 MB: about 3 in 100, as good as Gemini with its word list; needs some 1.3 GB of memory.
// notes/dictation-machine.md has the timings these come from.
//
// The word list: Parakeet takes it as hot words (in its own word pieces, made from its tokens.txt).
// Moonshine can't, so for every model a list word heard split ("work tree") or in other capitals
// is put back as the list spells it (rejoin). A clip longer than 20 s is cut at its quietest
// moments and each piece heard on its own: Moonshine loops on long ones.
//
// No imports from the rest of the camp but the ProviderError the ear speaks in, and where the
// memory model keeps its files.

import { fork, type ChildProcess } from "node:child_process";
import { createHash } from "node:crypto";
import { createReadStream, existsSync, readFileSync, rmSync, statSync } from "node:fs";
import { cpus } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { ProviderError } from "../../providers/providers.provider.js";
import { download, modelsDir } from "../memory/embedder.service.js";

// ---------- The models ----------
export type MachineModelId = "moonshine-base" | "moonshine-tiny" | "parakeet";
export type MachineModel = {
  id: MachineModelId;
  name: string;
  // One line for Settings: what it's good for, and whose it is.
  about: string;
  // Where it's fetched from: a Hugging Face repository at one revision.
  repo: string;
  revision: string;
  kind: "moonshine" | "transducer";
  // Whether it takes the word list as hot words (the rejoin pass is done for every model).
  words: boolean;
  files: readonly { path: string; bytes: number; sha256: string }[];
};
// Moonshine's five files (sherpa-onnx's export holds its decoder twice: one for the first word, one with a cache for the rest).
const moonshine = (sha: [string, string, string, string], bytes: [number, number, number, number]): MachineModel["files"] => [
  { path: "preprocess.onnx", bytes: bytes[0], sha256: sha[0] },
  { path: "encode.int8.onnx", bytes: bytes[1], sha256: sha[1] },
  { path: "uncached_decode.int8.onnx", bytes: bytes[2], sha256: sha[2] },
  { path: "cached_decode.int8.onnx", bytes: bytes[3], sha256: sha[3] },
  { path: "tokens.txt", bytes: 436_688, sha256: "1165c2aeb9f72f457a83be2d459a09054f27490acd9b41bd43794dfd25e296ea" },
];
export const MACHINE_MODELS: readonly MachineModel[] = [
  {
    id: "moonshine-base", name: "Moonshine base", kind: "moonshine", words: false,
    about: "Quick, and good for most dictation. Useful Sensors' Moonshine, MIT licence.",
    repo: "csukuangfj/sherpa-onnx-moonshine-base-en-int8", revision: "052b0798ad1bf046a140fdd4efcd9426530fa3f5",
    files: moonshine(
      ["ffa630d395c5ccf76f5d4954be5b882df76aaf6491519ec01fd82ea7a3819fb2", "7e38770f776f2e5583a53b052936005df2ba5c833d7e09c2a5fd796b94bf73e2", "c01f4b35093bcac20d352d23a75a539e772964579f9d024a90e5e6f09cae9987", "2db74e51cedf64a8b1be3c8192e0bb5e4923af0e90bd9e87f8e8771873f8ea03"],
      [14_077_290, 50_311_494, 122_120_451, 99_983_837]),
  },
  {
    id: "moonshine-tiny", name: "Moonshine tiny", kind: "moonshine", words: false,
    about: "The lightest, for a machine short of memory; it mishears more. Useful Sensors' Moonshine, MIT licence.",
    repo: "csukuangfj/sherpa-onnx-moonshine-tiny-en-int8", revision: "bf2b762c076d8ea61e2af0b3851c9564fb77552e",
    files: moonshine(
      ["f33addce61a143460fe753b5ee5b7db255e5140b5b779c065b94f6c83ff0bf4e", "8774dfba578de027ec6595c2c654a0836434489bc963a0db124a7f181f571acb", "216737000dd5881a17aa043f6bbd286add33e4c3b0ae257153e2ec15438bdc41", "2aff28bba6a03d8dcf5c9feac45462629bae37317442299f28115ad09da773f6"],
      [6_800_738, 18_249_187, 53_216_096, 45_264_830]),
  },
  {
    id: "parakeet", name: "Parakeet", kind: "transducer", words: true,
    about: "The most accurate, and it knows Outpost's words. Needs about 1.3 GB of memory while it listens. NVIDIA's Parakeet TDT 0.6B v2, CC BY 4.0.",
    repo: "csukuangfj/sherpa-onnx-nemo-parakeet-tdt-0.6b-v2-int8", revision: "84b478d541cdbf0c296a7ab5f1e20a6f8f998114",
    files: [
      { path: "encoder.int8.onnx", bytes: 652_282_309, sha256: "92a10bd9c23936ea0566c29f963bc57c2a5df4261b6a8921c39abea66557ca8b" },
      { path: "decoder.int8.onnx", bytes: 7_257_753, sha256: "4d097bae3bac5c96018d5293ba39f1b657296102b142affda40378f38b020f41" },
      { path: "joiner.int8.onnx", bytes: 1_739_080, sha256: "77a29f3e5ac7d37074e0af465391b80f314015d5b97f0f90c6c7767f1d56f428" },
      { path: "tokens.txt", bytes: 9_384, sha256: "ec182b70dd42113aff6c5372c75cac58c952443eb22322f57bbd7f53977d497d" },
    ],
  },
];
export const DEFAULT_MACHINE_MODEL: MachineModelId = "moonshine-base";
export const isMachineModel = (v: unknown): v is MachineModelId => typeof v === "string" && MACHINE_MODELS.some((m) => m.id === v);
export const bytesOf = (m: Pick<MachineModel, "files">) => m.files.reduce((n, f) => n + f.bytes, 0);

// Where your voice goes with it, and what it hears: the lines the page shows.
export const MACHINE_WHERE = "Your voice stays on this machine: the model runs here, and nothing is sent anywhere.";
export const MACHINE_LANGUAGES = "English only for now.";

// ---------- Waits ----------
const IDLE_MS = 5 * 60_000;    // the helper is ended once it has gone this long unheard
const LOAD_MS = 2 * 60_000;    // a model that hasn't loaded in this long won't (Parakeet takes about a second)
const ANSWER_MS = 60_000;      // a clip the helper hasn't answered in this long is given up on, and the helper with it
// After a model really wouldn't load (its process failed, or never got ready): not tried again
// before this, unless Settings is touched (it's chosen or fetched again). Half a minute: a load
// that fails costs a process and up to 1.3 GB read from disk, and a key held again and again
// would start one per clip, so there is a pause; but what fails is as often passing (memory that's
// short for a moment) as lasting, and a lasting one fails again quickly and says why, so the pause
// is no longer than it takes to read the line. A helper Outpost ended itself is no failure at all.
const RETRY_MS = 30_000;
const PIECE_MOST_S = 20, PIECE_LEAST_S = 12; // a long clip is cut into pieces of at most 20 s, at the quietest 50 ms past 12 s
const HOTWORD_BOOST = 1.5;
// Beside this file: src/services/integrations/ from source, dist/ in the built server (scripts/server-build.ts copies it there).
const HELPER = fileURLToPath(new URL("./listenmachine.helper.mjs", import.meta.url));

// ---------- Seams, for tests ----------
// A stand-in fetch, sherpa-onnx by another name (a module of the test's own, or one that isn't
// there), other pinned models, shorter waits. Setting any lets the real path run inside a test run;
// undefined puts everything back. Either way the engine starts again from nothing.
export type MachineSeams = { fetch?: typeof fetch; pkg?: string; models?: readonly MachineModel[]; idleMs?: number; answerMs?: number; loadMs?: number; stallMs?: number; retryMs?: number };
let seams: MachineSeams | undefined;
export async function setMachineSeams(s: MachineSeams | undefined): Promise<void> {
  await shut();
  seams = s;
  loadFailed = undefined;
  fetchFailed = undefined;
  checked.clear();
  tokensOf.clear();
}
const models = () => seams?.models ?? MACHINE_MODELS;
const modelOf = (id: MachineModelId) => models().find((m) => m.id === id) ?? models()[0];

// The real package is never loaded (nor a model fetched) inside a test run unless the test stands its own pieces in.
const barred = () => !!process.env.NODE_TEST_CONTEXT && !seams;

// ---------- Where it stands ----------
const folderOf = (m: MachineModel) => join(modelsDir(), m.repo);
const fileOf = (m: MachineModel, path: string) => join(folderOf(m), m.revision.slice(0, 12), path);
export const machineFetched = (id: MachineModelId) => { const m = modelOf(id); return m.files.every((f) => existsSync(fileOf(m, f.path))); };
const sizeOf = (path: string) => { try { return statSync(path).size; } catch { return 0; } };

// sherpa-onnx, where the camp's code would load it from. Not there: why, in one line.
function pkg(): { url?: string; why?: string } {
  if (barred()) return { why: "The on-machine model isn't run inside a test run." };
  if (!existsSync(HELPER)) return { why: "This build of Outpost doesn't carry the on-machine speech engine." };
  try { return { url: seams?.pkg ?? import.meta.resolve("sherpa-onnx-node") }; }
  catch { return { why: "The on-machine speech engine (sherpa-onnx) isn't installed here. It's an optional part of Outpost: npm install in Outpost's folder brings it where there's a build for this machine." }; }
}

type Fetching = { model: MachineModelId; stop: AbortController; done: Promise<void> };
let fetching: Fetching | undefined;
let fetchFailed: { model: MachineModelId; reason: string } | undefined;
let loadFailed: { model: MachineModelId; until: number; reason: string } | undefined;

export type MachineStateName = "unavailable" | "missing" | "fetching" | "idle" | "loading" | "ready" | "failed";
export type MachineState = {
  // Whether a clip can be heard now, and when not, one line saying why.
  ready: boolean; reason?: string;
  state: MachineStateName;
  model: MachineModelId;
  models: { id: MachineModelId; name: string; about: string; bytes: number; fetched: boolean; words: boolean }[];
  // While a model comes in: how far it's got. failed: why the last fetch stopped (what came is kept).
  fetch?: { model: MachineModelId; got: number; bytes: number; failed?: string };
  language: "en"; languages: string;
  where: string;
};
// How far a model's fetch has got: the files it has, and the one coming in.
function got(m: MachineModel): number {
  return m.files.reduce((n, f) => { const p = fileOf(m, f.path); return n + (existsSync(p) ? f.bytes : Math.min(f.bytes, sizeOf(`${p}.part`))); }, 0);
}

// A start that failed, in one line: what failed, and when it's tried again.
const wouldnt = (m: MachineModel, reason: string) => `${m.name} wouldn't start on this machine: ${reason.replace(/\.?$/, ".")} It's tried again in half a minute, or at once when you choose it again in Settings → Voice.`;
// Settings was touched (the listener was chosen, or a model asked for): a start that failed is
// forgotten, and the next clip tries again.
export function tryMachineAgain(): void { loadFailed = undefined; }

// The engine as it is for the model chosen. Never loads or fetches anything.
export function machineState(chosen: MachineModelId): MachineState {
  const m = modelOf(chosen), p = pkg();
  const list = models().map((x) => ({ id: x.id, name: x.name, about: x.about, bytes: bytesOf(x), fetched: machineFetched(x.id), words: x.words }));
  const at = fetching ? modelOf(fetching.model) : fetchFailed ? modelOf(fetchFailed.model) : undefined;
  const fetch = at ? { model: at.id, got: got(at), bytes: bytesOf(at), ...(!fetching && fetchFailed ? { failed: fetchFailed.reason } : {}) } : undefined;
  const base = { model: m.id, models: list, ...(fetch ? { fetch } : {}), language: "en" as const, languages: MACHINE_LANGUAGES, where: MACHINE_WHERE };
  const not = (state: MachineStateName, reason: string): MachineState => ({ ready: false, reason, state, ...base });
  if (p.why) return not("unavailable", p.why);
  if (fetching?.model === m.id) return not("fetching", `${m.name} is still coming in. It can listen once it's here.`);
  if (!machineFetched(m.id)) return not("missing", `Download ${m.name} in Settings → Voice to dictate on this machine.`);
  if (loadFailed?.model === m.id && Date.now() < loadFailed.until) return not("failed", wouldnt(m, loadFailed.reason));
  const state: MachineStateName = helper?.model === m.id ? (helper.ready ? "ready" : "loading") : "idle";
  return { ready: true, state, ...base };
}

// ---------- Fetching a model ----------
const sha256Of = (path: string) => new Promise<string>((done, wrong) => {
  const h = createHash("sha256");
  createReadStream(path).on("data", (b) => h.update(b)).on("end", () => done(h.digest("hex"))).on("error", wrong);
});

// Start fetching a model, if it isn't here; the state says how far it's got. One at a time.
export function fetchModel(id: MachineModelId): void {
  const m = modelOf(id), p = pkg();
  if (p.why) throw new ProviderError(p.why);
  // Asked for, whether or not it's here already: a start of it that failed is tried again.
  if (loadFailed?.model === m.id) loadFailed = undefined;
  if (fetching?.model === m.id || machineFetched(m.id)) return;
  if (fetching) throw new ProviderError(`${modelOf(fetching.model).name} is still coming in. Wait for it, or remove it, before fetching another.`);
  fetchFailed = undefined;
  const stop = new AbortController();
  // Each request is stopped with the fetch when the model is removed meanwhile.
  const fetcher: typeof fetch = (url, init) => (seams?.fetch ?? fetch)(url, { ...init, signal: init?.signal ? AbortSignal.any([init.signal, stop.signal]) : stop.signal });
  const done = (async () => {
    for (const f of m.files) {
      if (stop.signal.aborted) return;
      const path = fileOf(m, f.path);
      if (existsSync(path)) continue;
      await download(`https://huggingface.co/${m.repo}/resolve/${m.revision}/${f.path}`, path, f, { fetch: fetcher, stallMs: seams?.stallMs });
    }
  })().then(
    () => undefined,
    (err) => { if (!stop.signal.aborted) fetchFailed = { model: m.id, reason: String(err?.message ?? err).slice(0, 300) }; },
  ).finally(() => { if (fetching?.stop === stop) fetching = undefined; });
  fetching = { model: m.id, stop, done };
}
// For tests: the fetch going now, to wait on.
export const fetchDone = (): Promise<void> => fetching?.done ?? Promise.resolve();

// Remove a model's files (all of them, a fetch partway through too), and the helper if it's that model.
export async function removeModel(id: MachineModelId): Promise<void> {
  const m = modelOf(id);
  if (fetching?.model === m.id) { fetching.stop.abort(); await fetching.done; }
  if (helper?.model === m.id) await shut();
  if (fetchFailed?.model === m.id) fetchFailed = undefined;
  if (loadFailed?.model === m.id) loadFailed = undefined;
  for (const f of m.files) checked.delete(fileOf(m, f.path));
  tokensOf.delete(m.id);
  rmSync(folderOf(m), { recursive: true, force: true });
}

// A file is checked against its SHA-256 when it's fetched, and once more the first time this
// process loads it (what runs is the file that was pinned, whatever happened to the folder since).
// One that doesn't check out is removed: it's fetched again when asked.
const checked = new Map<string, string>(); // path → size:mtime it was checked at
async function verified(m: MachineModel): Promise<void> {
  for (const f of m.files) {
    const path = fileOf(m, f.path);
    let st; try { st = statSync(path); } catch { throw new ProviderError(`Download ${m.name} in Settings → Voice to dictate on this machine.`); }
    const stamp = `${st.size}:${st.mtimeMs}`;
    if (checked.get(path) === stamp) continue;
    if (st.size !== f.bytes || await sha256Of(path) !== f.sha256) {
      rmSync(path, { force: true });
      throw new ProviderError(`${m.name}'s ${f.path} on disk wasn't the file that was fetched, so it was removed. Download it again in Settings → Voice.`);
    }
    checked.set(path, stamp);
  }
}

// ---------- The helper ----------
// ended: Outpost ended it itself (idle, another model wanted, the model removed, shutting down).
// Its going is then no failure of the model's, whatever its process says on the way out.
type Helper = { model: MachineModelId; child: ChildProcess; ready: boolean; started: Promise<void>; asked: Map<number, { done: (t: string[]) => void; wrong: (e: Error) => void }>; gone?: Error; ended?: boolean };
let helper: Helper | undefined;
let next = 0;
let idle: ReturnType<typeof setTimeout> | undefined;

// The recognizer's settings for a model: its files, a few threads at most (half the cores, as the
// memory model has), and beam search where it takes hot words.
function configOf(m: MachineModel) {
  const at = (p: string) => fileOf(m, p);
  const modelConfig = m.kind === "moonshine"
    ? { moonshine: { preprocessor: at("preprocess.onnx"), encoder: at("encode.int8.onnx"), uncachedDecoder: at("uncached_decode.int8.onnx"), cachedDecoder: at("cached_decode.int8.onnx") } }
    : { transducer: { encoder: at("encoder.int8.onnx"), decoder: at("decoder.int8.onnx"), joiner: at("joiner.int8.onnx") }, modelType: "nemo_transducer" };
  return {
    featConfig: { sampleRate: 16000, featureDim: 80 },
    modelConfig: { ...modelConfig, tokens: at("tokens.txt"), numThreads: Math.max(1, Math.min(4, Math.floor(cpus().length / 2))), debug: 0, provider: "cpu" },
    decodingMethod: m.words ? "modified_beam_search" : "greedy_search",
    maxActivePaths: 4,
  };
}

function start(m: MachineModel, url: string): Helper {
  // Only what a process needs to run: none of the outpost's keys go with it.
  const env: NodeJS.ProcessEnv = {};
  for (const k of ["PATH", "HOME", "TMPDIR", "LANG", "LC_ALL"]) if (process.env[k]) env[k] = process.env[k];
  const child = fork(HELPER, [], { execArgv: [], serialization: "advanced", stdio: ["ignore", "ignore", "pipe", "ipc"], env });
  let said = "";
  child.stderr?.on("data", (b: Buffer) => { said = (said + b.toString("utf8")).slice(-400); });
  const h: Helper = { model: m.id, child, ready: false, started: Promise.resolve(), asked: new Map() };
  const end = (why: Error) => {
    h.gone ??= why;
    for (const a of h.asked.values()) a.wrong(why);
    h.asked.clear();
    if (helper === h) helper = undefined;
  };
  h.started = new Promise<void>((done, wrong) => {
    const timer = setTimeout(() => { wrong(new Error(`it didn't load in ${Math.round((seams?.loadMs ?? LOAD_MS) / 1000)} s`)); child.kill("SIGKILL"); }, seams?.loadMs ?? LOAD_MS);
    child.on("message", (msg: any) => {
      if (msg?.ready) { clearTimeout(timer); h.ready = true; return done(); }
      if (msg?.failed) { clearTimeout(timer); return wrong(new Error(msg.failed)); }
      const a = h.asked.get(msg?.id);
      if (!a) return;
      h.asked.delete(msg.id);
      if (msg.error) a.wrong(new ProviderError(`The on-machine model couldn't hear that clip: ${String(msg.error).replace(/\.?$/, ".")}`, { passing: true }));
      else a.done(Array.isArray(msg.texts) ? msg.texts.map(String) : []);
      if (!h.asked.size) child.unref();
    });
    child.on("exit", (code, signal) => {
      clearTimeout(timer);
      const how = signal ? `ended by ${signal}` : `ended with ${code}`;
      const tail = said.trim().split("\n").pop()?.slice(0, 200);
      const why = new Error(`its process ${how}${tail ? ` (${tail})` : ""}`);
      wrong(why);
      end(why);
    });
    child.on("error", (err) => { clearTimeout(timer); wrong(err); end(err); });
  });
  // Nothing waits on it: a server with nothing else to do ends whether or not it's running.
  child.unref();
  (child as unknown as { channel?: { unref(): void } }).channel?.unref();
  child.send({ load: { pkg: url, config: configOf(m) } });
  return h;
}

// The helper for a model, loaded: started if it isn't, and the one for another model ended first.
async function helperFor(m: MachineModel): Promise<Helper> {
  if (helper && helper.model !== m.id) await shut();
  if (!helper) {
    const p = pkg();
    if (p.why) throw new ProviderError(p.why);
    if (loadFailed?.model === m.id && Date.now() < loadFailed.until) throw new ProviderError(wouldnt(m, loadFailed.reason));
    await verified(m);
    if (helper) return helperFor(m); // (another clip started it meanwhile)
    // The idle timer left by a helper that died is for that one: it mustn't end this one as it loads.
    clearTimeout(idle);
    helper = start(m, p.url!);
  }
  const h = helper;
  try { await h.started; }
  catch (err: any) {
    if (helper === h) helper = undefined;
    // Ended by Outpost while it loaded (another model was chosen, this one removed, the outpost
    // closing): the model didn't fail, so nothing is held against it. This clip is lost to it.
    if (h.ended) throw new ProviderError(`${m.name} was stopped while it was starting (another model was chosen, or Outpost is closing). Try again.`, { passing: true });
    // Every clip that waited on this start gets here: the first sets the pause, the rest keep it.
    const failed = loadFailed?.model === m.id && Date.now() < loadFailed.until ? loadFailed : { model: m.id, until: Date.now() + (seams?.retryMs ?? RETRY_MS), reason: String(err?.message ?? err).slice(0, 300) };
    loadFailed = failed;
    throw new ProviderError(wouldnt(m, failed.reason));
  }
  return h;
}

// End the helper: asked to go, and made to if it hasn't in a few seconds.
async function shut(): Promise<void> {
  clearTimeout(idle);
  const h = helper;
  helper = undefined;
  if (!h || h.child.exitCode !== null || h.child.signalCode !== null) return;
  h.ended = true;
  const ended = new Promise<void>((done) => h.child.once("exit", () => done()));
  try { h.child.send({ close: true }); } catch { /* already going */ }
  const late = setTimeout(() => h.child.kill("SIGKILL"), 3000);
  await ended;
  clearTimeout(late);
}
export const shutMachine = shut;
// For tests: the helper's process, while there is one.
export const machinePid = (): number | undefined => helper?.child.pid;

function rest() {
  clearTimeout(idle);
  idle = setTimeout(() => {
    // Not one that has a clip, nor one still loading for a clip that waits on it.
    if (helper && (helper.asked.size || !helper.ready)) return rest();
    void shut();
  }, seams?.idleMs ?? IDLE_MS);
  idle.unref?.();
}

// ---------- Hearing a clip ----------
// The sound of a clip: 16-bit PCM samples, at a rate, in one or more channels.
export type Pcm16 = { rate: number; channels: number; data: Buffer };

// As numbers from -1 to 1, the channels mixed into one.
export function samplesOf(pcm: Pcm16): Float32Array {
  const ch = Math.max(1, pcm.channels), n = Math.floor(pcm.data.length / 2 / ch);
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    let s = 0;
    for (let c = 0; c < ch; c++) s += pcm.data.readInt16LE((i * ch + c) * 2);
    out[i] = s / ch / 32768;
  }
  return out;
}

// A clip cut into pieces of at most PIECE_MOST_S seconds, each cut at the quietest 50 ms between
// PIECE_LEAST_S and PIECE_MOST_S seconds in, so a cut falls between words.
export function piecesOf(samples: Float32Array, rate: number, least = PIECE_LEAST_S, most = PIECE_MOST_S): Float32Array[] {
  const out: Float32Array[] = [], win = Math.max(1, Math.round(rate * 0.05));
  let at = 0;
  while (samples.length - at > most * rate) {
    let cut = at + most * rate, low = Infinity;
    for (let s = at + least * rate; s + win <= at + most * rate; s += win) {
      let e = 0;
      for (let i = s; i < s + win; i++) e += samples[i] * samples[i];
      if (e < low) { low = e; cut = s + (win >> 1); }
    }
    out.push(samples.subarray(at, cut));
    at = cut;
  }
  out.push(samples.subarray(at));
  return out;
}

// The word list as the fix-up it can be for any model: a list word heard split by spaces or
// hyphens ("work tree", "quarter-master") or in other capitals is put back as the list spells it.
// It only joins and re-cases: a word the list doesn't hold is never touched.
const escape = (c: string) => c.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
export function rejoin(text: string, words: readonly string[]): string {
  let t = text;
  for (const w of [...words].sort((a, b) => b.length - a.length)) {
    const pat = w.trim().split(/\s+/).map((part) => [...part].map(escape).join("[ -]?")).join("[ -]+");
    if (pat) t = t.replace(new RegExp(`(?<![\\p{L}\\p{N}])${pat}(?![\\p{L}\\p{N}])`, "giu"), w);
  }
  return t;
}

// The word list as hot words, for a model that takes them: each word in the model's own pieces
// (its tokens.txt, longest first; "▁" starts a word), the phrases parted by "/", each with its
// boost. A word the pieces can't spell is left out.
const tokensOf = new Map<MachineModelId, Set<string>>();
export function hotwordsFor(pieces: Set<string>, words: readonly string[], boost = HOTWORD_BOOST): string {
  const spell = (word: string): string[] | null => {
    let w = `▁${word}`;
    const out: string[] = [];
    while (w.length) {
      let n = w.length;
      while (n > 0 && !pieces.has(w.slice(0, n))) n--;
      if (!n) return null;
      out.push(w.slice(0, n));
      w = w.slice(n);
    }
    return out;
  };
  return words.map((phrase) => {
    const parts = phrase.toLowerCase().split(/\s+/).filter(Boolean).map(spell);
    return parts.length && parts.every(Boolean) ? `${parts.flat().join(" ")} :${boost}` : "";
  }).filter(Boolean).join("/");
}
function hotwords(m: MachineModel, words: readonly string[]): string | undefined {
  if (!m.words || !words.length) return undefined;
  let pieces = tokensOf.get(m.id);
  if (!pieces) {
    pieces = new Set(readFileSync(fileOf(m, "tokens.txt"), "utf8").split("\n").map((l) => l.split(" ")[0]).filter(Boolean));
    tokensOf.set(m.id, pieces);
  }
  return hotwordsFor(pieces, words) || undefined;
}

// A clip's words, through the model chosen. Throws a ProviderError a person can read.
export async function hearOnMachine(pcm: Pcm16, o: { model: MachineModelId; words: readonly string[] }): Promise<string> {
  const m = modelOf(o.model);
  const state = machineState(m.id);
  if (!state.ready) throw new ProviderError(state.reason ?? `${m.name} isn't ready.`);
  const samples = samplesOf(pcm);
  const h = await helperFor(m);
  const id = next++;
  const ms = seams?.answerMs ?? ANSWER_MS;
  const hot = hotwords(m, o.words);
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const texts = await new Promise<string[]>((done, wrong) => {
      if (h.gone) return wrong(h.gone);
      h.asked.set(id, { done, wrong });
      timer = setTimeout(() => { h.asked.delete(id); wrong(Object.assign(new Error(`it gave no answer in ${Math.round(ms / 1000)} s`), { late: true })); }, ms);
      h.child.ref(); // (held while it has a clip, so a process waiting on it doesn't end under it)
      h.child.send({ id, pieces: piecesOf(samples, pcm.rate), rate: pcm.rate, ...(hot ? { hotwords: hot } : {}) });
    });
    rest();
    return rejoin(texts.filter(Boolean).join(" "), o.words);
  } catch (err: any) {
    if (err instanceof ProviderError) { rest(); throw err; }
    // The helper died under the clip, or stopped answering: it's ended, and started again next time.
    if (err?.late) h.child.kill("SIGKILL");
    if (helper === h) helper = undefined;
    throw new ProviderError(`The on-machine model stopped while it was listening (${String(err?.message ?? err).slice(0, 200)}). Try again: it starts afresh.`, { passing: true });
  } finally {
    clearTimeout(timer);
  }
}
