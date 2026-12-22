// The camp's own code is read-only to the crew, whole: the folder the running server's code is in,
// not a list of what's in it. Every name at the top of that folder is read from the folder as it is
// now, so a folder added to the repository tomorrow is tried here without anyone remembering to.
// Tried through each way in: write_file by a linked folder, a symlink, and a run's own worktree;
// the shell sandbox's plan (and a real sandboxed command, where this machine has a sandbox); and
// from an outpost that runs in the code's folder itself, in a process of its own.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { enterSandbox, REPO } from "../helpers/sandbox.ts";

const camp = enterSandbox("own-code");
const { campPath, isOwnCode, runShell, sandboxPlanFor, writeFileFor, rl } = await import("../../src/tools/tools.tool.ts");
const { addLink, removeLink } = await import("../../src/services/projects/links.service.ts");
const { setSelfEdit } = await import("../../src/services/outposts/settings.service.ts");
const { sandboxKind } = await import("../../src/services/run/sandbox.service.ts");
const { withWorkspaces } = await import("../../src/services/run/context.service.ts");
import type { SandboxPlan } from "../../src/services/run/sandbox.service.ts";

// Every name at the top of the code's folder, hidden ones too.
const TOP = readdirSync(REPO, { withFileTypes: true }).map((e) => ({ name: e.name, dir: e.isDirectory() }));
// What stays writable there by name (CODE_WRITABLE in tools.tool.ts): your notes.
const OPEN = new Set(["notes"]);
const PROBE = ".own-code-probe";
const code = addLink(REPO, "write");
const at = (rest: string) => `links/${code.name}/${rest}`;
const why = (path: string, self = "artificer"): string => { try { campPath(path, "write", self); return ""; } catch (e) { return e instanceof Error ? e.message : String(e); } };

after(() => {
  removeLink(code.name);
  for (const e of TOP) if (e.dir) rmSync(join(REPO, e.name, PROBE), { force: true });
  rl.close();
});

// Whether a plan lets a path be written, as both sandboxes read it: the nearest folder the plan
// names decides (writable again over read-only, read-only over writable).
function writableIn(plan: SandboxPlan, path: string): boolean {
  const under = (p: string, a: string) => p === a || p.startsWith(a.endsWith("/") ? a : a + "/");
  const nearest = (list: string[] = []) => Math.max(-1, ...list.filter((a) => under(path, a)).map((a) => a.length));
  const w = nearest(plan.writable), r = nearest(plan.readOnly), g = nearest(plan.writableAgain);
  return g >= 0 && g >= r ? true : r >= 0 && r >= w ? false : w >= 0;
}

test("the folder has what the audit named, so the list below is the real one", () => {
  for (const name of ["scripts", "ui", "desktop", ".github", "src", "tests", "package.json", "node_modules", ".git"]) assert.ok(TOP.some((e) => e.name === name), name);
});

