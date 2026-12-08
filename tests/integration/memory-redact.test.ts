// No credential is kept in memory: a crew member's memory, the note about you, a project's notes and
// brief, the rules, the memory log and the proposals waiting for you all go into prompts (or onto
// cards), so every way of writing them redacts what has the shape of a key (utils/redact.ts).
// Ordinary paths, flags and code go in as they were said.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { enterSandbox } from "../helpers/sandbox.ts";

enterSandbox("memory-redact");
const { cleanEntry } = await import("../../src/services/memory/memfit.service.ts");
const { rememberTool, appendMemory, fullMemory, writeMemory, workspace, ensureWorkspace } = await import("../../src/services/memory/memory.service.ts");
const { addAbout, readAbout, writeAbout } = await import("../../src/stores/memlog.store.ts");
const { setMemoryCare } = await import("../../src/services/outposts/settings.service.ts");
const { loadAuto } = await import("../../src/stores/memauto.store.ts");
const { addProjectNote, projectNotes, setProjectNotes, setProjectBrief, projectBrief } = await import("../../src/services/projects/projects.service.ts");
const c = await import("../../src/services/projects/conversations.service.ts");
const R = await import("../../src/stores/rules.store.ts");
const k = await import("../../src/services/memory/keeping.service.ts");
const { lossless } = await import("../../src/services/memory/lossless.service.ts");
const { rl } = await import("../../src/tools/tools.tool.ts");
after(() => rl.close());

// Shaped like the real thing, put together here so no scanner stops on this file.
const SECRETS = [
  { name: "an sk- key", say: "The billing service signs its calls with", raw: "sk-" + "a1B2c3D4e5".repeat(4), shown: "[redacted:api-key]" },
  { name: "a ghp_ token", say: "Release tagging on GitHub goes through", raw: "ghp_" + "a1B2c3D4".repeat(5), shown: "[redacted:github-token]" },
  { name: "a Bearer header", say: "Webhook replays from staging need the header", raw: "Bearer " + "x9Y8z7W6v5U4t3S2r1Q0p", shown: "Bearer [redacted:bearer]" },
  { name: "a password in a postgres URL", say: "Nightly analytics read the warehouse at", raw: "postgres://user:hunter2pass@db.example.com:5432/app", shown: "postgres://user:[redacted:password]@db.example.com:5432/app" },
];
// What isn't a credential: a path, flags, code, a number, a URL with no password.
const ORDINARY = "Run `npm test -- --test-name-pattern=rules` in src/stores/rules.store.ts with -S; call `fn(a, b)` for #376 at https://example.com/docs";
const secretOf = (s: (typeof SECRETS)[number]) => s.raw.replace(/^Bearer /, "").replace(/^.*:(\w+)@.*$/, "$1"); // the part that must not be kept
const noSecrets = (text: string, where: string) => {
  for (const s of SECRETS) assert.ok(!text.includes(secretOf(s)), `${s.name} was kept in ${where}`);
};
const project = c.addProject({ name: "Redact" });

test("cleanEntry: each credential redacted; ordinary words left as they were", () => {
  for (const s of SECRETS) {
    const line = cleanEntry(`- 2026-12-01 Connect with ${s.raw} first`);
    assert.equal(line, `Connect with ${s.shown} first`, s.name);
  }
  assert.equal(cleanEntry(ORDINARY), ORDINARY);
});

test("a crew member's memory: remember (append and rewrite), a feedback note, and your own edit", async () => {
  const tool = rememberTool("scout");
  for (const s of SECRETS) await tool.run!({ entry: `Remember to use ${s.raw} for the api` });
  for (const s of SECRETS) appendMemory("scout", `Feedback: ${s.raw} works`);
  let mem = fullMemory("scout");
  noSecrets(mem, "remember/appendMemory");
  for (const s of SECRETS) assert.ok(mem.includes(`Remember to use ${s.shown} for the api`), s.name);

  // A rewrite replaces the whole file, so it doesn't go through cleanEntry.
  const rewritten = mem.split("\n").concat(SECRETS.map((s) => `- 2026-12-01 Rewritten: ${s.raw}`), `- 2026-12-01 ${ORDINARY}`).join("\n");
  assert.match(String(await tool.run!({ entry: rewritten, mode: "rewrite" })), /rewritten/);
  mem = fullMemory("scout");
  noSecrets(mem, "a rewrite");
  for (const s of SECRETS) assert.ok(mem.includes(`Rewritten: ${s.shown}`), s.name);
  assert.ok(mem.includes(ORDINARY), "ordinary words in a rewrite are kept as they were");

  writeMemory("scout", SECRETS.map((s) => `- 2026-12-01 By hand: ${s.raw}`).join("\n") + `\n- 2026-12-01 ${ORDINARY}`);
  mem = fullMemory("scout");
  noSecrets(mem, "writeMemory");
  assert.ok(mem.includes(ORDINARY));
});

