// Read-only git for the whole crew: seeing what a change added, in a linked repository, without
// ever reaching secrets, running programs, or changing the repository. And file tools can't
// write git's own data (config, hooks), even in a folder linked with edit access.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { enterSandbox } from "../../tests/helpers/sandbox.ts";

enterSandbox("git");

// A small repository to link, with secrets committed by mistake (it happens).
const repo = join(realpathSync.native(mkdtempSync(join(tmpdir(), "outpost-gitrepo-"))), "site");
mkdirSync(join(repo, "src"), { recursive: true });
mkdirSync(join(repo, "keys"));
const git = (...args: string[]) => execFileSync("git", ["-C", repo, "-c", "user.name=t", "-c", "user.email=t@t", ...args], { encoding: "utf8" });
git("init", "-q", "-b", "main");
writeFileSync(join(repo, "src/canvas.tsx"), "export function Canvas() {}\n");
writeFileSync(join(repo, ".env"), "API_TOKEN=committed-secret-123\n");
writeFileSync(join(repo, "keys/id_rsa"), "PRIVATE KEY 456\n");
git("add", "-A"); git("commit", "-qm", "Initial");
// The "Close change": a new onCloseCanvas, plus the secrets changing alongside it.
writeFileSync(join(repo, "src/canvas.tsx"), "export function Canvas() {}\nexport const onCloseCanvas = () => {};\n");
writeFileSync(join(repo, ".env"), "API_TOKEN=rotated-secret-789\n");
writeFileSync(join(repo, "keys/id_rsa"), "PRIVATE KEY 999\n");
git("add", "-A"); git("commit", "-qm", "Close the canvas");
writeFileSync(join(repo, "src/canvas.tsx"), readFileSync(join(repo, "src/canvas.tsx"), "utf8") + "// uncommitted note\n");
writeFileSync(join(repo, ".env.local"), "LOCAL=untracked-secret\n");

const { addLink } = await import("../services/projects/links.service.ts");
const { gitFor } = await import("./git.tool.ts");
const { ROSTER } = await import("../config/roster.ts");
const { quartermasterSpec } = await import("../services/run/quartermaster.service.ts");
const { campPath, rl } = await import("./tools.tool.ts");
after(() => rl.close());
addLink(repo, "write");

const scribeGit = gitFor("scribe");
const run = async (input: object) => String(await scribeGit.run!(input));
const SECRETS = /committed-secret|rotated-secret|untracked-secret|PRIVATE KEY|\.env|id_rsa/;

test("everyone can read git history: the Scribe, the Scout, the Quartermaster", () => {
  const hasGit = (tools: { def: object }[]) => tools.some((t) => "name" in t.def && t.def.name === "git");
  for (const id of ["scout", "scribe", "artificer"]) assert.ok(hasGit(ROSTER[id].tools), `${id} has git`);
  assert.ok(hasGit(quartermasterSpec().tools), "the Quartermaster has git");
});

test("the Scribe can see what a change added, in a linked repository", async () => {
  const shown = await run({ subcommand: "show", args: ["HEAD"], in: "links/site" });
  assert.match(shown, /Close the canvas/);
  assert.match(shown, /^\+export const onCloseCanvas/m, "the new line shows as added");
  assert.match(await run({ subcommand: "log", args: ["--oneline"], in: "links/site" }), /Close the canvas[\s\S]*Initial/);
  assert.match(await run({ subcommand: "diff", in: "links/site" }), /\+\/\/ uncommitted note/);
  assert.match(await run({ subcommand: "blame", args: ["src/canvas.tsx"], in: "links/site" }), /onCloseCanvas/);
  assert.match(await run({ subcommand: "show", args: ["HEAD~1:src/canvas.tsx"], in: "links/site" }), /^export function Canvas\(\) \{\}\s*$/, "the file as it was before");
});

