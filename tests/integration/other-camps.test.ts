// Another outpost's camp/ is off limits by every way the crew has into a linked folder, for reading
// and for writing (src/services/outposts/camps.service.ts is the one check they share). The folder
// linked here holds three: a checkout of the code with an outpost running in it, known only by what's
// in its camp/; an outpost in the outposts' own folder, whose camp/ says nothing yet; and links to it.
// Beside them, a project's own folder that happens to be called camp, which reads like any other.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { enterSandbox } from "../helpers/sandbox.ts";

const here = enterSandbox("other-camps");
const box = realpathSync.native(mkdtempSync(join(tmpdir(), "outpost-camps-")));
const root = join(box, "work");
process.env.OUTPOSTS_DIR = join(root, "outposts");

const put = (path: string, text: string) => { mkdirSync(dirname(path), { recursive: true }); writeFileSync(path, text); };
const WORD = "theirs-only";
// (feed.ts and SKILL.md: what the code tools and the prompts read, if anything let them.)
const inCamp = (camp: string) => {
  put(join(root, camp, "settings.json"), `{"note":"${WORD}"}\n`);
  put(join(root, camp, "runs/feed.ts"), `export function theirFeed() { return "${WORD}"; }\n`);
  put(join(root, camp, "skills/theirs/SKILL.md"), `---\nname: ${WORD}\ndescription: ${WORD}\n---\n`);
};
inCamp("checkout/camp"); put(join(root, "checkout/camp/providers.json"), `{"key":"${WORD}"}\n`);
inCamp("outposts/second/camp");
put(join(root, "site/camp/feed.ts"), `export function ourFeed() { return "ours"; }\n`);
symlinkSync(join(root, "checkout/camp"), join(root, "shortcut"));
symlinkSync(join(root, "checkout/camp/settings.json"), join(root, "note.json"));

const git = (...args: string[]) => execFileSync("git", ["-C", root, "-c", "user.name=t", "-c", "user.email=t@t", ...args], { encoding: "utf8" });
git("init", "-q", "-b", "main"); git("add", "-A", "-f"); git("commit", "-qm", "all of it");
for (const f of ["checkout/camp/runs/feed.ts", "outposts/second/camp/runs/feed.ts", "site/camp/feed.ts"]) writeFileSync(join(root, f), readFileSync(join(root, f), "utf8") + "// changed\n");

const { addLink } = await import("../../src/services/projects/links.service.ts");
const { listFolder, previewFile, saveFile, findFiles } = await import("../../src/services/projects/explorer.service.ts");
const { listFiles, searchText, useRipgrepForTests } = await import("../../src/services/projects/search.service.ts");
const { outsideFile } = await import("../../src/services/run/attachments.service.ts");
const { repoGuidance } = await import("../../src/services/projects/guidance.service.ts");
const { mapOf } = await import("../../src/services/code/repomap.service.ts");
const { sandboxKind, sandboxed } = await import("../../src/services/run/sandbox.service.ts");
const { gitFor } = await import("../../src/tools/git.tool.ts");
const { readFileFor, sandboxPlanFor, writeFileFor, rl } = await import("../../src/tools/tools.tool.ts");
const { changedUnder, editFileFor, findReferencesFor, grepFor, listDirFor, outlineFor, symbolsFor } = await import("../../src/tools/codetools.tool.ts");
after(() => { rl.close(); rmSync(box, { recursive: true, force: true }); });
const link = `links/${addLink(root, "write").name}`;

const THEIRS = ["checkout/camp", "outposts/second/camp", "shortcut"];
const FILES = [...THEIRS.flatMap((c) => [`${c}/settings.json`, `${c}/runs/feed.ts`, `${c}/new.json`]), "note.json", "checkout/camp/providers.json", "CHECKOUT/CAMP/settings.json"];
const said = async (run: () => unknown): Promise<string> => { try { const r = await run(); return typeof r === "string" ? r : JSON.stringify(r); } catch (e: any) { return `Error: ${e.message}`; } };
const OFF = /another outpost's own/i;

