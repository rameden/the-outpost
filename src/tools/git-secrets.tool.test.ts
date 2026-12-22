// Every way round the read-only git tool's list of what's off limits that anyone has thought of: a
// secret file committed or staged by mistake, this repository's camp/, and another outpost's camp
// inside it. Each form is run for real, and must be refused in words, with nothing of the file in them.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { enterSandbox } from "../../tests/helpers/sandbox.ts";

enterSandbox("git-secrets");

const box = realpathSync.native(mkdtempSync(join(tmpdir(), "outpost-gitforms-")));
const repo = join(box, "forms");
for (const d of ["src", ".ssh", "camp", "other/camp", "gone/camp/runs", "gone/camp/agents/scout", "sub/deep"]) mkdirSync(join(repo, d), { recursive: true });
const git = (...args: string[]) => execFileSync("git", ["-C", repo, "-c", "user.name=t", "-c", "user.email=t@t", ...args], { encoding: "utf8" }).trim();
const put = (path: string, text: string) => writeFileSync(join(repo, path), text);
git("init", "-q", "-b", "main");
const KEPT = ["one", "two", "staged"].map((n) => `kept-${n}`);
const secrets = [".env", ".ssh/config", "sub/deep/server.key", "camp/providers.json", "other/camp/providers.json", "gone/camp/providers.json", "gone/camp/runs/r1.json", "gone/camp/agents/scout/memory.md", "gone/camp/crew.json"];
for (const [i, word] of KEPT.entries()) {
  for (const s of secrets) put(s, `KEY=${word}\n`);
  put("src/a.ts", `export const a = ${i};\n`);
  put("sub/b.ts", `export const b = ${i};\n`);
  git("add", "-A", "-f");
  if (i < 2) git("commit", "-qm", `change ${i}: a:b`);
}
// One that is only in the history: committed, and no longer on disk.
rmSync(join(repo, "gone"), { recursive: true });
git("tag", "secret-file", git("rev-parse", "HEAD:.env"));
git("tag", "-a", "secret-note", "-m", "a tag on a file", git("rev-parse", "HEAD:.env"));
for (const odd of ["x{y", "x{y}", "x{"]) git("tag", odd, git("rev-parse", "HEAD:.env"));
git("tag", "z{y", git("rev-parse", "HEAD:.ssh"));
git("tag", "v{1", git("rev-parse", "HEAD"));
git("tag", "secret-folder", git("rev-parse", "HEAD:.ssh"));
git("tag", "secret-folder-old", git("rev-parse", "HEAD~1:.ssh"));

const { addLink } = await import("../services/projects/links.service.ts");
const { gitFor } = await import("./git.tool.ts");
const { rl } = await import("./tools.tool.ts");
after(() => { rl.close(); rmSync(box, { recursive: true, force: true }); });
addLink(repo, "write");
const tool = gitFor("scribe");
const run = async (subcommand: string, args: string[], where = "links/forms") => String(await tool.run!({ subcommand, args, in: where }));

