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
  writeAbout("");
  for (const s of SECRETS) await rememberTool("scribe").run!({ entry: `The user's key is ${s.raw}`, about: "user" });
  for (const s of SECRETS) addAbout(`Kept: ${s.raw}`, "feedback");
  addAbout(ORDINARY, "feedback");
  let about = readAbout();
  noSecrets(about, "addAbout");
  for (const s of SECRETS) assert.ok(about.includes(`The user's key is ${s.shown}`), s.name);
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
  noSecrets(readFileSync("camp/memory-log.jsonl", "utf8"), "camp/memory-log.jsonl");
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
