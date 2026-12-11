// Outposts: make, list and start them (src/config/outpost.ts says what an outpost is).
//
//   npm run outpost                      list them: Mae (this checkout) and those in ~/Outposts
//   npm run outpost -- new Work          make one, on the next free port (--port 4800 to choose;
//                                        --about "what it's for" to describe it for the crew)
//   npm run outpost -- start Work        run it, serving the last build of the page (like ui:serve)
//   npm run outpost -- start Work --dev  run it with the page reloading as you edit (like npm run ui)
//   npm run outpost -- start Work --prod run the last production build (dist/server.js, from npm run build)
//   npm run outpost -- link Work         a one-time sign-in link for a running outpost (ten minutes),
//                                        for one that was started where its own link isn't printed
//                                        (a job kept by scripts/keep/keep.sh: src/services/outposts/signin-print.service.ts)
//   npm run outpost -- where Work        name, slug, port, folder and mae|other, tab-separated
//                                        (for scripts/keep/keep.sh)
//
// `npm start` (scripts/launch.ts) is the same from a page: a star chart of them all, where
// you pick the one to enter.
//
// Each outpost keeps its own camp/ (crew, memory, settings, keys, jobs), its own skills/ and its
// own .env, so connect its models and accounts from its own Settings. The crew's built-in skills
// come from this checkout and are brought up to date in each outpost as it starts; skills an
// outpost learns or installs stay in that outpost.

