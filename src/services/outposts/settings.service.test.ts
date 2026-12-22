// Settings that can't be read never loosen what the crew may do. And feedback sharing's default: a new outpost keeps each project to its own feedback, while an
// outpost whose settings file was saved before keeps what that file means (left out = shared).
import { test } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, closeSync, existsSync, openSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { REPO, enterSandbox } from "../../../tests/helpers/sandbox.ts";

enterSandbox("settings");
const { SETTINGS_PATH, approvalLevel, autoExcluded, budgetUsd, memoryCare, modelPrices, setBudgetUsd, setModelPrice, setFixAttempts, setMemoryCare, settingsTrouble } = await import("./settings.service.ts");
const { shellRule } = await import("../run/shell.service.ts");

const onDisk = () => JSON.parse(readFileSync(SETTINGS_PATH, "utf8"));
// A settings file as an older outpost left it: written whole, as a save would.
const put = (text: string) => { writeFileSync(`${SETTINGS_PATH}.tmp`, text); renameSync(`${SETTINGS_PATH}.tmp`, SETTINGS_PATH); };

test("a new outpost keeps feedback to each project, and its first unrelated save writes that down", () => {
  assert.equal(existsSync(SETTINGS_PATH), false, "a new outpost has no settings file yet");
  assert.equal(memoryCare().generalFeedback, false);
  assert.equal(existsSync(SETTINGS_PATH), false, "reading the default writes nothing");
  setBudgetUsd(5);
  assert.deepEqual(onDisk().memoryCare, { generalFeedback: false });
  assert.equal(memoryCare().generalFeedback, false, "still off once there's a file");
});

test("a new outpost can turn sharing on, and it stays on", () => {
  rmSync(SETTINGS_PATH, { force: true });
  setMemoryCare({ generalFeedback: true });
  assert.equal(memoryCare().generalFeedback, true);
  setBudgetUsd(7);
  assert.equal(memoryCare().generalFeedback, true);
  assert.equal(onDisk().memoryCare, undefined, "on is saved the way older outposts saved it: by leaving it out");
});

test("an older outpost's file that leaves the switch out still shares, and is never rewritten for it", () => {
  const before = JSON.stringify({ agents: { scout: { model: "claude-haiku-5-5" } }, budgetUsd: 3, memoryCare: { tidy: false } }, null, 2);
  put(before);
  assert.equal(memoryCare().generalFeedback, true);
  assert.deepEqual(memoryCare(), { tidy: false, suggest: false, auto: "notes+rules", generalFeedback: true });
  assert.equal(readFileSync(SETTINGS_PATH, "utf8"), before, "reading it changes nothing on disk");
  setBudgetUsd(4); // an unrelated save keeps everything else as it was
  assert.deepEqual(onDisk(), { agents: { scout: { model: "claude-haiku-5-5" } }, budgetUsd: 4, memoryCare: { tidy: false } });
  assert.equal(memoryCare().generalFeedback, true);
});

test("an older outpost's file with no memory settings at all still shares", () => {
  const before = JSON.stringify({ agents: {} });
  put(before);
  assert.equal(memoryCare().generalFeedback, true);
  assert.equal(readFileSync(SETTINGS_PATH, "utf8"), before);
});

test("an outpost that switched sharing off keeps it off", () => {
  const before = JSON.stringify({ agents: {}, memoryCare: { generalFeedback: false, suggest: true } });
  put(before);
  assert.equal(memoryCare().generalFeedback, false);
  assert.equal(memoryCare().suggest, true);
  assert.equal(readFileSync(SETTINGS_PATH, "utf8"), before);
});

// Settings that are strict on purpose, and what of them has to hold whatever becomes of the file.
const RULES = {
  agents: { scout: { model: "claude-haiku-5-5" } }, budgetUsd: 5, autoExclude: ["openrouter:"],
  shell: { autoApprove: false, sandbox: false, deny: ["git push*", "cat *private*"], ask: ["npm install*"] }, providersApproved: ["x"],
};
const inForce = () => ({ level: approvalLevel(), budget: budgetUsd(), push: shellRule("git push origin main")?.verdict ?? null, excluded: autoExcluded() });
const HELD = { level: "ask", budget: 5, push: "deny", excluded: ["openrouter:"] };
const copies = () => readdirSync("camp").filter((n) => n.startsWith("settings.json.damaged-"));
const fresh = () => { for (const c of copies()) rmSync(`camp/${c}`); put(JSON.stringify(RULES)); assert.deepEqual(inForce(), HELD); assert.equal(settingsTrouble(), null); };

