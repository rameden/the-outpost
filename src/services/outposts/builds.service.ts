// What's built from this checkout to be run: the page (ui/dist, scripts/ui-build.ts) and, for the
// production build, the server (dist/server.js, scripts/server-build.ts). Which code each was built
// from, and how a new build takes the place of the one being served.
//
// Every build leaves a record beside what it made (built-from.json): the files it was built from,
// by what was in them, and the commit the checkout was on. The files are the build's own list of
// what it read, not one kept by hand, so whatever folder the page comes to import from is counted.
// A build is current while every one of those files still says the same; one with no record, or
// with a file of its own gone, isn't. (Not by the files' times: a git pull, a copy and a checkout
// all move those.) Packages are counted by the lock file and by npm's own note of what it installed.
//
// Nothing is built where it's served from. A build is made in a folder of its own and then either
// - put in place (settle): its files are moved in one by one, scripts and styles before the pages
//   that name them, so there's a whole page and a whole server build at every moment. The files of
//   the build before stay, for the pages still open that may yet ask for one; the ones from before
//   that go. Or
// - left beside it (ui/dist.next, dist.next), which is what an update does: what's running goes on
//   with the page and the server it has, and the next start puts the new ones in place (putInPlace).
// So a build that fails, or is cut off, changes nothing that's being served.
//
// The updater (update.service.ts), the build scripts and what starts an outpost (scripts/outpost.ts)
// use it; it uses nothing of the camp.

import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, isAbsolute, join, relative } from "node:path";

export type Part = "page" | "server";

const LIVE: Record<Part, string> = { page: join("ui", "dist"), server: "dist" };
// What's asked for first, and names the rest: moved in last.
const ENTRIES: Record<Part, string[]> = { page: ["hub.html", "index.html"], server: ["server.js"] };
export const BUILD_SCRIPT: Record<Part, string> = { page: join("scripts", "ui-build.ts"), server: join("scripts", "server-build.ts") };
const RECORD = "built-from.json";
// What decides which packages a build is made with: what's asked for, and what npm put there.
const PACKAGES = ["package-lock.json", join("node_modules", ".package-lock.json")];

const liveDir = (root: string, part: Part) => join(root, LIVE[part]);
const nextDir = (root: string, part: Part) => `${liveDir(root, part)}.next`;

export type BuildRecord = {
  commit: string;                 // where the checkout was, for saying it; what counts is `inputs`
  inputs: Record<string, string>; // each file it was built from, by its path in the checkout → its SHA-256
  outputs: string[];              // the files the build is made of
  before: string[];               // the ones kept of the build before it
};

const strings = (x: unknown): x is string[] => Array.isArray(x) && x.every((s) => typeof s === "string");
function recordIn(dir: string): BuildRecord | null {
  try {
    const r = JSON.parse(readFileSync(join(dir, RECORD), "utf8")) as Partial<BuildRecord>;
    if (!r.inputs || typeof r.inputs !== "object" || !strings(r.outputs)) return null;
    return { commit: typeof r.commit === "string" ? r.commit : "", inputs: r.inputs, outputs: r.outputs, before: strings(r.before) ? r.before : [] };
  } catch { return null; }
}

const hashOf = (file: string) => {
  try { return createHash("sha256").update(readFileSync(file)).digest("hex"); }
  catch { return "gone"; }
};

// A build's own list of what it read, as files of this checkout: without the packages (PACKAGES
// says which those were) and the modules the build tool makes up itself.
export function sourcesOf(root: string, read: Iterable<string>): string[] {
  const real = realpathSync(root);
  const files = new Set<string>();
  for (const id of read) {
    const path = id.replace(/\?.*$/, "");
    if (id.startsWith("\0") || !path) continue;
    const file = isAbsolute(path) ? relative(path.startsWith(real) ? real : root, path) : path;
    if (/(^|[\\/])node_modules[\\/]/.test(file)) continue;
    if (existsSync(join(root, file)) && statSync(join(root, file)).isFile()) files.add(file);
  }
  return [...files].sort();
}

// A file changed since the build began may have been read before or after: it's recorded as
// neither, so the build isn't taken for one of the code as it is now.
function recordOf(root: string, read: Iterable<string>, since: number): Record<string, string> {
  const changed = (file: string) => { try { return statSync(join(root, file)).mtimeMs >= since; } catch { return false; } };
  return Object.fromEntries([...sourcesOf(root, read), ...PACKAGES].map((f) => [f, changed(f) ? "changed while it was being built" : hashOf(join(root, f))]));
}

const isCurrent = (root: string, dir: string): boolean => {
  const r = recordIn(dir);
  return !!r && r.outputs.length > 0 && r.outputs.every((f) => existsSync(join(dir, f)))
    && Object.entries(r.inputs).every(([f, was]) => hashOf(join(root, f)) === was);
};

const filesIn = (dir: string, under = ""): string[] =>
  !existsSync(join(dir, under)) ? [] : readdirSync(join(dir, under), { withFileTypes: true }).flatMap((e) => {
    const file = join(under, e.name);
    return e.isDirectory() ? filesIn(dir, file) : file === RECORD ? [] : [file];
  });