test("the note about you: remember about the user, a kept line, and your own edit", async () => {
  // remember puts a note about the user to the user (memory.service.ts): the one waiting is redacted, and so
  // is the note once it's approved. One at a time, so each is a new note and not an update of the last.
  for (const s of SECRETS) {
    writeAbout("");
    await rememberTool("scribe", k.keeper).run!({ entry: `The user's key is ${s.raw}`, about: "user" });
    const waiting = k.proposals().find((p) => p.kind === "keep" && p.where === "about");
    assert.ok(waiting, s.name);
    noSecrets(JSON.stringify(waiting), "a note about the user waiting for you");
    k.settleProposal(waiting.id, "approve");
    assert.ok(readAbout().includes(`The user's key is ${s.shown}`), s.name);
  }
  writeAbout("");
  for (const s of SECRETS) addAbout(`Kept: ${s.raw}`, "feedback");
  addAbout(ORDINARY, "feedback");
  let about = readAbout();
  noSecrets(about, "addAbout");
  assert.ok(about.includes(ORDINARY));

  writeAbout(SECRETS.map((s) => `- 2026-12-01 ${s.raw}`).join("\n"));
  about = readAbout();
  noSecrets(about, "writeAbout");
});

test("a project's notes and brief: a kept note, a rewrite and your own edit", () => {
  for (const s of SECRETS) addProjectNote(project.id, `Staging uses ${s.raw}`);
  addProjectNote(project.id, ORDINARY);
  let notes = projectNotes(project.id);
  noSecrets(notes, "addProjectNote");
  for (const s of SECRETS) assert.ok(notes.includes(`Staging uses ${s.shown}`), s.name);
  assert.ok(notes.includes(ORDINARY));

  setProjectNotes(project.id, SECRETS.map((s) => `- 2026-12-01 ${s.raw}`).join("\n") + `\n- 2026-12-01 ${ORDINARY}`);
  notes = projectNotes(project.id);
  noSecrets(notes, "setProjectNotes");
  assert.ok(notes.includes(ORDINARY));
  setProjectBrief(project.id, SECRETS.map((s) => s.raw).join("\n"));
  noSecrets(projectBrief(project.id), "setProjectBrief");
});

