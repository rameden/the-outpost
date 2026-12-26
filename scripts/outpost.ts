// Outposts: make, list and start them (src/config/outpost.ts says what an outpost is).
//
//   npm run outpost                      list them: Tosche Station (this checkout) and those in ~/Outposts
//   npm run outpost -- new Work          make one, on the next free port (--port 4800 to choose;
//                                        --about "what it's for" to describe it for the crew)
//   npm run outpost -- start Work        run it, serving the last build of the page (like ui:serve)
//   npm run outpost -- start Work --dev  run it with the page reloading as you edit (like npm run ui)
//   npm run outpost -- start Work --prod run the production build (dist/server.js), built first when the code has changed
//   npm run outpost -- start Work --branch claude/voice-key-card
//                                        run it on a branch's code instead of this checkout's, against
//                                        its own (real) data, as a test: a worktree for it at the
//                                        commit last pulled (scripts/branches.ts). It asks first
//                                        (--yes to say it's understood); --pull brings in the branch's
//                                        newest commits first. The next start without --branch is main.
//   npm run outpost -- branches          the branches' worktrees on this machine
//   npm run outpost -- drop <branch>     take a branch's worktree away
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
import { copyFileSync, cpSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createConnection } from "node:net";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { DEFAULT_NAME, OUTPOST_FILE, cleanDescription, cleanName, outpostSlug, outpostsHome, outpostsOf, readOutpost, type Outpost } from "../src/config/outpost.ts";
import { campFile, campOf } from "../src/config/paths.ts";
import { BUILD_SCRIPT, isLive, mixed, readyToStart, type Part } from "../src/services/outposts/builds.service.ts";
import { openDoors } from "../src/services/outposts/doors.service.ts";
import { AskError, askWithKey } from "../src/utils/keyedask.ts";
import { gitSafe } from "../src/utils/gitsafe.ts";
import { readLines } from "../src/utils/lines.ts";
import { takesSignal } from "../src/utils/signals.ts";
import { branchWorktrees, dropBranch, prepareBranch, runsFrom, type Code } from "./branches.ts";

export const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");

export type Place = Outpost & { dir: string };

// Tosche Station first (this checkout), then the rest by name.
export const outposts = (home = outpostsHome()): Place[] => outpostsOf(ROOT, home);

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