test("a typo in the settings file loosens nothing: the ones from before hold, the page is told, and a save keeps them", () => {
  fresh();
  put(JSON.stringify(RULES).replace(/}$/, ",,}"));
  assert.deepEqual(inForce(), HELD);
  assert.match(settingsTrouble()!, /has a mistake in it.*still in force/s);
  assert.equal(copies().length, 1);
  setFixAttempts(2);
  assert.deepEqual(onDisk(), { ...RULES, fixAttempts: 2 });
  assert.equal(settingsTrouble(), null, "the file is whole again");
});

test("a settings file that isn't an object of settings is a damaged one too", () => {
  for (const text of ["null", "[]", '"ask"', ""]) {
    fresh();
    put(text);
    assert.deepEqual(inForce(), HELD, text);
    assert.equal(copies().length, 1, text);
  }
});

test("a settings file that can't be opened: the ones from before hold, nothing is saved over it, and it's read again once it can be", () => {
  fresh();
  put(JSON.stringify({ ...RULES, budgetUsd: 9 }));
  chmodSync(SETTINGS_PATH, 0o000);
  assert.deepEqual(inForce(), HELD);
  assert.match(settingsTrouble()!, /couldn't be opened/);
  assert.throws(() => setFixAttempts(2), /wasn't saved over/);
  chmodSync(SETTINGS_PATH, 0o600); // changes neither its time nor its size
  assert.equal(budgetUsd(), 9);
  assert.equal(settingsTrouble(), null);
  setFixAttempts(2);
  assert.deepEqual(onDisk(), { ...RULES, budgetUsd: 9, fixAttempts: 2 });
});

test("out of file handles: the settings hold, and come back by themselves", () => {
  fresh();
  put(JSON.stringify({ ...RULES, budgetUsd: 6 }));
  const taken: number[] = [];
  try { for (;;) taken.push(openSync("/dev/null", "r")); } catch { /* none left */ }
  let during: ReturnType<typeof inForce>;
  try { during = inForce(); } finally { for (const fd of taken) closeSync(fd); }
  assert.deepEqual(during, HELD);
  assert.equal(budgetUsd(), 6);
});

test("started on settings that can't be read: every command asks, and a save is refused rather than writing the stand-in", () => {
  // (A process of its own, since this one has read them before.)
  for (const [how, spoil] of [["damaged", () => put(JSON.stringify(RULES).replace(/}$/, ",,}"))], ["closed", () => chmodSync(SETTINGS_PATH, 0o000)]] as const) {
    fresh();
    spoil();
    const script = `
      const s = await import(${JSON.stringify(join(REPO, "src/services/outposts/settings.service.ts"))});
      let save = "saved"; try { s.setFixAttempts(2); } catch (err) { save = err.message; }
      console.log("SAID " + JSON.stringify({ level: s.approvalLevel(), save, trouble: s.settingsTrouble() }));`;
    writeFileSync("ask.mts", script);
    const ran = spawnSync(process.execPath, ["--import", "tsx", "ask.mts"], { encoding: "utf8" });
    const said = JSON.parse(/^SAID (.*)$/m.exec(ran.stdout)?.[1] ?? assert.fail(ran.stderr));
    assert.equal(said.level, "ask", how);
    assert.match(said.save, /wasn't saved/, how);
    assert.match(said.trouble, /every command asks you first/, how);
    chmodSync(SETTINGS_PATH, 0o600);
    assert.match(readFileSync(SETTINGS_PATH, "utf8"), /git push\*/, `${how}: your rules are still in the file`);
  }
});

test("a model's price is kept, taken back, and one that can't be read is left out rather than free", () => {
  rmSync(SETTINGS_PATH, { force: true });
  setModelPrice("groq:kimi", { input: 1.5, output: 3 });
  setModelPrice("gemini:", { input: 0, output: 0 });
  assert.deepEqual(modelPrices(), { "groq:kimi": { input: 1.5, output: 3 }, "gemini:": { input: 0, output: 0 } });
  for (const bad of [{ input: -1, output: 1 }, { input: 1, output: NaN }, { input: 1, output: Infinity }, { input: "0", output: 0 }, { input: 1, output: 1e9 }]) assert.throws(() => setModelPrice("groq:kimi", bad), /two numbers/);
  assert.throws(() => setModelPrice("claude-opus-5-5", { input: 0, output: 0 }), /Claude's are listed/);
  setModelPrice("groq:kimi", null);
  assert.deepEqual(onDisk().modelPrices, { "gemini:": { input: 0, output: 0 } });
  put(JSON.stringify({ ...onDisk(), modelPrices: { "gemini:": { input: null, output: 0 }, "groq:": { input: 0 }, "groq:a": null, "groq:b": { input: 2, output: 4 } } }));
  assert.deepEqual(modelPrices(), { "groq:b": { input: 2, output: 4 } });
  put(JSON.stringify({ ...onDisk(), modelPrices: "free" }));
  assert.deepEqual(modelPrices(), {});
});