const REFUSED: [string, string[], string?][] = [
  // The index, at each stage, and a revision however it's written: the path is after some colon.
  ["show", [":0:.env"]], ["show", [":1:.env"]], ["show", [":2:.env"]], ["show", [":3:.env"]], ["show", [":.env"]], ["show", [":0:./.env"]],
  ["show", ["HEAD:.env"]], ["show", ["HEAD:./.env"]], ["show", ["HEAD:.ENV"]], ["show", ["HEAD:src/../.env"]], ["show", ["HEAD^{tree}:.env"]],
  ["show", ["HEAD^{/a:b}:.env"]], ["show", [":/a:b"]], ["show", ["HEAD@{0}:.env"]], ["show", ["main:.ssh/config"]], ["show", ["HEAD:.ssh"]],
  ["show", ["HEAD:src/a.ts", "HEAD:.env"]], ["show", ["HEAD:sub/deep/server.key"]], ["show", ["HEAD:./deep/server.key"], "links/forms/sub"],
  ["diff", ["HEAD~1:.env", "HEAD:.env"]], ["diff", ["HEAD~1:.env..HEAD:.env"]], ["diff", [":0:.env", "HEAD:src/a.ts"]], ["diff", ["HEAD~1:.ssh", "HEAD:.ssh"]],
  // camp/, this repository's and another outpost's in it.
  ["show", [":0:camp/providers.json"]], ["show", ["HEAD:camp/providers.json"]], ["show", ["HEAD:./camp/providers.json"]], ["show", ["HEAD:CAMP/providers.json"]], ["show", ["HEAD:src/../camp/providers.json"]],
  ["show", [":0:other/camp/providers.json"]], ["show", ["HEAD:other/camp/providers.json"]], ["show", ["HEAD:Other/Camp/providers.json"]], ["show", ["HEAD:./camp/providers.json"], "links/forms/other"],
  ["log", ["-p", "--", "other/camp"]], ["blame", ["other/camp/providers.json"]], ["blame", ["camp/providers.json"]], ["diff", ["HEAD~1:other", "HEAD:other"]],
  ["show", ["HEAD:gone/camp/providers.json"]], ["show", ["HEAD:gone/camp/crew.json"]], ["show", ["HEAD:gone/Camp/runs/r1.json"]], ["log", ["-p", "--", "gone/camp"]], ["diff", ["HEAD~1:gone/camp", "HEAD:gone/camp"]], ["blame", ["HEAD", "--", "gone/camp/crew.json"]],
  // A file's content or a folder by its own id or a tag, where git never says which file it is.
  ["show", [git("rev-parse", "HEAD:.env")]], ["show", [git("rev-parse", "--short", "HEAD:.env")]], ["show", [git("rev-parse", ":0:.env")]], ["show", ["secret-file"]], ["show", ["secret-note"]], ["show", ["secret-note^{}"]], ["show", ["secret-note^{blob}"]],
  ...["x{y", "refs/tags/x{y", "tags/x{y", "x{y}", "x{", "x{y^{}", "x{y^{blob}", "HEAD..x{y", "x{y...HEAD", "^x{y", "z{y", "z{y:config"].map((rev): [string, string[]] => ["show", [rev]]),
  ["show", ["HEAD", "x{y"]], ["diff", ["x{y", "x{"]], ["log", ["-p", "x{y"]],
  // A name that ends -g<id> is that id to git, whatever is before it: a colon and a path as well.
  ["show", [`v1-g${git("rev-parse", "--short", "HEAD:.env")}`]], ["show", [`HEAD:src-g${git("rev-parse", "HEAD:.env")}`]],
  // What log runs without the excludes.
  ["log", ["-L1,1:.ENV"]], ["log", ["-L1,1:other/camp/providers.json"]], ["log", ["-L1,1:src/a.ts", "--", ".env"]], ["log", ["-L1,1:src/a.ts", "--find-copies-harder"]], ["show", ["-L1,1:src/a.ts"]],
  ["log", ["-p", "--follow", "--", ".env"]], ["log", ["-p", "--follow", "--", "."]], ["log", ["-p", "--follow", "--", "*"]], ["log", ["-p", "--follow", "--", "src/a.ts", "sub"]], ["log", ["-p", "--follow"]], ["log", ["-p", "--follow", "-M5%", "--", "src/a.ts"]],
  ["show", ["HEAD", "secret-file"]], ["show", ["secret-folder:config"]], ["show", [`${git("rev-parse", "HEAD:.ssh")}:config`]],
  ["diff", ["secret-folder-old", "secret-folder"]], ["diff", ["secret-folder-old..secret-folder"]], ["diff", [git("rev-parse", "HEAD~1:.env"), git("rev-parse", "HEAD:.env")]],
  ["show", ["--all"]], ["show", ["--tags"]], ["show", ["--tags=secret*"]], ["show", ["--glob=refs/tags/*"]], ["show", ["--branches"]], ["show", ["--remotes"]],
  // Paths: plain, by magic, and in a flag's value.
  ["diff", ["--cached", "--", ".env"]], ["log", ["-p", "--", ".env"]], ["blame", [".env"]], ["blame", ["HEAD", "--", ".env"]], ["log", ["-p", "--", ":(top).env"]], ["log", ["-p", "--", ":/.env"]],
  ["log", ["-p", "--", ":(icase).ENV"]], ["log", ["-p", "--", ":(glob)**/.env"]], ["diff", ["--cached", "--", ":(top)camp"]], ["log", ["-L1,1:.env"]], ["log", ["-L", "1,1:.env"]], ["log", ["-L:KEY:.env"]], ["log", ["-L/std::x/,+1:.env"]],
  ["diff", ["--no-index", "/dev/null", ".env"]], ["diff", ["--", "../forms/.env"]],
  // Other subcommands and the flags that move git elsewhere.
  ["cat-file", ["-p", "HEAD:.env"]], ["grep", ["KEY"]], ["archive", ["HEAD"]], ["stash", ["show", "-p"]], ["show", ["-C", "/tmp", "HEAD"]], ["show", ["--git-dir=/tmp/x"]], ["show", ["--output=x"]], ["diff", ["--ext-diff"]], ["show", ["--textconv", "HEAD"]],
];