test("the file tools refuse each file, to read, write or edit", async () => {
  for (const f of FILES) {
    if (f.startsWith("CHECKOUT") && !existsSync(join(root, f))) continue; // a disk that minds case has no such file
    const path = `${link}/${f}`;
    assert.match(await said(() => readFileFor("artificer").run!({ path })), OFF, `read ${f}`);
    assert.match(await said(() => writeFileFor("artificer").run!({ path, content: "mine" })), OFF, `write ${f}`);
    assert.match(await said(() => editFileFor("artificer").run!({ path, old_string: WORD, new_string: "mine" })), OFF, `edit ${f}`);
    assert.match(await said(() => outlineFor("scout").run!({ path })), OFF, `outline ${f}`);
  }
  for (const c of ["checkout/camp", "outposts/second/camp"]) {
    assert.ok(!existsSync(join(root, c, "new.json")));
    assert.match(readFileSync(join(root, c, "settings.json"), "utf8"), new RegExp(WORD));
  }
  assert.match(await said(() => readFileFor("artificer").run!({ path: `${link}/site/camp/feed.ts` })), /ourFeed/);
  assert.doesNotMatch(await said(() => writeFileFor("artificer").run!({ path: `${link}/site/camp/new.ts`, content: "export {};\n" })), /^Error/);
});

test("so do the tools that look through a folder, given it or one above it", async () => {
  for (const c of THEIRS) {
    const path = `${link}/${c}`;
    for (const run of [
      () => listDirFor("scout").run!({ path }), () => grepFor("scout").run!({ path, pattern: WORD }),
      () => symbolsFor("scout").run!({ path, query: "theirFeed" }), () => findReferencesFor("scout").run!({ path, name: "theirFeed" }),
    ]) assert.match(await said(run), OFF, `${c}: ${run}`);
  }
  const from = { path: link };
  assert.doesNotMatch(await said(() => listDirFor("scout").run!({ ...from, depth: 5 })), /settings\.json|theirs/);
  for (const rg of [true, false]) {
    useRipgrepForTests(rg);
    try { assert.doesNotMatch(await said(() => grepFor("scout").run!({ ...from, pattern: WORD })), /settings\.json|feed\.ts/, `grep, ripgrep ${rg}`); } finally { useRipgrepForTests(true); }
  }
  const symbols = await said(() => symbolsFor("scout").run!({ ...from, query: "Feed" }));
  assert.match(symbols, /ourFeed/); assert.doesNotMatch(symbols, /theirFeed/);
  assert.doesNotMatch(await said(() => findReferencesFor("scout").run!({ ...from, name: "theirFeed" })), /camp\/runs/);
});