test("the memory log keeps no credential either", () => {
  for (const s of SECRETS) { appendMemory("quartermaster", `Logged: ${s.raw}`); addProjectNote(project.id, `Logged: ${s.raw}`); addAbout(`Logged: ${s.raw}`); }
  const log = readFileSync("camp/memory-log.jsonl", "utf8");
  noSecrets(log, "camp/memory-log.jsonl");
  for (const s of SECRETS) assert.ok(log.includes(`Logged: ${s.shown}`.replace(/"/g, '\\"')), s.name);
});

test("a rule: its text is redacted as it's added", () => {
  for (const s of SECRETS) {
    const rule = R.addRule({ place: "camp", text: `Connect with ${s.raw} only` });
    assert.equal(rule.text, `Connect with ${s.shown} only`, s.name);
  }
  noSecrets(readFileSync(R.RULES_PATH, "utf8"), "the rules file");
  assert.equal(R.addRule({ place: "camp", text: ORDINARY.slice(0, 150) }).text, ORDINARY.slice(0, 150));
});

test("a proposal: its text and lesson are redacted when it's saved; the note it updates still matches", async () => {
  // Nothing kept by the tests above, so no suggestion here is dropped as already said.
  writeFileSync("camp/memory-proposals.json", "[]");
  writeFileSync(R.RULES_PATH, JSON.stringify({ version: 1, rules: [], archive: [], tombstones: [] }));
  writeAbout("");
  ensureWorkspace("artificer");
  // A note kept before redaction, with a key in it: a fold of it must still find it.
  const old = `Deploy with ${SECRETS[0].raw} on 3 hosts`;
  writeFileSync(workspace("artificer").memory, `# Artificer's memory\n\n- 2026-11-01 ${old}\n`);
  const near = async (_t: string, others: string[]) => others.map(() => 0.1);
  const notAsked = async () => { throw new Error("the model isn't asked here"); };
  await k.proposeKeeps(SECRETS.map((s) => ({ where: "agent:warden" as const, text: `${s.say} ${s.raw}` })), undefined, { near, ask: notAsked });
  await k.proposeKeeps([{ where: "agent:artificer", text: `${old}; then run ${SECRETS[1].raw}`, updates: old }], undefined, { near, ask: notAsked });
  const keeps = k.proposals().filter((p) => p.kind === "keep");
  for (const p of keeps) if (p.kind === "keep") noSecrets(`${p.text}\n${p.lesson ?? ""}`, "a proposal's words");
  for (const s of SECRETS) assert.ok(keeps.some((p) => p.kind === "keep" && p.text === `${s.say} ${s.shown}`), s.name);
  const fold = keeps.find((p) => p.kind === "keep" && p.updates)!;
  assert.ok(fold && fold.kind === "keep");
  assert.equal(fold.updates, old, "the note it updates is named as it's written, so it's still found");
  assert.equal(fold.text, `Deploy with ${SECRETS[0].shown} on 3 hosts; then run ${SECRETS[1].shown}`);
  assert.equal(fold.lossless?.ok, true, "a fold that only redacts loses nothing");
});

test("lossless: a redacted placeholder is neither a lost specific nor a new one", () => {
  for (const s of SECRETS) {
    const source = `- 2026-11-01 Connect to ${s.raw} with --verbose`;
    assert.deepEqual(lossless([source], `Connect to ${s.shown} with --verbose`), { ok: true, missing: [] }, s.name);
    assert.deepEqual(lossless([`Connect to ${s.shown} with --verbose`], `Connect to ${s.shown} with --verbose`), { ok: true, missing: [] }, s.name);
  }
  // What really went is still caught.
  assert.deepEqual(lossless([`Connect to ${SECRETS[0].raw} with --verbose on port 5432`], `Connect to ${SECRETS[0].shown}`), { ok: false, missing: ["--verbose", "5432"] });
});

// Notes kept before this, with a credential in them: proposals name them by their raw words, and a
// whole-file write since has redacted them. Each is still found when the proposal is approved.
const AT = "agent:quartermaster" as const;
const rawMemory = (lines: string[]) => { ensureWorkspace("quartermaster"); writeFileSync(workspace("quartermaster").memory, `# Quartermaster's memory\n\n${lines.map((l) => `- 2026-11-01 ${l}`).join("\n")}\n`); };
const redactFile = () => writeMemory("quartermaster", fullMemory("quartermaster")); // what any whole-file write does now
const fresh = () => {
  for (const f of ["camp/memory-proposals.json", "camp/memory-dismissed.json"]) writeFileSync(f, "[]");
  writeFileSync(R.RULES_PATH, JSON.stringify({ version: 1, rules: [], archive: [], tombstones: [] }));
  writeAbout("");
};
const near = async (_t: string, others: string[]) => others.map(() => 0.1);
const notAsked = async () => { throw new Error("the model isn't asked here"); };
const A = `Deploy with ${SECRETS[0].raw} on 3 hosts`, B = `Tag releases with ${SECRETS[1].raw} after the deploy`;

test("a fold approved after the note was redacted updates that note, and doesn't add another", async () => {
  fresh();
  rawMemory([A]);
  const [p] = await k.proposeKeeps([{ where: AT, text: `${A}; then tag the release`, updates: A }], undefined, { near, ask: notAsked });
  assert.ok(p && p.kind === "keep" && p.updates);
  redactFile();
  k.settleProposal(p.id, "approve");
  const notes = fullMemory("quartermaster").split("\n").filter((l) => l.startsWith("- "));
  assert.equal(notes.length, 1, "the note took the new words; it wasn't added beside it");
  assert.match(notes[0], /\[redacted:api-key\] on 3 hosts; then tag the release/);
  noSecrets(fullMemory("quartermaster"), "a fold");
});

test("a drop of two notes with keys in them takes out both, though taking out the first redacts the second", () => {
  fresh();
  rawMemory([A, B, "Keep the changelog short"]);
  const rule = R.addRule({ place: AT, text: "Deploy with the api key on 3 hosts and tag releases after" });
  const p = k.proposeDrop(rule, [{ where: AT, text: A }, { where: AT, text: B }]);
  k.settleProposal(p.id, "approve");
  assert.deepEqual(fullMemory("quartermaster").split("\n").filter((l) => l.startsWith("- ")).map((l) => l.slice(13)), ["Keep the changelog short"]);
});

test("a merge approved after its lines were redacted still finds them", async () => {
  fresh();
  rawMemory([A, B]);
  const p = await k.proposeMerge(AT, [A, B], async () => `- Deploy with ${SECRETS[0].raw} on 3 hosts, then tag with ${SECRETS[1].raw}`);
  assert.ok(p.kind === "merge");
  assert.equal(p.text, `Deploy with ${SECRETS[0].shown} on 3 hosts, then tag with ${SECRETS[1].shown}`);
  redactFile();
  k.settleProposal(p.id, "approve");
  const notes = fullMemory("quartermaster").split("\n").filter((l) => l.startsWith("- "));
  assert.equal(notes.length, 1);
  assert.match(notes[0], /then tag with \[redacted:github-token\]$/);
});

test("a rule approved in place of a note that was redacted since takes that note out", () => {
  fresh();
  rawMemory([A, "Keep the changelog short"]);
  const p = k.proposeRule({ change: "add", place: AT, text: "Deploy to all 3 hosts at once", why: "Said twice.", replaces: [{ where: AT, text: A }], by: "you", evidence: [] });
  redactFile();
  k.settleProposal(p.id, "approve");
  assert.ok(!fullMemory("quartermaster").includes("on 3 hosts"), "the note it replaces is gone");
  noSecrets(readFileSync(R.RULES_PATH, "utf8"), "the rule's evidence");
});

test("a suggestion dropped on its own as already said logs no key", async () => {
  fresh();
  setMemoryCare({ auto: "notes+rules" });
  writeFileSync("camp/memory-auto.json", JSON.stringify({ changes: [], breakers: [], raised: {}, decisions: [] }));
  writeAbout(`- 2026-11-30 Staging webhooks authenticate with ${SECRETS[2].raw}`);
  const close = async (_t: string, others: string[]) => others.map((o) => (o.startsWith("Staging webhooks") ? 0.8 : 0.1));
  const added = await k.proposeKeeps([{ where: AT, text: `Production billing calls must sign using ${SECRETS[0].raw}` }], undefined, { from: "crew", near: close, ask: notAsked });
  assert.deepEqual(added, [], "dropped on its own");
  const drop = loadAuto().changes.at(-1)!;
  assert.equal(drop.kind, "note-drop");
  noSecrets(JSON.stringify(loadAuto()), "camp/memory-auto.json");
  setMemoryCare({ auto: "off" });
});

test("a suggestion you turned down isn't put to you again, key and all; and what you typed turning it down is redacted", async () => {
  fresh();
  rawMemory(["Keep the changelog short"]);
  const ask = { where: AT, text: `Nightly backups go to ${SECRETS[3].raw}` };
  const [p] = await k.proposeKeeps([ask], undefined, { near, ask: notAsked });
  assert.ok(p);
  k.settleProposal(p.id, "dismiss");
  assert.deepEqual(await k.proposeKeeps([ask], undefined, { near, ask: notAsked }), []);
  noSecrets(readFileSync("camp/memory-dismissed.json", "utf8"), "camp/memory-dismissed.json");

  const r = k.proposeRule({ change: "add", place: AT, text: "Back up every night", why: "Asked for.", replaces: [], by: "you", evidence: [] });
  k.settleProposal(r.id, "dismiss", undefined, { reason: `Not with ${SECRETS[1].raw}` });
  noSecrets(readFileSync("camp/memory-dismissed.json", "utf8"), "a dismissal's reason");
});

test("the wiki keeps no credential either (wiki_write and saveWikiPage)", async () => {
  const { wikiWrite, saveWikiPage } = await import("../../src/services/memory/wiki.service.ts");
  const tool = wikiWrite(["facts", "notes"]);
  for (const [i, s] of SECRETS.entries()) {
    await tool.run!({
      section: "notes",
      page: `secret-note-${i}`,
      summary: `${s.say} ${s.raw}`,
      content: `${s.say} ${s.raw}\n\n${ORDINARY}`,
      sources: [`https://example.com/${s.raw}`],
    });
    const text = readFileSync(`camp/wiki/notes/secret-note-${i}.md`, "utf8");
    noSecrets(text, `wiki_write (${s.name})`);
    assert.ok(text.includes(s.shown), s.name);
    assert.ok(text.includes(ORDINARY), `ordinary text kept in wiki_write (${s.name})`);
  }
  const page = saveWikiPage({
    create: true,
    section: "facts",
    title: "Service keys",
    summary: `Summary with ${SECRETS[0].raw}`,
    text: SECRETS.map((s) => `${s.say} ${s.raw}`).join("\n") + `\n${ORDINARY}`,
  });
  const saved = readFileSync(page.path, "utf8");
  noSecrets(saved, "saveWikiPage");
  for (const s of SECRETS) assert.ok(saved.includes(s.shown), `saveWikiPage (${s.name})`);
  assert.ok(saved.includes(ORDINARY), "ordinary text kept in saveWikiPage");
});