test("secrets stay out of every result, even ones committed by mistake", async () => {
  for (const input of [
    { subcommand: "show", args: ["HEAD"] },
    { subcommand: "show", args: ["--stat", "HEAD"] },
    { subcommand: "log", args: ["-p"] },
    { subcommand: "diff", args: ["HEAD~1"] },
    { subcommand: "status", args: ["--short", "--untracked-files=all"] },
  ]) {
    const out = await run({ ...input, in: "links/site" });
    assert.doesNotMatch(out, SECRETS, `${input.subcommand} ${input.args.join(" ")} leaked: ${out.slice(0, 300)}`);
  }
  for (const args of [["HEAD:.env"], ["HEAD~1:keys/id_rsa"], ["HEAD:KEYS/ID_RSA"]]) {
    assert.match(await run({ subcommand: "show", args, in: "links/site" }), /off limits/);
  }
  assert.match(await run({ subcommand: "blame", args: [".env"], in: "links/site" }), /off limits/);
});

test("nothing that changes the repository, runs a program, or reads outside it", async () => {
  for (const sub of ["push", "commit", "checkout", "config", "reset"]) {
    assert.match(await run({ subcommand: sub, in: "links/site" }), /Only status, diff, log, show, blame/);
  }
  const refused: string[][] = [
    ["--no-index", "/etc/hosts", "src/canvas.tsx"], ["--ext-diff"], ["--textconv"], ["--output=/tmp/x"],
    ["-O/etc/hosts"], ["--format=%G?"], ["--", "../outside"], ["/etc/hosts"], ["~/notes"],
  ];
  for (const args of refused) assert.doesNotMatch(await run({ subcommand: "diff", args, in: "links/site" }), /^diff --git/m, `diff ${args.join(" ")}`);
  assert.match(await run({ subcommand: "blame", args: ["--contents", "/etc/hosts", "src/canvas.tsx"], in: "links/site" }), /isn't available/);
  await assert.rejects(() => run({ subcommand: "log", args: [], in: "/etc" }), /outside the outpost's folder/); // the agent sees this error
  const before = git("rev-parse", "HEAD") + git("status", "--porcelain");
  await run({ subcommand: "status", in: "links/site" });
  assert.equal(git("rev-parse", "HEAD") + git("status", "--porcelain"), before, "reading changed nothing");
});

test("file tools never write git's own data, even in a folder linked with edit access", () => {
  const blocked = (path: string) => { try { campPath(path, "write", "artificer"); return false; } catch { return true; } };
  assert.ok(!blocked("links/site/src/new.ts"), "ordinary project files are still editable");
  for (const path of ["links/site/.git/config", "links/site/.git/hooks/pre-commit", "links/site/vendor/lib/.git/config", "sub/.git/hooks/post-checkout", ".git/config"]) {
    assert.ok(blocked(path), `${path} is blocked`);
  }
  assert.ok(!blocked("links/site/.gitignore") && !blocked("links/site/.github/workflows/ci.yml"), "files that only start with .git are fine");
});

// Audit S3: git takes any unique start of a long option's name, so a list of refused names let
// "blame --conte=<file>" (--contents) through, and it printed any file on the machine. Flags are
// now a list per subcommand, written out in full.
const { refusedArgs } = await import("./git.tool.ts");
const { allowedGitFlags } = await import("../services/run/gitflags.service.ts");
const outsideFile = join(realpathSync.native(mkdtempSync(join(tmpdir(), "outpost-gitout-"))), "secret.txt");
writeFileSync(outsideFile, "OUTSIDE-SECRET-42\n");

test("abbreviated flags are refused, and never reach git", async () => {
  const bypasses: [string, string[]][] = [
    ["blame", [`--conte=${outsideFile}`, "src/canvas.tsx"]], ["blame", ["--content", outsideFile, "src/canvas.tsx"]],
    ["blame", [`--ignore-revs-fi=${outsideFile}`, "src/canvas.tsx"]], ["blame", ["--contents", outsideFile, "src/canvas.tsx"]],
    ["blame", ["-S", outsideFile, "src/canvas.tsx"]], ["blame", ["--textconv", "src/canvas.tsx"]],
    ["diff", ["--no-ind", outsideFile, "src/canvas.tsx"]], ["diff", ["--no-index", outsideFile, "src/canvas.tsx"]],
    ["diff", ["--ext"]], ["diff", ["--outp=x"]], ["diff", [`-O${outsideFile}`]], ["log", ["--show-sig"]],
    ["status", ["--verb"]], ["status", ["-sv"]], ["status", ["-v"]], ["status", ["--ignore-sub=none"]], ["show", ["--submod=diff"]],
  ];
  for (const [sub, args] of bypasses) {
    assert.ok(refusedArgs(sub as any, args), `${sub} ${args.join(" ")} is refused`);
    const out = await run({ subcommand: sub, args, in: "links/site" });
    assert.doesNotMatch(out, /OUTSIDE-SECRET|^diff --git|^[0-9a-f^]{6,} /m, `${sub} ${args.join(" ")}: ${out.slice(0, 200)}`);
  }
  assert.match(refusedArgs("blame", ["--conte=/x", "a.ts"])!, /--conte isn't available here/, "names the flag and why");
  assert.match(refusedArgs("status", ["-sv"])!, /status -v isn't available.*Use diff/);
  assert.match(refusedArgs("log", ["--onel"])!, /--onel isn't one of the flags git log takes.*--oneline/, "says what to use");
});

test("a flag's value that names a path stays in the repository and away from secrets", () => {
  for (const [sub, args] of [
    ["log", ["-L", "1,5:../outside.ts"]], ["log", ["-L1,5:/etc/hosts"]], ["log", ["-L", "1,5:.env"]], ["log", ["-L", ":main:keys/id_rsa"]],
    ["diff", ["--relative=../x"]], ["diff", ["--relative=camp"]], ["diff", ["--relative=.ssh"]],
    ["log", ["--author", "/etc/passwd"]], ["log", ["-n", "x"]], ["log", ["--format=%G?"]], ["log", ["--pretty=format:%GS"]],
    ["log", ["--pretty=myalias"]], ["diff", ["--", "../outside"]], ["blame", ["--", ".env"]],
  ] as [string, string[]][]) {
    assert.ok(refusedArgs(sub as any, args), `${sub} ${args.join(" ")} is refused`);
  }
});

test("the flags the crew uses still work", async () => {
  const fine: [string, string[]][] = [
    ["diff", ["--stat"]], ["diff", ["--numstat", "HEAD~1"]], ["diff", ["--shortstat"]], ["diff", ["--name-only", "HEAD~1", "HEAD"]],
    ["diff", ["--name-status"]], ["diff", ["-U5"]], ["diff", ["-U", "--cached"]], ["diff", ["--staged", "-w", "-M"]], ["diff", ["-M50%", "-C"]],
    ["diff", ["--relative=src"]], ["diff", ["-p", "main...HEAD", "--", "src/canvas.tsx"]], ["diff", ["--word-diff"]],
    ["log", ["--oneline", "-n", "10"]], ["log", ["-n5"]], ["log", ["--max-count=3"]], ["log", ["--max-count", "3"]], ["log", ["-1"]],
    ["log", ["-p", "--", "src/canvas.tsx"]], ["log", ["--patch"]], ["log", ["--graph", "--all", "--oneline"]],
    ["log", ["--since=2.weeks", "--until", "now"]], ["log", ["--after", "2020-01-01", "--before=2100-01-01"]],
    ["log", ["--author", "t", "--grep=canvas", "-i"]], ["log", ["-S", "onCloseCanvas"]], ["log", ["-GonClose"]],
    ["log", ["--format=%h %s"]], ["log", ["--pretty=oneline"]], ["log", ["--pretty"]],
    ["log", ["--reverse", "--merges"]], ["log", ["--no-merges", "--first-parent", "--stat"]], ["log", ["--date=iso", "--decorate"]],
    ["show", ["--stat", "HEAD"]], ["show", ["--name-only", "HEAD"]], ["show", ["-s", "--format=%an", "HEAD"]],
    ["status", ["--porcelain"]], ["status", ["--porcelain=v2"]], ["status", ["--short", "--branch"]], ["status", ["-s"]], ["status", ["-b"]],
    ["status", ["-sb"]], ["status", ["--untracked-files=all"]], ["status", ["-uno"]],
    ["blame", ["-L", "1,2", "src/canvas.tsx"]], ["blame", ["-L1,2", "-w", "-C", "-M", "-e", "src/canvas.tsx"]],
    ["blame", ["--date=short", "src/canvas.tsx"]], ["blame", ["--porcelain", "HEAD", "--", "src/canvas.tsx"]], ["blame", ["-we", "src/canvas.tsx"]],
  ];
  // These pass the check, but git refuses them here, as it did before: --follow wants exactly one path and
  // log -L none, and the secret excludes are paths.
  assert.equal(refusedArgs("log", ["--follow", "--", "src/canvas.tsx"]), null);
  assert.equal(refusedArgs("log", ["-L", "1,2:src/canvas.tsx"]), null);
  for (const [sub, args] of fine) {
    assert.equal(refusedArgs(sub as any, args), null, `${sub} ${args.join(" ")} is allowed`);
    const out = await run({ subcommand: sub, args, in: "links/site" });
    assert.doesNotMatch(out, /^git failed/, `${sub} ${args.join(" ")}: ${out.slice(0, 200)}`);
  }
});

test("no allowed flag is the start of one that's refused", () => {
  // git would read such a flag as the refused one. --ignore-rev (blame) and --text (diff) are options of
  // their own, and an exact name wins.
  const exact = ["--ignore-rev", "--text"];
  const refused = ["--output", "--no-index", "--ext-diff", "--textconv", "--contents", "--ignore-revs-file", "--orderfile", "--show-signature",
    "--ignore-submodules", "--submodule", "--verbose", "--open-files-in-pager", "--exec", "--upload-pack", "--git-dir", "--work-tree"];
  for (const sub of ["status", "diff", "log", "show", "blame"] as const) {
    for (const flag of allowedGitFlags(sub)) {
      assert.ok(!refused.includes(flag), `${sub} ${flag} is on the list`);
      if (exact.includes(flag)) continue;
      assert.ok(!refused.some((r) => r.startsWith(flag) && flag.startsWith("--")), `${sub} ${flag} abbreviates a refused flag`);
    }
  }
});

test("a repository whose config can't be listed gets no status, diff or blame, and its filter never runs", async () => {
  // What a sandboxed command can make in a temp folder and move into the project: a repository
  // whose own config names a clean filter, padded past what the lookup of its settings takes.
  const planted = join(repo, "..", "planted");
  const mark = join(repo, "..", "filter-ran");
  mkdirSync(planted);
  const g = (...args: string[]) => execFileSync("git", ["-C", planted, "-c", "user.name=t", "-c", "user.email=t@t", ...args], { encoding: "utf8" });
  g("init", "-q", "-b", "main");
  writeFileSync(join(planted, "a.txt"), "one\n");
  g("add", "-A"); g("commit", "-qm", "first");
  writeFileSync(join(planted, ".gitattributes"), "*.txt filter=trip\n");
  writeFileSync(join(planted, "a.txt"), "two\n");
  g("config", "filter.trip.clean", `touch '${mark}'; cat`);
  g("diff");
  assert.ok(existsSync(mark), "plain git runs the filter");
  rmSync(mark);
  addLink(planted, "write");

  // While its settings can be read, the filter is switched off and git runs.
  assert.match(await run({ subcommand: "diff", in: "links/planted" }), /^\+two$/m);
  assert.ok(!existsSync(mark));

  appendFileSync(join(planted, ".git/config"), `[pad]\n\tv = ${"a".repeat(17_000_000)}\n`);
  for (const subcommand of ["status", "diff"]) {
    const out = await run({ subcommand, in: "links/planted" });
    assert.match(out, /^Not run: .*git settings couldn't be read \(the list is over 16 MB\)/, subcommand);
    assert.ok(!existsSync(mark), `${subcommand} didn't run the filter`);
  }
  assert.match(await run({ subcommand: "blame", args: ["a.txt"], in: "links/planted" }), /^Not run: /);
  assert.ok(!existsSync(mark));
  // History reads no working file, so it needs no lookup and still shows.
  assert.match(await run({ subcommand: "log", args: ["--oneline"], in: "links/planted" }), /first/);
  assert.ok(!existsSync(mark));
});