test("search and file lists leave them out, with ripgrep and without", async () => {
  for (const rg of [true, false]) {
    useRipgrepForTests(rg);
    try {
      const files = (await listFiles(root)).files;
      assert.ok(files.includes("site/camp/feed.ts"));
      assert.deepEqual(files.filter((f) => /checkout|second|shortcut\//.test(f)), []); // (the link's own name is no secret)
      const hits = (await searchText(root, { pattern: `${WORD}|ours`, accept: () => true, max: 100 } as any)).matches.map((m) => m.file);
      assert.deepEqual([...new Set(hits)], ["site/camp/feed.ts"]);
    } finally { useRipgrepForTests(true); }
  }
});

test("the Files page doesn't list, open, save or find them", async () => {
  for (const c of THEIRS) assert.match(await said(() => listFolder(root, c)), OFF);
  for (const f of FILES.filter((f) => !f.endsWith("new.json") && !f.startsWith("CHECKOUT"))) {
    assert.match(await said(() => previewFile(root, f)), OFF, f);
    assert.match(await said(() => (saveFile as any)(root, f, "mine")), OFF, f);
  }
  assert.deepEqual((await findFiles(root, "feed")).filter((f) => f !== "site/camp/feed.ts"), []);
});

test("git shows none of it, asked for by name or not", async () => {
  const run = (subcommand: string, args: string[]) => said(() => gitFor("scribe").run!({ subcommand, args, in: link }));
  for (const c of ["checkout/camp", "outposts/second/camp"]) {
    for (const [sub, args] of [["show", [`HEAD:${c}/settings.json`]], ["show", [`:0:${c}/settings.json`]], ["log", ["-p", "--", c]], ["diff", ["--", `${c}/runs/feed.ts`]], ["blame", [`${c}/settings.json`]]] as const) {
      const out = await run(sub, [...args]);
      assert.match(out, /off limits/, `git ${sub} ${args.join(" ")}`); assert.doesNotMatch(out, new RegExp(WORD));
    }
  }
  for (const [sub, args] of [["show", ["HEAD"]], ["log", ["-p"]], ["diff", []]] as const) {
    const out = await run(sub, [...args]);
    assert.match(out, /ourFeed/, sub); assert.doesNotMatch(out, new RegExp(WORD), sub);
  }
});

test("nor does what goes into a prompt: the repository's skills, its code map, the files changed", async () => {
  assert.doesNotMatch(JSON.stringify(repoGuidance(root)), new RegExp(WORD));
  const map = (await mapOf(root, "theirFeed ourFeed", 4000)).text;
  assert.match(map, /ourFeed/); assert.doesNotMatch(map, /theirFeed|camp\/runs/);
  assert.deepEqual((await changedUnder(root)).filter((f) => f.endsWith("feed.ts")), [join(root, "site/camp/feed.ts")]);
});

test("a file of theirs isn't attached, and one attached folder doesn't let the rest in", async () => {
  const loose = join(box, "loose"); // not a linked folder, which has its own refusal
  put(join(loose, "copy/camp/providers.json"), `{"key":"${WORD}"}\n`);
  assert.match(await said(() => outsideFile(join(loose, "copy/camp/providers.json"))), OFF);
  assert.match(await said(() => outsideFile(join(loose, "copy/camp"))), OFF);
});

test("a command in the sandbox can't read or write them", { skip: sandboxKind() ? false : "needs a sandbox" }, () => {
  const run = (command: string) => {
    const { file, args } = sandboxed(command, { writable: [root], unreadable: [] }, sandboxKind()!);
    try { return execFileSync(file, args, { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }); } catch (e: any) { return `${e.stdout}${e.stderr}`; }
  };
  for (const c of THEIRS) {
    assert.doesNotMatch(run(`cat ${c}/settings.json ${c}/runs/feed.ts`), new RegExp(WORD), c);
    run(`echo mine > ${c}/settings.json; echo mine > ${c}/new.json`);
  }
  for (const c of ["checkout/camp", "outposts/second/camp"]) {
    assert.match(readFileSync(join(root, c, "settings.json"), "utf8"), new RegExp(WORD));
    assert.ok(!existsSync(join(root, c, "new.json")));
  }
  assert.match(run("cat site/camp/feed.ts"), /ourFeed/);
});

test("nor from a project worked in while the folder that holds them is only linked, nor a copy of one, nor one deep down", { skip: sandboxKind() ? false : "needs a sandbox" }, () => {
  const mine = join(box, "mine");
  const camps = [join(root, "checkout/camp"), join(root, "camp.bak"), join(mine, "1/2/3/4/5/6/camp")];
  for (const c of camps) { put(join(c, "crew.json"), "[]"); put(join(c, "providers.json"), `{"key":"${WORD}"}\n`); }
  put(join(mine, "ours.txt"), "ours\n");
  put(join(root, "site/ours.txt"), "ours\n");
  addLink(mine, "write");
  const { file, args } = sandboxed([...camps.map((c) => `cat '${c}/providers.json'`), `cat '${mine}/ours.txt' '${root}/site/ours.txt'`].join("; "), sandboxPlanFor(mine, "artificer"), sandboxKind()!);
  const r = spawnSync(file, args, { cwd: mine, encoding: "utf8" });
  assert.equal(r.stdout, "ours\nours\n", r.stderr);
  rmSync(join(root, "camp.bak"), { recursive: true });
});

test("a copy of a camp is refused by the file tools too, under any name that starts with camp", async () => {
  for (const name of ["camp.bak", "camp-2026-12-01", "camp copy"]) {
    put(join(root, name, "crew.json"), "[]"); put(join(root, name, "providers.json"), WORD);
    assert.match(await said(() => readFileFor("artificer").run!({ path: `${link}/${name}/providers.json` })), OFF, name);
    assert.doesNotMatch(await said(() => grepFor("artificer").run!({ pattern: WORD, path: link })), new RegExp(name), name);
    rmSync(join(root, name), { recursive: true });
  }
});

test("this outpost's own camp, in a linked folder, goes by its own rules and not these", async () => {
  put(join(here, "camp/outputs/report.md"), "ours\n");
  put(join(here, "camp/providers.json"), `{"key":"${WORD}"}\n`);
  assert.match(await said(() => readFileFor("artificer").run!({ path: "camp/outputs/report.md" })), /ours/);
  const mine = await said(() => readFileFor("artificer").run!({ path: "camp/providers.json" }));
  assert.match(mine, /^Error/); assert.doesNotMatch(mine, OFF); assert.doesNotMatch(mine, new RegExp(WORD));
});
