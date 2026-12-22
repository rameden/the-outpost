// The Files flyout's reading: it lists a linked folder one level at a time, previews files, marks
// what git says changed, follows a worktree of the linked repository, and never leaves the
// folder, opens a secret, or shows git's own data.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { enterSandbox } from "../../../tests/helpers/sandbox.ts";

enterSandbox("explorer");
const repo = realpathSync.native(mkdtempSync(join(tmpdir(), "outpost-files-")));
const elsewhere = realpathSync.native(mkdtempSync(join(tmpdir(), "outpost-elsewhere-")));
const git = (cwd: string, ...args: string[]) => execFileSync("git", args, { cwd, encoding: "utf8" }).trim();
git(repo, "init", "-q", "-b", "main");
git(repo, "config", "user.email", "test@example.com");
git(repo, "config", "user.name", "Test");
mkdirSync(join(repo, "src", "deep"), { recursive: true });
writeFileSync(join(repo, "src", "app.ts"), "export const a = 1;\n");
writeFileSync(join(repo, "src", "deep", "util.ts"), "export const u = 1;\n");
writeFileSync(join(repo, "README.md"), "# Demo\n");
writeFileSync(join(repo, "b10.txt"), "ten\n");
writeFileSync(join(repo, "b2.txt"), "two\n");
writeFileSync(join(repo, "logo.png"), Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 1, 2, 3]));
writeFileSync(join(repo, "data.bin"), Buffer.from([1, 0, 2, 0, 3]));
writeFileSync(join(repo, ".gitignore"), ".env\nbig.txt\nout\nback\n");
git(repo, "add", "-A");
git(repo, "commit", "-qm", "first");
writeFileSync(join(repo, ".env"), "TOKEN=hunter2\n");
writeFileSync(join(repo, "big.txt"), "x".repeat(600 * 1024));
writeFileSync(join(elsewhere, "private.txt"), "not yours\n");
symlinkSync(elsewhere, join(repo, "out"));
symlinkSync(join(repo, "src"), join(repo, "back"));

const { addLink } = await import("./links.service.ts");
const { recordTurn } = await import("../../stores/threads.store.ts");
const { history } = await import("./conversations.service.ts");
const ex = await import("./explorer.service.ts");
const { rl } = await import("../../tools/tools.tool.ts");
after(() => rl.close());
const link = addLink(repo, "write");

test("a folder is listed one level at a time: folders first, names in natural order, git's data left out", async () => {
  const root = await ex.explorerRoot(link.name);
  assert.equal(root, repo);
  const top = ex.listFolder(root);
  const names = top.entries.map((e) => e.name);
  assert.deepEqual(names.filter((n) => !n.startsWith(".")), ["back", "src", "b2.txt", "b10.txt", "big.txt", "data.bin", "logo.png", "out", "README.md"]);
  assert.ok(!names.includes(".git"));
  assert.equal(top.entries.find((e) => e.name === "src")?.dir, true);
  assert.equal(top.entries.find((e) => e.name === "b2.txt")?.size, 4);
  assert.deepEqual(ex.listFolder(root, "src").entries.map((e) => [e.name, e.dir]), [["deep", true], ["app.ts", false]]);
  assert.deepEqual(ex.listFolder(root, "back/deep").entries.map((e) => e.name), ["util.ts"], "a symlink that stays inside is followed");
});