import { spawn, spawnSync, type ChildProcess, type StdioOptions } from "node:child_process";
import { copyFileSync, cpSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { createConnection } from "node:net";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { DEFAULT_NAME, OUTPOST_FILE, cleanDescription, cleanName, outpostSlug, outpostsHome, readOutpost, type Outpost } from "../src/config/outpost.ts";
import { campFile, campOf } from "../src/config/paths.ts";
import { AskError, askWithKey } from "../src/utils/keyedask.ts";
import { gitSafe } from "../src/utils/gitsafe.ts";

export const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");

export type Place = Outpost & { dir: string };

// Mae first (this checkout), then the rest by name.
export function outposts(home = outpostsHome()): Place[] {
  const others = existsSync(home)
    ? readdirSync(home, { withFileTypes: true })
      .filter((d) => d.isDirectory() && existsSync(join(home, d.name, OUTPOST_FILE)))
      .map((d) => ({ ...readOutpost(join(home, d.name)), dir: join(home, d.name) }))
      .sort((a, b) => a.name.localeCompare(b.name))
    : [];
  return [{ ...readOutpost(ROOT), dir: ROOT }, ...others];
}

export const find = (name: string) => {
  const want = cleanName(name).toLowerCase();
  // By its name, or by its folder's (a renamed outpost keeps the folder it was made with).
  return outposts().find((o) => o.name.toLowerCase() === want || outpostSlug(o.name) === outpostSlug(name) || (o.dir !== ROOT && basename(o.dir) === outpostSlug(name)));
};

export const listening = (port: number) => new Promise<boolean>((done) => {
  const s = createConnection({ host: "127.0.0.1", port });
  s.setTimeout(400);
  s.once("connect", () => { s.destroy(); done(true); });
  s.once("error", () => done(false));
  s.once("timeout", () => { s.destroy(); done(false); });
});

// The crew's built-in skills (the ones this checkout tracks), copied over the outpost's own copies.
// Without git, the first copy is the whole folder, and nothing is overwritten after.
function syncSkills(dir: string) {
  if (dir === ROOT) return;
  const tracked = spawnSync("git", ["-C", ROOT, "ls-files", "skills"], { encoding: "utf8", env: gitSafe(process.env) });
  if (tracked.status !== 0) return void cpSync(join(ROOT, "skills"), join(dir, "skills"), { recursive: true, force: false });
  for (const rel of tracked.stdout.split("\n").filter(Boolean)) {
    mkdirSync(dirname(join(dir, rel)), { recursive: true });
    copyFileSync(join(ROOT, rel), join(dir, rel));
  }
}

export function create(rawName: string, port?: number, rawDescription?: string): Place {
  const name = cleanName(rawName);
  const slug = outpostSlug(name);
  if (!name || !slug) throw new Error("Give the outpost a name with a letter or digit in it: npm run outpost -- new Work");
  if (find(name)) throw new Error(`There's already an outpost called ${find(name)!.name}.`);
  const dir = join(outpostsHome(), slug);
  if (existsSync(dir)) throw new Error(`${dir} is already there. Pick another name, or move it.`);
  const taken = new Set(outposts().map((o) => o.port));
  if (port !== undefined && (!Number.isInteger(port) || port < 1024 || port > 65535)) throw new Error("--port takes a number from 1024 to 65535.");
  if (port !== undefined && taken.has(port)) throw new Error(`Port ${port} is another outpost's.`);
  let p = port ?? Math.max(...taken) + 1;
  while (taken.has(p)) p++;
  mkdirSync(campOf(dir), { recursive: true });
  const description = cleanDescription(rawDescription);
  writeFileSync(join(dir, OUTPOST_FILE), JSON.stringify({ name, port: p, ...(description ? { description } : {}) }, null, 2) + "\n");
  syncSkills(dir);
  return { name, port: p, ...(description ? { description } : {}), dir };
}

// Bring the page's build up to date (when it's stale), as `npm run ui:serve` does before it serves.
export function buildPage(): number {
  return spawnSync(process.execPath, ["--import", import.meta.resolve("tsx"), join(ROOT, "scripts", "ui-build.ts"), "--if-stale"], { cwd: ROOT, stdio: "inherit" }).status ?? 1;
}

// The next release notes, written in this checkout by a process of their own (scripts/release-notes.ts). Resolves when it's done.
export function writeReleaseNotesNow(): Promise<void> {
  const env = pathToFileURL(join(ROOT, "scripts", "env.mjs")).href; // Mae's .env, for the small model
  const child = spawn(process.execPath, ["--import", env, "--import", import.meta.resolve("tsx"), join(ROOT, "scripts", "release-notes.ts")], { cwd: ROOT, stdio: ["ignore", "ignore", "inherit"] });
  return new Promise((done) => { child.once("exit", () => done()); child.once("error", () => done()); });
}

// How an outpost's server runs: "src" is the camp from src/ through tsx, serving the last build of
// the page (like ui:serve); "dev" puts Vite in front, the page reloading as you edit (like npm run
// ui); "prod" is the production build, dist/server.js under plain node (npm run build makes it).
export type RunMode = "src" | "dev" | "prod";

export const SERVER_BUILD = join(ROOT, "dist", "server.js");

// The outpost's own server, running in its own folder.
// `more`: anything else to tell it (the star chart says where it is, so the outpost can link back).
export function spawnOutpost(o: Place, mode: RunMode, stdio: StdioOptions = "inherit", more: Record<string, string> = {}): ChildProcess {
  syncSkills(o.dir);
  const env = pathToFileURL(join(ROOT, "scripts", "env.mjs")).href; // loads the outpost's own .env
  const dev = mode === "dev";
  // Each outpost's dev page gets its own port too, so two can be open at once.
  const vars = { ...process.env, ...more, CAMP_PORT: String(o.port), ...(dev && !process.env.CAMP_UI_PORT ? { CAMP_UI_PORT: String(5173 + o.port - 4747) } : {}), ...(mode === "prod" ? { NODE_ENV: "production" } : {}) };
  if (mode === "prod") return spawn(process.execPath, ["--import", env, SERVER_BUILD], { cwd: o.dir, env: vars, stdio });
  const entry = dev ? join(ROOT, "scripts", "ui-dev.ts") : join(ROOT, "src", "server.ts");
  return spawn(process.execPath, ["--import", env, "--import", import.meta.resolve("tsx"), entry], { cwd: o.dir, env: vars, stdio });
}

// The production build has to be there before an outpost can run it.
export function needServerBuild() {
  if (!existsSync(SERVER_BUILD)) throw new Error("There's no production build yet (dist/server.js): run npm run prod, or npm run build first.");
}

async function start(o: Place, mode: RunMode) {
  if (await listening(o.port)) throw new Error(`Something is already on port ${o.port}: is Outpost ${o.name} running?`);
  if (mode === "prod") needServerBuild();
  if (mode === "src") { const built = buildPage(); if (built !== 0) process.exit(built); }
  const child = spawnOutpost(o, mode);
  for (const sig of ["SIGINT", "SIGTERM"] as const) process.on(sig, () => child.kill(sig));
  child.on("exit", (code) => process.exit(code ?? 0));
}

// A sign-in link from the running outpost itself, asked for with its key (camp/.token, which is
// yours to read), as Settings → Devices & uploads does. Printed here, never to a log. The key
// itself never goes to the port: whatever answers there may not be the outpost (one that took the
// port while it was down, or got in front of it), so the ask carries a proof of the key and the
// link comes back sealed under it (src/utils/keyedask.ts). An outpost from before that, or
// anything else on the port, is told nothing and gives nothing.
export async function signInLink(o: Place): Promise<string> {
  let token = "";
  try { token = readFileSync(join(o.dir, campFile(".token")), "utf8").trim(); } catch { /* none yet */ }
  if (!token) throw new Error(`Outpost ${o.name} has no key yet: start it once first.`);
  // To 127.0.0.1, but as localhost: the link names the address the request came to, and a browser keeps the key for that one.
  let answer: { status: number; body: unknown };
  try { answer = await askWithKey({ port: o.port, key: token, header: "x-camp-proof", method: "POST", path: "/api/login/link" }); }
  catch (e) {
    if (e instanceof AskError && e.why === "unproven") throw new Error(`What answered on port ${o.port} didn't show it holds Outpost ${o.name}'s key, so it was asked nothing more. If Outpost ${o.name} is running, it was started before it took asks like this: stop it and start it again.`);
    throw new Error(`Outpost ${o.name} isn't running on port ${o.port}.`);
  }
  const j = (answer.body ?? {}) as { link?: unknown; error?: unknown };
  if (answer.status === 200 && typeof j.link === "string") return j.link;
  throw new Error(`Outpost ${o.name} said no: ${typeof j.error === "string" ? j.error : answer.status}`);
}

async function list() {
  const all = outposts();
  const up = await Promise.all(all.map((o) => listening(o.port)));
  const width = Math.max(...all.map((o) => o.name.length));
  console.log("Outposts:\n");
  all.forEach((o, i) => console.log(`  ${up[i] ? "●" : "○"} ${o.name.padEnd(width)}  :${o.port}  ${o.dir === ROOT ? `${o.dir} (this checkout)` : o.dir}`));
  console.log(`\n● running  ○ stopped. Start one with: npm run outpost -- start <name>`);
}

async function main(args: string[]) {
  const [cmd = "list", ...rest] = args;
  const flag = (f: string) => rest.indexOf(f);
  const words = rest.filter((a, i) => !a.startsWith("--") && rest[i - 1] !== "--port" && rest[i - 1] !== "--about");
  if (cmd === "list") return list();
  if (cmd === "new") {
    const at = flag("--port");
    const about = flag("--about");
    const o = create(words.join(" "), at >= 0 ? Number(rest[at + 1]) : undefined, about >= 0 ? rest[about + 1] : undefined);
    console.log(`Made Outpost ${o.name}, at ${o.dir}, on port ${o.port}.`);
    console.log(`It starts empty: its own crew, memory and settings. Start it with: npm run outpost -- start ${o.name.includes(" ") ? `"${o.name}"` : o.name}`);
    return;
  }
  if (cmd === "where") {
    const name = words.join(" ") || DEFAULT_NAME;
    const o = find(name);
    if (!o) throw new Error(`No outpost called ${name}. These are: ${outposts().map((x) => x.name).join(", ")}.`);
    return void process.stdout.write([o.name, outpostSlug(o.name), o.port, o.dir, o.dir === ROOT ? "mae" : "other"].join("\t") + "\n");
  }
  if (cmd === "link") {
    const name = words.join(" ") || DEFAULT_NAME;
    const o = find(name);
    if (!o) throw new Error(`No outpost called ${name}. These are: ${outposts().map((x) => x.name).join(", ")}.`);
    console.log(`${await signInLink(o)}\n   Signs one browser into Outpost ${o.name}, once, within ten minutes.`);
    return;
  }
  if (cmd === "start") {
    const name = words.join(" ") || DEFAULT_NAME;
    const o = find(name);
    if (!o) throw new Error(`No outpost called ${name}. These are: ${outposts().map((x) => x.name).join(", ")}.`);
    return start(o, rest.includes("--dev") ? "dev" : rest.includes("--prod") ? "prod" : "src");
  }
  throw new Error(`Unknown: ${cmd}. Try list, new <name>, start <name> [--dev|--prod], link <name> or where <name>.`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).catch((e) => { console.error(e instanceof Error ? e.message : String(e)); process.exit(1); });
}