// Whether there's a build to run at all, of whatever code.
export const isBuilt = (root: string, part: Part) => ENTRIES[part].every((f) => existsSync(join(liveDir(root, part), f)));
// Whether what would be run now is built from the code as it is now.
export const isLive = (root: string, part: Part) => isCurrent(root, liveDir(root, part));
// Whether the next start has a build of the code as it is now: in place, or waiting beside it.
export const isReady = (root: string, part: Part) => isLive(root, part) || isCurrent(root, nextDir(root, part));
// The commit the build in place was made at, "" if that isn't known.
export const builtAt = (root: string, part: Part) => recordIn(liveDir(root, part))?.commit ?? "";
// The build in place, told apart from any other of different code.
export const buildId = (root: string, part: Part) => {
  const r = recordIn(liveDir(root, part));
  return r ? createHash("sha256").update(JSON.stringify(r.inputs)).digest("hex") : "";
};

// Move the build in `from` into the place it's served from (see the top).
function settle(root: string, part: Part, from: string): void {
  const built = recordIn(from);
  if (!built) throw new Error(`There's no whole build in ${from}.`);
  const live = liveDir(root, part), was = recordIn(live);
  // A page with no record may be of any files here, so all of them are kept this once. (dist/ has
  // others' files in it too, and the server's own keep their names: there it's only what's recorded.)
  const before = !was ? (part === "page" ? filesIn(live) : []) : was.outputs.join() === built.outputs.join() ? was.before : was.outputs;
  rmSync(join(live, RECORD), { force: true }); // until every file is in, it's nobody's build
  const last = (f: string) => ENTRIES[part].indexOf(f);
  for (const file of [...built.outputs].sort((a, b) => last(a) - last(b))) {
    mkdirSync(dirname(join(live, file)), { recursive: true });
    renameSync(join(from, file), join(live, file));
  }
  const keep = new Set([...built.outputs, ...before]);
  for (const file of was?.before ?? []) if (!keep.has(file)) rmSync(join(live, file), { force: true });
  writeFileSync(join(live, RECORD), JSON.stringify({ ...built, before: before.filter((f) => !built.outputs.includes(f)) } satisfies BuildRecord));
  rmSync(from, { recursive: true, force: true });
}

const asideOf = (root: string, part: Part) => `${liveDir(root, part)}.${process.pid}.tmp`;

// Put the build that's waiting in place, if there is one and what's in place isn't current already.
// Taken under this process's own name first, so of two starts at once only one moves it.
export function putInPlace(root: string, part: Part): void {
  if (isLive(root, part)) return;
  const mine = asideOf(root, part);
  rmSync(mine, { recursive: true, force: true });
  try { renameSync(nextDir(root, part), mine); }
  catch (e) { if ((e as NodeJS.ErrnoException).code === "ENOENT") return; throw e; }
  settle(root, part, mine);
}

// What a start runs, made current: whatever isn't, and has no new build waiting, is built by `make`
// (true when it worked), and the new builds go in place only once all of them are there, so a page
// is never put in front of a server it wasn't made with. "ready", or when a build failed: "before",
// everything there is a build of before (run that, and say so), or "none", something has never been built.
export function readyToStart(root: string, parts: Part[], make: (part: Part) => boolean): "ready" | "before" | "none" {
  if (!parts.every((p) => isReady(root, p) || make(p))) return parts.every((p) => isBuilt(root, p)) ? "before" : "none";
  for (const p of parts) putInPlace(root, p);
  return "ready";
}

// What a build that was killed left behind.
function sweep(root: string, part: Part): void {
  const live = liveDir(root, part), name = basename(live);
  if (!existsSync(dirname(live))) return;
  for (const f of readdirSync(dirname(live))) {
    const pid = f.startsWith(`${name}.`) ? Number(/^\.(\d+)\.tmp$/.exec(f.slice(name.length))?.[1] ?? 0) : 0;
    if (!pid || pid === process.pid) continue;
    try { process.kill(pid, 0); }
    catch (e) { if ((e as NodeJS.ErrnoException).code === "ESRCH") rmSync(join(dirname(live), f), { recursive: true, force: true }); }
  }
}

// Make a build, away from what's served, and put it in place; or with `next`, leave it for the next
// start. `ifStale`: only when there isn't one of the code as it is now. `make` builds into the
// folder it's given and answers with every file it read. Says whether it had to build.
export async function build(root: string, part: Part, o: { next: boolean; ifStale: boolean; commit: string; make: (out: string) => Promise<Iterable<string>> }): Promise<boolean> {
  if (o.ifStale) {
    if (!isLive(root, part) && !o.next && isReady(root, part)) putInPlace(root, part);
    if (o.next ? isReady(root, part) : isLive(root, part)) return false;
  }
  sweep(root, part);
  const out = asideOf(root, part), next = nextDir(root, part);
  rmSync(out, { recursive: true, force: true });
  mkdirSync(out, { recursive: true });
  try {
    const since = Date.now();
    const read = await o.make(out);
    const outputs = filesIn(out).sort();
    const missing = ENTRIES[part].filter((f) => !outputs.includes(f));
    if (missing.length) throw new Error(`The build made no ${missing.join(" or ")}.`);
    writeFileSync(join(out, RECORD), JSON.stringify({ commit: o.commit, inputs: recordOf(root, read, since), outputs, before: [] } satisfies BuildRecord));
    rmSync(next, { recursive: true, force: true }); // of older code than this one
    if (o.next) renameSync(out, next); else settle(root, part, out);
    return true;
  } finally { rmSync(out, { recursive: true, force: true }); }
}