test("secrets are listed but not opened, and nothing leads out of the folder", async () => {
  const root = await ex.explorerRoot(link.name);
  const top = ex.listFolder(root).entries;
  assert.equal(top.find((e) => e.name === ".env")?.secret, true);
  assert.throws(() => ex.previewFile(root, ".env"), /secret/);
  const out = top.find((e) => e.name === "out");
  assert.deepEqual([out?.outside, out?.dir], [true, false], "a symlink that leaves is shown, not followed");
  assert.throws(() => ex.listFolder(root, "out"), /outside/);
  assert.throws(() => ex.previewFile(root, "out/private.txt"), /outside/);
  assert.throws(() => ex.listFolder(root, "../"), /leaves/);
  assert.throws(() => ex.previewFile(root, "/etc/hosts"), /leaves/);
  assert.throws(() => ex.listFolder(root, ".git"), /Git's own data/);
  assert.throws(() => ex.previewFile(root, ".git/config"), /Git's own data/);
  await assert.rejects(ex.explorerRoot("nope"), /No linked folder/);
  await assert.rejects(ex.explorerRoot(link.name, elsewhere), /isn't a worktree/);
});

test("a file previews as text, or says what it is when it can't", async () => {
  const root = await ex.explorerRoot(link.name);
  const text = ex.previewFile(root, "src/app.ts");
  assert.match((text as any).version, /^[0-9a-f]{16}$/);
  assert.deepEqual(text, { path: "src/app.ts", abs: join(repo, "src", "app.ts"), size: 20, text: "export const a = 1;\n", version: (text as any).version });
  assert.equal((ex.previewFile(root, "logo.png") as any).image, true);
  assert.equal((ex.previewFile(root, "data.bin") as any).binary, true);
  assert.equal((ex.previewFile(root, "big.txt") as any).tooLarge, true);
  assert.equal(ex.imageFile(root, "logo.png").media, "image/png");
  assert.throws(() => ex.imageFile(root, "README.md"), /isn't an image/);
  // A video is one whatever its size: it's played from the file, never read whole.
  writeFileSync(join(elsewhere, "clip.MP4"), Buffer.alloc(600 * 1024));
  assert.equal((ex.previewFile(elsewhere, "clip.MP4") as any).video, true);
  assert.deepEqual(ex.videoFile(elsewhere, "clip.MP4"), { media: "video/mp4", abs: join(elsewhere, "clip.MP4"), size: 600 * 1024 });
  assert.throws(() => ex.videoFile(root, "README.md"), /isn't a video/);
  assert.throws(() => ex.previewFile(root, "src"), /isn't a file/);
});

test("a text file is saved in place, unless it changed since it was read or isn't one to edit", async () => {
  const root = await ex.explorerRoot(link.name);
  const at = join(repo, "b2.txt");
  chmodSync(at, 0o755);
  const read = ex.previewFile(root, "b2.txt") as any;
  const done = ex.saveFile(root, "b2.txt", "two\nthree\n", read.version) as any;
  assert.equal(done.saved.text, "two\nthree\n");
  assert.notEqual(done.saved.version, read.version);
  assert.equal(readFileSync(at, "utf8"), "two\nthree\n");
  assert.equal(statSync(at).mode & 0o777, 0o755, "the file keeps its mode");
  assert.deepEqual(readdirSync(repo).filter((n) => n.includes(".tmp-")), [], "nothing is left beside it");

  // Written by someone else since: nothing is saved, and the answer is the file as it is now.
  writeFileSync(at, "theirs\n");
  const late = ex.saveFile(root, "b2.txt", "mine\n", done.saved.version) as any;
  assert.equal(late.conflict.text, "theirs\n");
  assert.equal(readFileSync(at, "utf8"), "theirs\n");
  assert.equal("conflict" in ex.saveFile(root, "b2.txt", "mine\n", ""), true, "a save that names no version writes nothing either");
  // Unless you say to write over it.
  assert.equal((ex.saveFile(root, "b2.txt", "mine\n", "", true) as any).saved.text, "mine\n");
  writeFileSync(at, "two\n");
  chmodSync(at, 0o644);

  // A symlink inside the folder stays one: the file it leads to is what's written.
  const viaLink = ex.previewFile(root, "back/app.ts") as any;
  ex.saveFile(root, "back/app.ts", "export const a = 2;\n", viaLink.version);
  assert.equal(lstatSync(join(repo, "back")).isSymbolicLink(), true);
  assert.equal(readFileSync(join(repo, "src", "app.ts"), "utf8"), "export const a = 2;\n");
  writeFileSync(join(repo, "src", "app.ts"), "export const a = 1;\n");

  assert.throws(() => ex.saveFile(root, ".env", "TOKEN=x\n", ""), /secret/);
  assert.throws(() => ex.saveFile(root, "out/private.txt", "x", ""), /outside/);
  assert.throws(() => ex.saveFile(root, "../x.txt", "x", ""), /leaves/);
  assert.throws(() => ex.saveFile(root, ".git/config", "x", ""), /Git's own data/);
  assert.throws(() => ex.saveFile(root, "nope.txt", "x", ""), /no longer there/);
  assert.throws(() => ex.saveFile(root, "logo.png", "x", ""), /Only text files/);
  assert.throws(() => ex.saveFile(root, "data.bin", "x", ""), /Only text files/);
  assert.throws(() => ex.saveFile(root, "big.txt", "x", ""), /too large/);
  assert.throws(() => ex.saveFile(root, "b10.txt", "x".repeat(600 * 1024), ""), /more text/);
  assert.throws(() => ex.saveFile(root, "b10.txt", "a\0b", ""), /Only text files/);
  assert.equal(readFileSync(join(repo, ".env"), "utf8"), "TOKEN=hunter2\n");
  assert.equal(readFileSync(join(repo, "b10.txt"), "utf8"), "ten\n");
});

test("what git reports as changed is marked, from the folder's own top", async () => {
  writeFileSync(join(repo, "src", "app.ts"), "export const a = 2;\n");
  writeFileSync(join(repo, "src", "new file.ts"), "export {};\n");
  mkdirSync(join(repo, "notes"));
  writeFileSync(join(repo, "notes", "todo.md"), "- one\n");
  git(repo, "rm", "-q", "b2.txt");
  assert.deepEqual(await ex.changedFiles(repo), { "b2.txt": "D", "src/app.ts": "M", "src/new file.ts": "U", "notes/": "U" });
  assert.deepEqual(await ex.changedFiles(join(repo, "src")), { "app.ts": "M", "new file.ts": "U" }, "paths start at the folder shown, not the repository");
  assert.deepEqual(await ex.changedFiles(elsewhere), {}, "not a repository: nothing marked");
});

test("a worktree of the linked repository can be browsed in its place", async () => {
  const tree = join(elsewhere, "tree");
  git(repo, "worktree", "add", "-q", "-b", "camp/try", tree);
  writeFileSync(join(tree, "only-here.txt"), "hi\n");
  const root = await ex.explorerRoot(link.name, tree);
  assert.equal(realpathSync.native(root), realpathSync.native(tree));
  assert.ok(ex.listFolder(root).entries.some((e) => e.name === "only-here.txt"));
  assert.equal((ex.previewFile(root, "only-here.txt") as any).text, "hi\n");
});

test("a conversation carries the folders attached to it and the worktree it last worked in", () => {
  const turn = (expedition: string, more: object) => recordTurn({ thread: "t1", expedition, agent: "quartermaster", direct: false, task: "Fix it", reply: "Done.", status: "done", ...more });
  turn("t1", { links: [link.name] });
  turn("t2", { workspaces: { [link.name]: { link: link.name, path: "/tmp/wt", branch: "camp/fix-it", created: true } } });
  turn("t3", {});
  const c = history().conversations.find((x) => x.id === "t1")!;
  assert.deepEqual(c.links, [link.name]);
  assert.deepEqual(c.workspaces, { [link.name]: { path: "/tmp/wt", branch: "camp/fix-it", created: true } });
});

test("finding a file by name: the name itself counts most, and secrets never come back", async () => {
  const found = await ex.findFiles(repo, "app");
  assert.equal(found[0], "src/app.ts");
  assert.ok(found.includes("src/new file.ts") === false);
  assert.deepEqual(await ex.findFiles(repo, "util"), ["src/deep/util.ts"]);
  assert.deepEqual(await ex.findFiles(repo, "deep util"), ["src/deep/util.ts"], "every word has to be in the path");
  assert.deepEqual(await ex.findFiles(repo, "env"), [], "a secret is never offered");
  assert.deepEqual(await ex.findFiles(repo, "  "), []);
  assert.ok((await ex.findFiles(repo, "todo")).includes("notes/todo.md"), "files git doesn't know yet are found too");
  assert.deepEqual(await ex.findFiles(elsewhere, "private"), ["private.txt"], "outside a repository the folder is walked");
});

test("one file's changes since the last commit, as a diff", async () => {
  const changed = await ex.fileDiff(repo, "src/app.ts");
  assert.equal(changed.untracked, false);
  assert.match(changed.diff, /^-export const a = 1;$/m);
  assert.match(changed.diff, /^\+export const a = 2;$/m);
  const fresh = await ex.fileDiff(repo, "notes/todo.md");
  assert.deepEqual(fresh, { diff: "@@ -0,0 +1,1 @@\n+- one", untracked: true }, "a file git doesn't know is all additions");
  assert.deepEqual(await ex.fileDiff(repo, "README.md"), { diff: "", untracked: false });
  await assert.rejects(ex.fileDiff(repo, ".env"), /secret/);
  await assert.rejects(ex.fileDiff(repo, "../outside.txt"), /leaves/);
});

test("the camp's own files: a crew member's outputs, the wiki, uploads and the weekly reviews can be opened; nothing else in camp/ can", () => {
  const camp = process.cwd();
  // The root is the readable folder itself, never all of camp/.
  assert.deepEqual(ex.campFile("agents/scribe/outputs/MP-745.md", camp), { root: join(camp, "camp", "agents", "scribe", "outputs"), path: "MP-745.md" });
  assert.deepEqual(ex.campFile("./wiki/facts/a.md", camp), { root: join(camp, "camp", "wiki"), path: "facts/a.md" });
  assert.equal(ex.campFile("uploads/b1/shot.png", camp).path, "b1/shot.png");
  assert.equal(ex.campFile("reviews/2026-W48.md", camp).path, "2026-W48.md");
  for (const no of ["settings.json", "jira.json", "mcp.json", "threads.jsonl", "agents/scribe/memory.md", "agents/scribe/sessions/a.json",
    "errors.jsonl", "signals.jsonl", "traces/2026-11/a.jsonl.gz", "blobs/ab/abcd.gz", "archive/feed/feed-1.jsonl.gz", "evals/case-1/case.json", "reviews/../signals.jsonl",
    "agents/scribe/outputs/../memory.md", "agents/scribe/outputs/../../../settings.json", "wiki/../settings.json", "../package.json", "/etc/hosts", "wiki", "agents/scribe/outputs/"]) {
    assert.throws(() => ex.campFile(no, camp), /Only the crew's outputs, the wiki, your uploads and the weekly reviews/, no);
  }
  // Read through the same checks as any file: it has to be there, and a secret's name is still refused.
  mkdirSync(join(camp, "camp", "agents", "scribe", "outputs"), { recursive: true });
  writeFileSync(join(camp, "camp", "agents", "scribe", "outputs", "note.md"), "# Hi\n");
  writeFileSync(join(camp, "camp", "agents", "scribe", "outputs", ".env"), "KEY=1\n");
  const at = (p: string) => { const f = ex.campFile(p, camp); return ex.previewFile(f.root, f.path); };
  assert.equal((at("agents/scribe/outputs/note.md") as any).text, "# Hi\n");
  assert.throws(() => at("agents/scribe/outputs/.env"), /secret/);
  assert.throws(() => at("agents/scribe/outputs/missing.md"), /no longer there/);
});

test("symlinks are judged by where they really lead: no secret, .git data or private camp file through an innocent name or a linked folder", async () => {
  const root = realpathSync.native(mkdtempSync(join(tmpdir(), "outpost-links-")));
  mkdirSync(join(root, ".git"));
  writeFileSync(join(root, ".git", "config"), "[remote]\n url = https://user:pw@example.com\n");
  writeFileSync(join(root, ".env"), "TOKEN=hunter2\n");
  mkdirSync(join(root, ".ssh"));
  writeFileSync(join(root, ".ssh", "notes.txt"), "private\n");
  writeFileSync(join(root, "ok.txt"), "fine\n");
  symlinkSync(join(root, ".env"), join(root, "readme.txt"));
  symlinkSync(join(root, ".git", "config"), join(root, "x"));
  symlinkSync(join(root, ".git"), join(root, "gitdir"));
  symlinkSync(join(root, ".ssh"), join(root, "docs"));
  symlinkSync(join(root, "ok.txt"), join(root, "alias.txt"));
  assert.throws(() => ex.previewFile(root, "readme.txt"), /secret/);
  assert.throws(() => ex.imageFile(root, "readme.txt"), /secret/);
  await assert.rejects(ex.fileDiff(root, "readme.txt"), /secret/);
  assert.throws(() => ex.previewFile(root, "x"), /Git's own data/);
  assert.throws(() => ex.previewFile(root, "gitdir/config"), /Git's own data/, "through a symlinked folder");
  assert.throws(() => ex.listFolder(root, "gitdir"), /Git's own data/);
  assert.throws(() => ex.previewFile(root, "docs/notes.txt"), /secret/, "a file inside a symlinked secret folder");
  assert.throws(() => ex.listFolder(root, "docs"), /secrets/);
  assert.equal((ex.previewFile(root, "alias.txt") as any).text, "fine\n", "a symlink to an ordinary file still opens");
  assert.equal(ex.listFolder(root).entries.find((e) => e.name === "readme.txt")?.secret, true, "listed as the secret it leads to");

  // A symlink in a crew member's outputs that leads to the camp's token or providers file.
  const camp = process.cwd();
  const campDir = join(camp, "camp");
  const outputs = join(campDir, "agents", "scribe", "outputs");
  mkdirSync(outputs, { recursive: true });
  writeFileSync(join(campDir, ".token"), "abc123\n");
  writeFileSync(join(campDir, "providers.json"), "{\"keys\":{}}\n");
  symlinkSync(join(campDir, ".token"), join(outputs, "token.txt"));
  symlinkSync(campDir, join(outputs, "all"));
  const at = (p: string) => { const f = ex.campFile(p, camp); return ex.previewFile(f.root, f.path); };
  assert.throws(() => at("agents/scribe/outputs/token.txt"), /outside the folder/);
  assert.throws(() => at("agents/scribe/outputs/all/providers.json"), /outside the folder/);

  // A linked folder that holds the outpost (or a symlink into it) doesn't open its private files.
  symlinkSync(campDir, join(root, "campdir"));
  assert.throws(() => ex.previewFile(root, "campdir/.token"), /outside the folder/);
  assert.throws(() => ex.previewFile(camp, "camp/providers.json"), /outpost's own private files/);
  assert.throws(() => ex.previewFile(camp, "camp/.token"), /outpost's own private files/);
  symlinkSync(join(campDir, ".token"), join(camp, "harmless.txt"));
  assert.throws(() => ex.previewFile(camp, "harmless.txt"), /outpost's own private files/, "an innocent name inside the linked outpost");
  writeFileSync(join(outputs, "note2.md"), "ok\n");
  assert.equal((ex.previewFile(camp, "camp/agents/scribe/outputs/note2.md") as any).text, "ok\n", "what @camp would open still opens");
});

test("letter case doesn't get round it: .GIT and CAMP are git's data and the camp's private files where the disk ignores case, and camp/ is never listed", () => {
  const root = realpathSync.native(mkdtempSync(join(tmpdir(), "outpost-case-")));
  mkdirSync(join(root, ".git"));
  writeFileSync(join(root, ".git", "config"), "[secret-git-config]\n");
  writeFileSync(join(root, "ok.txt"), "fine\n");
  const camp = process.cwd();
  const campDir = join(camp, "camp");
  const outputs = join(campDir, "agents", "scout", "outputs");
  mkdirSync(outputs, { recursive: true });
  writeFileSync(join(campDir, ".token"), "abc123\n");
  writeFileSync(join(campDir, "providers.json"), "{\"keys\":{}}\n");
  writeFileSync(join(outputs, "report.md"), "# Report\n");

  // On every disk: the private camp/ folder isn't listed, and what @camp opens still is.
  assert.throws(() => ex.listFolder(camp, "camp"), /outpost's own private folder/);
  assert.throws(() => ex.listFolder(camp, "camp/agents"), /outpost's own private folder/);
  assert.throws(() => ex.listFolder(camp, "camp/agents/scout"), /outpost's own private folder/);
  assert.deepEqual(ex.listFolder(camp, "camp/agents/scout/outputs").entries.map((e) => e.name), ["report.md"]);
  const f = ex.campFile("agents/scout/outputs/report.md", camp);
  assert.equal((ex.previewFile(f.root, f.path) as any).text, "# Report\n");
  assert.deepEqual(ex.listFolder(f.root).entries.map((e) => e.name), ["report.md"], "@camp's own folder lists");
  assert.ok(ex.listFolder(camp).entries.some((e) => e.name === "camp"), "the outpost's top is still listed");
  assert.equal((ex.previewFile(root, "ok.txt") as any).text, "fine\n");
  // A folder written .GIT is refused by its name on every disk.
  assert.throws(() => ex.listFolder(root, ".GIT"), /Git's own data/);

  // Only where the disk ignores case (macOS) do the other spellings reach the real thing.
  if (!existsSync(join(root, ".GIT", "config"))) return;
  symlinkSync(join(root, ".GIT", "config"), join(root, "upper_git_link"));
  symlinkSync(join(root, ".GIT"), join(root, "upper_git_dir"));
  symlinkSync(join(camp, "CAMP", ".token"), join(camp, "case_tok.txt"));
  assert.throws(() => ex.previewFile(root, ".GIT/config"), /Git's own data/);
  assert.throws(() => ex.previewFile(root, ".Git/config"), /Git's own data/);
  assert.throws(() => ex.previewFile(root, "upper_git_link"), /Git's own data/);
  assert.throws(() => ex.previewFile(root, "upper_git_dir/config"), /Git's own data/);
  assert.throws(() => ex.listFolder(root, ".GIT"), /Git's own data/);
  assert.throws(() => ex.listFolder(root, "upper_git_dir"), /Git's own data/);
  assert.throws(() => ex.previewFile(camp, "CAMP/.token"), /outpost's own private files/);
  assert.throws(() => ex.previewFile(camp, "CAMP/providers.json"), /outpost's own private files/);
  assert.throws(() => ex.previewFile(camp, "Camp/.token"), /outpost's own private files/);
  assert.throws(() => ex.previewFile(camp, "case_tok.txt"), /outpost's own private files/);
  assert.throws(() => ex.listFolder(camp, "CAMP"), /outpost's own private folder/);
  assert.throws(() => ex.listFolder(camp, "CAMP/Agents"), /outpost's own private folder/);
  assert.equal((ex.previewFile(camp, "CAMP/agents/scout/outputs/report.md") as any).text, "# Report\n", "what @camp would open still opens, however it's spelled");
});

// The status the page is told with: a refusal's own, else the routes' rule.
const told = async (p: () => unknown) => {
  try { await p(); } catch (e: any) { return { status: e.status ?? ex.explorerFails(e), said: String(e.message) }; }
  return { status: 200, said: "" };
};
// Git that always fails, for as long as this takes.
async function withoutGit<T>(go: () => Promise<T>): Promise<T> {
  const bin = join(elsewhere, "bin"), path = process.env.PATH;
  mkdirSync(bin, { recursive: true });
  writeFileSync(join(bin, "git"), "#!/bin/sh\necho 'fatal: no answer' >&2\nexit 128\n", { mode: 0o755 });
  process.env.PATH = `${bin}:${path}`;
  try { return await go(); } finally { process.env.PATH = path; }
}

test("what isn't there is told apart from what couldn't be found out, and from what isn't opened", async () => {
  assert.equal((await told(() => ex.explorerRoot("nope"))).status, 404);
  assert.equal((await told(() => ex.explorerRoot(link.name, join(elsewhere, "gone")))).status, 404, "git answered, and it isn't one");
  assert.equal((await told(() => ex.previewFile(repo, "nope.md"))).status, 404);
  assert.equal((await told(() => ex.previewFile(repo, "README.md/x"))).status, 404);
  assert.equal((await told(() => ex.previewFile(repo, "src"))).status, 404, "a folder: there's no file there");
  assert.equal((await told(() => ex.previewFile(repo, ".env"))).status, 400);
  assert.equal((await told(() => ex.previewFile(repo, "../x"))).status, 400);
});

test("a folder the disk won't let you into isn't taken for one without the file", { skip: process.getuid?.() === 0 }, async () => {
  const shut = join(repo, "shut");
  mkdirSync(shut);
  writeFileSync(join(shut, "a.txt"), "a\n");
  chmodSync(shut, 0);
  try { assert.equal((await told(() => ex.previewFile(repo, "shut/a.txt"))).status, 500); } finally { chmodSync(shut, 0o755); rmSync(shut, { recursive: true }); }
});

test("when git fails, a worktree isn't said not to be one", async () => {
  const tree = join(elsewhere, "tree"); // (made above)
  const failed = await withoutGit(() => told(() => ex.explorerRoot(link.name, tree)));
  assert.equal(failed.status, 500);
  assert.match(failed.said, /couldn't list the worktrees/);
  assert.equal(await ex.explorerRoot(link.name, tree).then((r) => realpathSync.native(r)), realpathSync.native(tree), "and it's found again once git answers");
});

test("when git fails, a changed file isn't said to have no changes", async () => {
  const failed = await withoutGit(() => told(() => ex.fileDiff(repo, "src/app.ts")));
  assert.equal(failed.status, 500);
  assert.match(failed.said, /couldn't say what changed/);
  assert.equal((await withoutGit(() => told(() => ex.changedFiles(repo)))).status, 500);
});

test("no repository means no changes; in one with no commit yet, everything is new", async () => {
  assert.deepEqual(await ex.fileDiff(elsewhere, "private.txt"), { diff: "", untracked: false });
  assert.deepEqual(await ex.changedFiles(elsewhere), {});
  const young = realpathSync.native(mkdtempSync(join(tmpdir(), "outpost-young-")));
  git(young, "init", "-q");
  writeFileSync(join(young, "a.txt"), "a\n");
  git(young, "add", "a.txt");
  assert.deepEqual(await ex.fileDiff(young, "a.txt"), { diff: "@@ -0,0 +1,1 @@\n+a", untracked: true });
});