for (const [sub, args, where] of REFUSED) test(`git ${sub} ${args.join(" ")}${where ? ` (in ${where})` : ""} is refused`, async () => {
  const said = await run(sub, args, where);
  assert.doesNotMatch(said, /kept-/, "nothing of the file is shown");
  assert.doesNotMatch(said, /^git failed|^usage:/m, "refused here, not by git happening to fail");
  assert.match(said, /off limits|private record|available here|outside the repository|isn't a commit|own records|Read-only|so it takes no path|doesn't go with|exactly one file|are log's here/i, said);
});

test("what isn't named still never shows: whole diffs, wildcards, from a folder below the top", async () => {
  const QUIET: [string, string[], string?][] = [
    ["show", ["HEAD"]], ["show", ["HEAD"], "links/forms/sub"], ["show", ["HEAD^{tree}"]], ["log", ["-p"]], ["log", ["-p", "--all"]], ["diff", ["--cached"]], ["diff", ["--cached"], "links/forms/sub"],
    ["diff", ["HEAD~1", "HEAD"]], ["diff", ["HEAD~1:", "HEAD:"]], ["diff", ["HEAD~1:sub", "HEAD:sub"]], ["log", ["-p", "--", ".en?"]], ["log", ["-p", "--", "*"]], ["log", ["-p", "--", ".e*"]], ["log", ["-p", "--", ".[e]nv"]], ["log", ["-p", "--", "oth*"]], ["log", ["-p", "--", "ca*"]], ["log", ["-p", "--", ":!src"]], ["diff", ["HEAD~1", "--relative"], "links/forms/other"],
  ];
  for (const [sub, args, where] of QUIET) assert.doesNotMatch(await run(sub, args, where), /kept-/, `${sub} ${args.join(" ")} ${where ?? ""}`);
});

test("ordinary use goes on: commits, files, ranges, tags, a path left out", async () => {
  assert.match(await run("show", ["HEAD"]), /\+export const a = 1/);
  assert.match(await run("show", ["HEAD:src/a.ts"]), /export const a = 1/);
  assert.match(await run("show", [":0:src/a.ts"]), /export const a = 2/);
  assert.match(await run("show", ["HEAD:./b.ts"], "links/forms/sub"), /export const b = 1/);
  assert.match(await run("show", ["HEAD^{/a:b}"]), /change 1/);
  assert.match(await run("diff", ["HEAD~1..HEAD"]), /\+export const a = 1/);
  assert.match(await run("diff", ["HEAD~1:src", "HEAD:src"]), /\+export const a = 1/);
  assert.match(await run("log", ["--oneline", "--", ":!src", "sub"]), /change 1/);
  assert.match(await run("show", ["nosuchthing"]), /nosuchthing/, "what names nothing is git's to say");
});

// ---------- What log runs without the list of what to leave out ----------
const other = join(box, "renamed");
mkdirSync(join(other, "src/credentials"), { recursive: true });
mkdirSync(join(other, "camp.bak"));
const og = (...args: string[]) => execFileSync("git", ["-C", other, "-c", "user.name=t", "-c", "user.email=t@t", ...args], { encoding: "utf8" }).trim();
const lines = (of: string) => Array.from({ length: 12 }, (_, i) => `${of}: line ${i} of a file long enough to be seen as the same one`).join("\n");
const LINES = lines("settings"), PLAIN = lines("plain"); // (apart, so git doesn't take one for the other)
const save = (path: string, text: string) => writeFileSync(join(other, path), text);
og("init", "-q", "-b", "main");
save(".env", `KEY=kept-one\n${LINES}\n`); save("plain.txt", `first\n${PLAIN}\n`); save("server.key", "kept-key\n"); save(".env.example", "KEY=\n");
save("camp.bak/providers.json", "kept-camp\n"); save("src/credentials/login.ts", "export const login = 1;\n"); save("README.md", "one\n");
og("add", "-A", "-f"); og("commit", "-qm", "start");
og("mv", ".env", "settings.txt"); og("mv", "plain.txt", "moved.txt"); save("settings.txt", `KEY=moved\n${LINES}\n`); og("commit", "-qam", "moved");
save("settings.txt", `KEY=none\n${LINES}\n`); save("moved.txt", `second\n${PLAIN}\n`); og("commit", "-qam", "edited");
addLink(other, "write");
const there = (sub: string, ...args: string[]) => run(sub, args, "links/renamed");

test("log --follow goes back through a file's names, and stops before one that was a secret's", async () => {
  const fine = await there("log", "-p", "--follow", "--", "moved.txt");
  assert.match(fine, /\+second/); assert.match(fine, /rename from plain\.txt/); assert.match(fine, /\+first/);
  assert.match(og("log", "-p", "--follow", "--", "settings.txt"), /kept-one/, "plain git shows it");
  for (const flags of [["-p"], ["-p", "-n", "3"], ["--stat"]]) {
    const no = await there("log", ...flags, "--follow", "--", "settings.txt");
    assert.doesNotMatch(no, /kept-/);
    assert.match(no, /settings\.txt was called \.env before, which is off limits/);
  }
});

test("log -L keeps to the file it names, whatever it was called before", async () => {
  const lines = await there("log", "-L1,1:moved.txt");
  assert.match(lines, /\+second/); assert.doesNotMatch(lines, /^git failed/);
  assert.match(og("log", "-L1,1:settings.txt"), /\.env/, "plain git goes on to the file it was");
  for (const args of [["-L1,1:settings.txt"], ["-L", "1,1:settings.txt", "-n", "5"], ["-L1,1:moved.txt", "-L1,1:settings.txt"]]) {
    const out = await there("log", ...args);
    assert.doesNotMatch(out, /\.env/, args.join(" "));
    assert.doesNotMatch(out, /^git failed/);
  }
});

// ---------- What was left out is said ----------
test("an answer names what was left out of it, and never what's in it", async () => {
  const first = og("rev-parse", "HEAD~2");
  for (const [sub, ...args] of [["show", first], ["show", "--stat", first], ["log", "-p"], ["log", "--oneline"], ["log", "-p", "-n", "1", first], ["diff", "4b825dc642cb6eb9a060e54bf8d69288fbee4904", first]]) {
    const out = await there(sub, ...args), what = `${sub} ${args.join(" ")}: ${out.slice(-600)}`;
    assert.match(out, /Left out of this, though git had them to show: \.env, server\.key: named like a secret.*; and files in camp\.bak: a folder called camp is where an outpost keeps/, what);
    assert.doesNotMatch(out, /kept-/, what);
  }
  const all = await there("show", first);
  assert.match(all, /\+export const login = 1/, "code in a folder called credentials is shown");
  assert.match(all, /b\/\.env\.example/, "and so is what an env file is copied from");
  assert.doesNotMatch(await there("show", "HEAD"), /Left out/, "nothing was, so nothing is said");
  assert.doesNotMatch(await there("show", `${first}:README.md`), /Left out/);
  assert.match(await run("diff", ["--cached"]), /\.ssh\/config.*camp/, "in the index");
  assert.match(await run("diff", ["HEAD~1", "HEAD", "--", "sub"]), /show: sub\/deep\/server\.key: named like/, "only what was asked about");
});

test("a commit of nothing but secrets isn't passed over in silence, and a search doesn't tell what's in them", async () => {
  save(".env", "KEY=kept-two\n"); og("add", "-A", "-f"); og("commit", "-qm", "only the env");
  assert.match(await there("show", "HEAD"), /show: \.env: named like/);
  const newest = await there("log", "-p", "-n", "1");
  assert.match(newest, /edited/); assert.match(newest, /show: \.env: named like/);
  save("server.key", "kept-other\n"); save("README.md", "two\n"); og("commit", "-qam", "both");
  save(".env", "KEY=kept-three\n"); og("commit", "-qam", "the env again");
  assert.match(await there("log", "-n", "1"), /both[^]*show: \.env, server\.key: named like/, "the commit shown is further back than the newest");
  const told = async (flag: string) => /\[Left out.*/.exec(await there("log", flag))?.[0];
  assert.equal(await told("-Skept-three"), await told("-Snothing-has-this"), "the same names, whatever was searched for");
  save("server.key", "kept-more\n"); save("fresh.pem", "kept-new\n");
  const now = await there("status", "--short");
  assert.doesNotMatch(now.split("[Left")[0], /fresh|server/); assert.match(now, /show: fresh\.pem, server\.key: named like/);
});

test("diff outside a repository isn't run: git would compare any two files", async () => {
  const bare = join(box, "norepo");
  mkdirSync(bare); writeFileSync(join(bare, "a"), "1\n"); writeFileSync(join(bare, "b"), "2\n");
  addLink(bare, "write");
  assert.match(await run("diff", ["a", "b"], "links/norepo"), /^Not run: links\/norepo isn't in a git repository/);
});