// The crew's built-in skills (the ones the code it runs tracks: this checkout's, or a branch's
// worktree's), copied over the outpost's own copies. Without git, the first copy is the whole
// folder, and nothing is overwritten after.
function syncSkills(dir: string, code = ROOT) {
  if (dir === code || dir === ROOT) return; // this checkout's outpost has them already, and a branch's never go over this checkout's own
  const tracked = spawnSync("git", ["-C", code, "ls-files", "-z", "skills"], { encoding: "utf8", env: gitSafe(process.env), timeout: 30_000 });
  if (tracked.status !== 0) return void cpSync(join(code, "skills"), join(dir, "skills"), { recursive: true, force: false });
  for (const rel of tracked.stdout.split("\0").filter(Boolean)) {
    mkdirSync(dirname(join(dir, rel)), { recursive: true });
    copyFileSync(join(code, rel), join(dir, rel));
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

// What this way of running is built from here, made current before anything is started on it
// (src/services/outposts/builds.service.ts): the page, and for `prod` the server too. It costs a
// look at the files when both are current, and a build made by an update goes in place.
// A page that won't build stops the start, as it says why. For `prod` the page and server of before
// are run instead, when they're there: "before", for the star chart to say so on its page.
// `alone`: this is one outpost's start, not the chart's. With others up, or the chart they'd be
// started from, all of them read the one page in ui/dist, so it stays the one they have ("held"), as
// when the chart starts one after an update; the new builds go in when the chart starts again, or
// with nothing up. A chart's own start is that moment: it puts them in place whatever else runs.
export function prepareBuilds(mode: RunMode, alone = false, by: Partial<Preparing> = {}): "ready" | "held" | "before" {
  const { root, make, servers, chart, say } = { ...PREPARING, ...by };
  const prod = mode === "prod", parts: Part[] = prod ? ["page", "server"] : ["page"];
  const moves = parts.some((p) => !isLive(root, p));
  const ready = readyToStart(root, parts, make, moves && alone && (servers() || chart()));
  if (ready === "none" || (ready === "before" && !prod)) throw new Error(`${prod ? "The production build" : "The page"} couldn't be built, so nothing was started. What went wrong is above.`);
  if (ready === "before") say("⚠️  The production build couldn't be made from the code here now (what went wrong is above), so this runs the one from before. The next start tries again.");
  if (ready === "held") say(`⚠️  Outpost is already running from this checkout, so ${prod ? "this runs the build that's in place, which isn't of the code here now" : "the page stays the one that's in place, which isn't of the code here now (this outpost's server is)"}. The new one goes in when the star chart starts again, or at a start with nothing running.`);
  if (ready === "ready" && moves && servers()) say("⚠️  An outpost started earlier is still running from this checkout. It has the new page now, but its server is the old one until it's started again.");
  if (prod && ready !== "ready" && mixed(root)) say("⚠️  The page in place and the server's build aren't from the same code, so parts of the page may not work until both are built again.");
  return ready;
}

// What it goes by, for a test to stand in for.
type Preparing = { root: string; make: (part: Part) => boolean; servers: () => boolean; chart: () => boolean; say: (line: string) => void };
const PREPARING: Preparing = {
  root: ROOT,
  make: (part) => spawnSync(process.execPath, ["--import", import.meta.resolve("tsx"), join(ROOT, BUILD_SCRIPT[part]), "--next", "--if-stale"], { cwd: ROOT, stdio: "inherit" }).status === 0,
  // Whether an outpost's server runs from this checkout (one that can't be told is taken for one that does), or its chart.
  servers: () => { try { return runsFrom(ROOT); } catch { return true; } },
  chart: () => openDoors().some((d) => d.what === "chart" && d.root === ROOT),
  say: (line) => console.error(line),
};

// The next release notes, written in this checkout by a process of their own (scripts/release-notes.ts). Resolves when it's done.
// show: where what it says goes, a line at a time, in place of this process's own output: the star
// chart gives its log, since its own output may be a pipe to a desktop app that has gone (scripts/branches.ts run).
export function writeReleaseNotesNow(show?: (line: string) => void): Promise<void> {
  const env = pathToFileURL(join(ROOT, "scripts", "env.mjs")).href; // Tosche Station's .env, for the small model
  const child = spawn(process.execPath, ["--import", env, "--import", import.meta.resolve("tsx"), join(ROOT, "scripts", "release-notes.ts")], { cwd: ROOT, stdio: ["ignore", "ignore", show ? "pipe" : "inherit"] });
  if (show && child.stderr) readLines(child.stderr, show);
  return new Promise((done) => { child.once("exit", () => done()); child.once("error", () => done()); });
}

// How an outpost's server runs: "src" is the camp from src/ through tsx, serving the last build of
// the page (like ui:serve); "dev" puts Vite in front, the page reloading as you edit (like npm run
// ui); "prod" is the production build, dist/server.js under plain node (built as it starts, when it isn't from the code here now).
export type RunMode = "src" | "dev" | "prod";

// The outpost's own server, running in its own folder.
// `more`: anything else to tell it (the star chart says where it is, so the outpost can link back).
// `code`: where the code it runs is, this checkout unless it's run on a branch (scripts/branches.ts).
export function spawnOutpost(o: Place, mode: RunMode, stdio: StdioOptions = "inherit", more: Record<string, string> = {}, code = ROOT): ChildProcess {
  syncSkills(o.dir, code);
  const env = pathToFileURL(join(code, "scripts", "env.mjs")).href; // loads the outpost's own .env
  const dev = mode === "dev";
  // Each outpost's dev page gets its own port too, so two can be open at once.
  const vars = { ...process.env, ...more, CAMP_PORT: String(o.port), ...(dev && !process.env.CAMP_UI_PORT ? { CAMP_UI_PORT: String(5173 + o.port - 4747) } : {}), ...(mode === "prod" ? { NODE_ENV: "production" } : {}) };
  if (mode === "prod") return spawn(process.execPath, ["--import", env, join(code, "dist", "server.js")], { cwd: o.dir, env: vars, stdio });
  const entry = dev ? join(code, "scripts", "ui-dev.ts") : join(code, "src", "server.ts");
  return spawn(process.execPath, ["--import", env, "--import", import.meta.resolve("tsx"), entry], { cwd: o.dir, env: vars, stdio });
}

// A branch's worktree made ready for this way of running: the page built (from src/), the server
// and the page (prod), or neither (dev, where Vite serves the page).
// pull: bring in its newest commits first (else it runs what was last pulled); expect: the commit
// it's to be at (scripts/branches.ts); signal: ends it early.
export const prepareFor = (branch: string, mode: RunMode, say?: (s: string) => void, { pull = false, expect = undefined as string | undefined, signal = undefined as AbortSignal | undefined, show = undefined as ((line: string) => void) | undefined } = {}): Promise<Code> =>
  prepareBranch(ROOT, branch, { build: mode === "prod" ? "server" : mode === "dev" ? "none" : "page", say, pull, expect, signal, show });

// What running on a branch means, said before anything of it is fetched, installed or run.
export const BRANCH_WARNING = "This branch's code is untested: it could break this outpost or change its data (its crew, memory, conversations and keys are the real ones), and it runs on this machine as you.";

// The OK to run a branch's code: --yes, or a y typed here. With no terminal to ask in, none.
async function branchOk(branch: string, yes: boolean): Promise<boolean> {
  if (yes) return true;
  if (!process.stdin.isTTY) {
    console.error(`${BRANCH_WARNING}\nRun it again with --yes to say you understand.`);
    return false;
  }
  const { createInterface } = await import("node:readline/promises");
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  try { return /^y(es)?$/i.test((await rl.question(`${BRANCH_WARNING}\nRun ${branch}'s code? [y/N] `)).trim()); }
  finally { rl.close(); }
}

async function start(o: Place, mode: RunMode, branch?: string, { pull = false, yes = false } = {}) {
  if (await listening(o.port)) throw new Error(`Something is already on port ${o.port}: is Outpost ${o.name} running? Stop it first${branch ? " to run it on another branch" : ""}.`);
  let code = ROOT;
  if (branch) {
    if (!(await branchOk(branch, yes))) throw new Error(`Not run on ${branch}.`);
    const c = await prepareFor(branch, mode, (s) => console.log(s), { pull });
    code = c.dir;
    console.log(`Outpost ${o.name} on ${c.branch} (${c.commit}: ${c.subject}), from ${c.dir}.\n   It's the outpost's real data: what this branch writes there stays when it goes back to main.\n   ${pull ? "That's its newest commit." : "That's the commit last pulled: --pull brings in newer ones."} The next start without --branch is on this checkout's code.`);
  } else {
    if (mode !== "dev") prepareBuilds(mode, true);
  }
  const child = spawnOutpost(o, mode, "inherit", {}, code);
  for (const sig of ["SIGINT", "SIGTERM"] as const) { takesSignal(sig); process.on(sig, () => child.kill(sig)); }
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
  const words = rest.filter((a, i) => !a.startsWith("--") && rest[i - 1] !== "--port" && rest[i - 1] !== "--about" && rest[i - 1] !== "--branch");
  if (cmd === "list") return list();
  if (cmd === "branches") {
    const all = branchWorktrees(ROOT);
    if (!all.length) return console.log("No branch has a worktree here yet. Run an outpost on one with: npm run outpost -- start <name> --branch <branch>");
    console.log("Branches' worktrees:\n");
    for (const w of all) console.log(`  ${w.branch}  ${w.commit}  ${w.dir}`);
    console.log(`\nTake one away with: npm run outpost -- drop <branch>`);
    return;
  }
  if (cmd === "drop") {
    const branch = words.join(" ");
    if (!branch) throw new Error("Say which branch: npm run outpost -- drop <branch>");
    return console.log(`Took away ${dropBranch(ROOT, branch)}.`);
  }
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
    const at = flag("--branch");
    if (at >= 0 && (!rest[at + 1] || rest[at + 1].startsWith("--"))) throw new Error("--branch takes a branch's name: --branch claude/voice-key-card");
    if (at < 0 && (rest.includes("--pull") || rest.includes("--yes"))) throw new Error("--pull and --yes go with --branch <branch>.");
    return start(o, rest.includes("--dev") ? "dev" : rest.includes("--prod") ? "prod" : "src", at >= 0 ? rest[at + 1] : undefined, { pull: rest.includes("--pull"), yes: rest.includes("--yes") });
  }
  throw new Error(`Unknown: ${cmd}. Try list, new <name>, start <name> [--dev|--prod] [--branch <branch> [--pull] [--yes]], link <name>, where <name>, branches or drop <branch>.`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).catch((e) => { console.error(e instanceof Error ? e.message : String(e)); process.exit(1); });
}