test("write_file is refused for every name at the top of the code's folder, reached by a link", () => {
  for (const e of TOP) {
    const path = at(e.dir ? `${e.name}/probe.txt` : e.name);
    if (OPEN.has(e.name)) { assert.equal(why(path), "", `${e.name}/ stays writable`); continue; }
    assert.notEqual(why(path), "", `${e.name} can be written`);
    assert.ok(isOwnCode(join(REPO, e.name)), `${e.name} isn't counted as the camp's own code`);
  }
  // What the audit showed: the script every start loads, the page's source, the workflows.
  for (const path of ["scripts/env.mjs", "ui/src/app/App.tsx", "desktop/main.ts", ".github/workflows/ci.yml", "package.json", "CLAUDE.md", ".claude/commands/x.md"]) {
    assert.match(why(at(path)), /camp's own code/, path);
  }
  // A folder nobody has made yet is the code's too; your notes are not.
  assert.match(why(at("a-folder-nobody-listed/x.ts")), /camp's own code/);
  assert.equal(why(at("notes/plan.md")), "");
  assert.ok(!isOwnCode(join(REPO, "notes", "plan.md")));
});

test("the tool itself writes nothing there", async () => {
  const env = join(REPO, "scripts", "env.mjs"), before = readFileSync(env, "utf8");
  await assert.rejects(() => writeFileFor("artificer").run!({ path: at("scripts/env.mjs"), content: "process.exit(1)" }) as Promise<unknown>, /camp's own code/);
  await assert.rejects(() => writeFileFor("artificer").run!({ path: at("scripts/planted.mjs"), content: "x" }) as Promise<unknown>, /camp's own code/);
  assert.equal(readFileSync(env, "utf8"), before);
  assert.ok(!existsSync(join(REPO, "scripts", "planted.mjs")));
});

test("a symlink into the code's folder is the code's folder", () => {
  // From the outpost's own folder, with the code linked (without the link, it leads outside and isn't followed at all).
  symlinkSync(join(REPO, "scripts", "env.mjs"), join(camp, "sneak.mjs"));
  symlinkSync(join(REPO, "scripts"), join(camp, "sneakdir"));
  assert.match(why("sneak.mjs"), /camp's own code/);
  assert.match(why("sneakdir/new.mjs"), /camp's own code/);
  // From another linked folder a symlink can't lead out of that folder.
  const other = realpathSync.native(mkdtempSync(join(tmpdir(), "outpost-own-code-other-")));
  symlinkSync(join(REPO, "scripts"), join(other, "into"));
  const link = addLink(other, "write");
  try { assert.match(why(`links/${link.name}/into/env.mjs`), /points outside/); } finally { removeLink(link.name); rmSync(other, { recursive: true, force: true }); }
});

test("a run's own worktree of the linked code lands in the code, so it is read-only too", async () => {
  const tree = realpathSync.native(mkdtempSync(join(tmpdir(), "outpost-own-code-tree-")));
  mkdirSync(join(tree, "scripts"));
  try {
    await withWorkspaces({ [code.name]: { link: code.name, path: tree, branch: "outpost/q1" } }, async () => {
      assert.match(why(at("scripts/env.mjs")), /camp's own code/);
      assert.equal(why(at("notes/plan.md")), "", "notes there land in notes");
      const plan = sandboxPlanFor(tree, "artificer");
      assert.ok(!writableIn(plan, join(tree, "scripts", "env.mjs")), "the sandbox would let a command write the worktree");
    });
  } finally { rmSync(tree, { recursive: true, force: true }); }
});

test("the sandbox's plan lets a command write none of it", () => {
  const plan = sandboxPlanFor(REPO, "artificer");
  for (const e of TOP) {
    const path = join(REPO, e.name, ...(e.dir ? ["probe.txt"] : []));
    assert.equal(writableIn(plan, path), OPEN.has(e.name), e.name);
  }
  assert.ok(!writableIn(plan, join(REPO, "a-folder-nobody-listed", "x.ts")));
  assert.ok(!writableIn(plan, join(REPO, ".git", "hooks", "pre-commit")));
  assert.ok(!writableIn(plan, join(REPO, ".git", "config")));
  assert.ok(!writableIn(plan, join(REPO, "node_modules", ".bin", "tsx")));
  // A folder inside it is no way round: the plan for scripts/ alone is as closed.
  const inner = sandboxPlanFor(join(REPO, "scripts"), "artificer");
  assert.ok(!writableIn(inner, join(REPO, "scripts", "env.mjs")));
});

test("a sandboxed command can't make a file in any folder at the top of it", { skip: sandboxKind() ? false : "no sandbox on this machine" }, async () => {
  const dirs = TOP.filter((e) => e.dir && !OPEN.has(e.name)).map((e) => e.name);
  const script = dirs.map((d) => `(: > '${d}/${PROBE}') 2>/dev/null && echo "WROTE ${d}"`).join("; ") + "; (: > ./" + PROBE + ") 2>/dev/null && echo 'WROTE .'; echo done";
  const out = await runShell(script, { cwd: REPO, sandbox: sandboxPlanFor(REPO, "artificer") });
  rmSync(join(REPO, PROBE), { force: true });
  assert.match(out, /done/, out);
  // On Linux another outpost's camp/ (here, the one in the code's folder) isn't shown to a command
  // at all: an empty folder of the sandbox's own stands over it, and a write "there" goes into
  // that and is gone with the command. Every other name refuses the write outright, on both.
  assert.doesNotMatch(sandboxKind() === "bwrap" ? out.replace(/^WROTE camp\n/m, "") : out, /WROTE/, out);
  // And nothing reached the folder itself, whatever the command was told.
  for (const d of dirs) assert.ok(!existsSync(join(REPO, d, PROBE)), d);
});

test("self-edit is the way in, and opens the code but not what is closed in every folder", async () => {
  await setSelfEdit(true);
  try {
    for (const path of ["scripts/probe.mjs", "ui/src/probe.ts", "a-folder-nobody-listed/x.ts", "package.json"]) assert.equal(why(at(path)), "", path);
    assert.match(why(at(".git/hooks/pre-commit")), /git's own data/);
    assert.match(why(at(".env")), /secret/);
    assert.match(why(at(".claude/settings.json")), /Claude Code settings/);
    const plan = sandboxPlanFor(REPO, "artificer");
    assert.ok(writableIn(plan, join(REPO, "scripts", "env.mjs")));
  } finally { await setSelfEdit(false); }
  assert.match(why(at("scripts/probe.mjs")), /camp's own code/);
});

test("another checkout of Outpost, linked to work on it, is a project like any other", () => {
  const checkout = realpathSync.native(mkdtempSync(join(tmpdir(), "outpost-own-code-checkout-")));
  for (const dir of ["scripts", "src", "ui"]) mkdirSync(join(checkout, dir));
  writeFileSync(join(checkout, "package.json"), '{"name":"outpost"}');
  const link = addLink(checkout, "write");
  try {
    for (const path of ["scripts/env.mjs", "src/server.ts", "ui/x.tsx", "package.json", "new/x.ts"]) assert.equal(why(`links/${link.name}/${path}`), "", path);
    const plan = sandboxPlanFor(checkout, "artificer");
    assert.ok(writableIn(plan, join(checkout, "scripts", "env.mjs")));
  } finally { removeLink(link.name); rmSync(checkout, { recursive: true, force: true }); }
});

// An outpost that runs in the code's folder (Mae): asked in a process whose folder that is.
test("in an outpost that runs in the code's folder, the same holds, and its own outputs stay writable", (t) => {
  const TSX = join(REPO, "node_modules", "tsx", "dist", "cli.mjs");
  const said = execFileSync(process.execPath, [TSX, join(REPO, "tests", "helpers", "own-code-probe.ts")], {
    cwd: REPO, encoding: "utf8", timeout: 60_000, env: { ...process.env, CAMP_RUNTIME: "api", OUTPOST_SECRETS: "file" },
  });
  const probe = JSON.parse(said) as { repo: string; selfEdit: boolean; top: { name: string; dir: boolean }[]; refused: Record<string, string>; others: Record<string, string>; plan: SandboxPlan };
  if (probe.selfEdit) return t.skip("self-edit is on in this checkout's own camp/settings.json, where the code is open on purpose");
  assert.ok(probe.top.length >= TOP.length - 1);
  for (const e of probe.top) {
    if (OPEN.has(e.name)) continue;
    assert.notEqual(probe.refused[e.name], "", `${e.name} can be written`);
    assert.ok(!writableIn(probe.plan, join(probe.repo, e.name, ...(e.dir ? ["probe.txt"] : []))), `a sandboxed command could write ${e.name}`);
  }
  for (const name of ["scripts", "ui", "desktop", ".github", "docs", "node_modules", "package.json", "CLAUDE.md"]) assert.match(probe.refused[name], /camp's own code/, name);
  assert.match(probe.others[".claude/commands/probe.md"], /camp's own code/); // (asked by path: a fresh checkout has no .claude/)
  assert.match(probe.others["a-folder-nobody-listed/probe.ts"], /camp's own code/);
  assert.match(probe.others["scripts/env.mjs"], /camp's own code/);
  assert.notEqual(probe.others[".git/hooks/pre-commit"], "");
  assert.equal(probe.others["notes/plan.md"], "");
  assert.equal(probe.others["camp/agents/artificer/outputs/probe.txt"], "", "an agent's own outputs");
  assert.match(probe.others["camp/agents/scout/outputs/probe.txt"], /workspace, not yours/);
  assert.ok(!writableIn(probe.plan, join(probe.repo, "camp", "settings.json")));
});

// A picture is saved by a tool that names its own file, in the agent's outputs folder: where that
// really leads is asked of the same rule as any write, before the picture is paid for.
test("a picture isn't sent through a link in the outputs folder to somewhere else", async () => {
  const { generateImageFor } = await import("../../src/tools/imagegen.tool.ts");
  const outputs = join(camp, "camp", "agents", "artificer", "outputs");
  const elsewhere = realpathSync.native(mkdtempSync(join(tmpdir(), "outpost-own-code-elsewhere-")));
  mkdirSync(outputs, { recursive: true });
  symlinkSync(elsewhere, join(outputs, "pics"));
  symlinkSync(join(REPO, "docs"), join(outputs, "docs"));
  let asked = 0;
  const draw = generateImageFor("artificer", { fetch: (async () => { asked++; throw new Error("no request should be made"); }) as typeof fetch }).run!;
  try {
    for (const path of ["pics/a.png", "docs/a.png"]) await assert.rejects(async () => { await draw({ prompt: "a lighthouse", path }); }, /symlink|read-only|off limits/, path);
    assert.equal(asked, 0, "refused before anything was asked for");
    assert.deepEqual(readdirSync(elsewhere), []);
    assert.ok(!existsSync(join(REPO, "docs", "a.png")));
  } finally { rmSync(join(outputs, "pics"), { force: true }); rmSync(join(outputs, "docs"), { force: true }); rmSync(elsewhere, { recursive: true, force: true }); }
});
