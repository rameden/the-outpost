// The night shift: off unless switched on, only inside its hours and only when the camp is idle,
// once a night, never while your usage limit is used up. What it does is draft and report: at
// most eight model calls (three for tidies, five for the rule engine), each chore on its own, and nothing
// in memory changes until you approve, but for unused notes moved to the archive (each undoable; its own
// rules are tested in notearchive.service.test.ts). The tidy tests leave the rule engine out (engine: false); its own
// part of the night is tested in rules.service.test.ts.
// The smallest model and the housekeeping report are stood in for by functions: nothing is called.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { enterSandbox } from "../../../tests/helpers/sandbox.ts";

enterSandbox("nightshift");
const N = await import("./nightshift.service.ts");
const P = await import("../memory/paths.service.ts");
const k = await import("../memory/keeping.service.ts");
const { fullMemory, writeMemory } = await import("../memory/memory.service.ts");
const { readAbout } = await import("../../stores/memlog.store.ts");
const { drive, setDrive } = await import("../outposts/settings.service.ts");
const { rl } = await import("../../tools/tools.tool.ts");
const { loadNotes, saveNote } = await import("../../stores/notes.store.ts");
after(() => rl.close());

const CREW = ["scout", "scribe", "artificer", "warden"] as const;
const at = (day: number, hour: number, minute = 0) => new Date(2026, 10, day, hour, minute); // November 2026, local time
const on = { brief: false, briefAt: "08:30", retro: false, debrief: false, night: true, nightFrom: "01:00", nightTo: "05:00" };
const quiet = (now: Date) => ({ busy: false, asked: now.getTime() - 31 * 60_000, paused: null, ran: () => false });
// A memory of about `chars` characters: dated lines of 100 characters each, the newest last.
const notes = (who: string, chars: number, date = "2026-10-20") =>
  Array.from({ length: Math.round(chars / 100) }, (_, i) => `- ${date} ${`${who} note ${i} `.padEnd(86, "x")}`).join("\n");
// A stand-in for the small model: it hands back the notes it was given with the oldest lines gone (a tenth of them, unless told otherwise).
const tenthOff = (seen: string[] = [], drop = 0.1) => async (_system: string, prompt: string) => {
  seen.push(prompt.split("\n")[0]);
  const lines = prompt.slice(prompt.indexOf("\n\n") + 2).split("\n");
  return lines.slice(Math.ceil(lines.length * drop)).join("\n");
};
const everything = () => JSON.stringify([readAbout(), ...CREW.map((id) => fullMemory(id))]);
// Start a test from an empty camp: no memories, no proposals waiting, no nights on record.
function empty() {
  for (const p of k.proposals()) k.settleProposal(p.id, "dismiss");
  for (const id of CREW) writeMemory(id, "");
  rmSync(N.NIGHT_DIR, { recursive: true, force: true });
  for (const f of ["camp/recall-log.jsonl", "camp/memory-auto.json", "camp/notes-restored.json", "camp/agents/scout/memory.archive.md", "camp/agents/warden/memory.archive.md"]) rmSync(f, { force: true });
}
// The recall log, begun long before these nights: so a note unused since it was written can be archived.
const logBegun = () => writeFileSync("camp/recall-log.jsonl", JSON.stringify({ time: "2025-12-01T00:00:00.000Z", where: "about", key: "starts the log", how: "relevant" }) + "\n");

test("it's off until you switch it on, and its hours are kept as clock times", () => {
  assert.deepEqual([drive().night, drive().nightFrom, drive().nightTo], [false, "01:00", "05:00"]);
  const now = at(14, 2);
  assert.equal(N.nightDue(now, { ...quiet(now) }), false, "everything else is right, but it's off");
  assert.equal(N.nightDue(now, { ...quiet(now), drive: { ...on, night: undefined } }), false);

  setDrive({ night: true, nightFrom: "23:00", nightTo: "5:30" });
  assert.deepEqual([drive().night, drive().nightFrom, drive().nightTo], [true, "23:00", "05:30"]);
  setDrive({ nightFrom: "25:00", nightTo: "soon" });
  assert.deepEqual([drive().nightFrom, drive().nightTo], ["23:00", "05:30"], "what isn't a time is ignored");
  assert.equal(N.nightDue(now, { ...quiet(now) }), true, "switched on, it reads the settings itself");
  setDrive({ night: false, nightFrom: "01:00", nightTo: "05:00" });
  assert.equal(drive().night, false);
  assert.equal(N.nightDue(now, { ...quiet(now) }), false);
});

test("it's due only inside its hours, which may cross midnight", () => {
  const due = (now: Date, d = on) => N.nightDue(now, { ...quiet(now), drive: d });
  assert.deepEqual([due(at(14, 0, 59)), due(at(14, 1)), due(at(14, 4, 59)), due(at(14, 5)), due(at(14, 13))], [false, true, true, false, false]);
  const late = { ...on, nightFrom: "23:00", nightTo: "05:00" };
  assert.deepEqual([due(at(14, 22, 59), late), due(at(14, 23), late), due(at(15, 0, 10), late), due(at(15, 4, 59), late), due(at(15, 5), late), due(at(15, 12), late)], [false, true, true, true, false, false]);
  assert.equal(due(at(14, 3), { ...on, nightFrom: "03:00", nightTo: "03:00" }), false, "the same time twice is no hours at all");
});

test("it waits until the camp is idle, and while your usage limit is used up", () => {
  const now = at(14, 2);
  const due = (o: object) => N.nightDue(now, { ...quiet(now), drive: on, ...o });
  assert.equal(due({}), true);
  assert.equal(due({ busy: true }), false, "something is running or queued");
  assert.equal(due({ asked: now.getTime() - 29 * 60_000 }), false, "you asked for something 29 minutes ago");
  assert.equal(due({ asked: now.getTime() - 30 * 60_000 }), true);
  assert.equal(due({ paused: now.getTime() + 3_600_000 }), false, "your usage limit is used up");

  // When you last asked is written down, so a restart doesn't forget it.
  N.noteAsked(now.getTime() - 60_000);
  assert.equal(JSON.parse(readFileSync("camp/night/asked.json", "utf8")).at, now.getTime() - 60_000);
  assert.equal(N.lastAsked(), now.getTime() - 60_000);
  assert.equal(N.nightDue(now, { drive: on, busy: false, paused: null, ran: () => false }), false, "read from the record, a minute ago isn't idle");
  N.noteAsked(now.getTime() - 2 * 3_600_000);
  assert.equal(N.nightDue(now, { drive: on, busy: false, paused: null, ran: () => false }), true);
});

test("it runs once a night, and a night that crosses midnight is one night", async () => {
  empty();
  const late = { ...on, nightFrom: "23:00", nightTo: "05:00" };
  const asked: string[] = [];
  const ran = (day: string) => { asked.push(day); return day === "2026-11-13"; };
  assert.equal(N.nightOf(at(13, 23, 30), "23:00", "05:00"), "2026-11-13");
  assert.equal(N.nightOf(at(14, 2), "23:00", "05:00"), "2026-11-13", "after midnight it's still the night that began on the 13th");
  assert.equal(N.nightOf(at(14, 2), "01:00", "05:00"), "2026-11-14");
  assert.equal(N.nightDue(at(13, 23, 30), { ...quiet(at(13, 23, 30)), drive: late, ran }), false);
  assert.equal(N.nightDue(at(14, 2), { ...quiet(at(14, 2)), drive: late, ran }), false);
  assert.equal(N.nightDue(at(14, 23, 30), { ...quiet(at(14, 23, 30)), drive: late, ran }), true, "the next night is a new one");
  assert.deepEqual(asked, ["2026-11-13", "2026-11-13", "2026-11-14"]);

  // Left to itself it asks the record: once tonight's is written, it isn't due again.
  const now = at(14, 2);
  assert.equal(N.nightDue(now, { ...quiet(now), drive: on, ran: undefined }), true);
  const record = await N.runNight({ now, report: async () => [], paused: null, engine: false });
  assert.equal(record.day, "2026-11-14");
  assert.ok(existsSync("camp/night/2026-11-14.json"));
  assert.equal(N.nightDue(at(14, 3), { ...quiet(at(14, 3)), drive: on, ran: undefined }), false);
  assert.equal(N.nightDue(at(15, 2), { ...quiet(at(15, 2)), drive: on, ran: undefined }), true);
});

test("it drafts tidies for the fullest memories, and nothing in memory changes until you approve", async () => {
  empty();
  writeMemory("scout", notes("scout", 3200));        // 64% of what a prompt loads
  writeMemory("scribe", notes("scribe", 4500));      // 90%
  writeMemory("artificer", notes("artificer", 2000)); // 40%: not worth a draft yet
  writeMemory("warden", notes("warden", 3600));      // 72%
  const before = everything();
  const seen: string[] = [];
  const record = await N.runNight({ now: at(14, 2), ask: tenthOff(seen, 0.5), report: async () => [], paused: null, engine: false });

  assert.deepEqual(record.tidied, ["agent:scribe", "agent:warden", "agent:scout"], "the fullest first");
  assert.equal(record.calls, 3);
  assert.equal(seen.length, 3);
  assert.deepEqual(record.notes, []);
  assert.equal(everything(), before, "every memory is exactly as it was");
  assert.deepEqual(k.proposals().map((p) => [p.kind, p.where]).sort(), [["tidy", "agent:scout"], ["tidy", "agent:scribe"], ["tidy", "agent:warden"]]);
  assert.deepEqual(JSON.parse(readFileSync("camp/night/2026-11-14.json", "utf8")).tidied, record.tidied);

  // The morning card names them; a draft you've settled drops off it.
  assert.deepEqual(N.nightPage().night?.tidied.map((t) => t.name), ["Scribe's memory", "Warden's memory", "Scout's memory"]);
  assert.match(N.nightPage().lastNight!.line, /^Drafted shorter versions of 3 memories\.$/);
  const scribe = k.proposals().find((p) => p.where === "agent:scribe")!;
  k.settleProposal(scribe.id, "approve");
  assert.notEqual(everything(), before, "approving is what changes it");
  assert.ok(fullMemory("scribe").length < 3000);
  assert.deepEqual(N.nightPage().night?.tidied.map((t) => t.where), ["agent:warden", "agent:scout"]);

  // The next night: one with a draft waiting isn't drafted again, and nothing else is full.
  const again: string[] = [];
  const next = await N.runNight({ now: at(15, 2), ask: tenthOff(again), report: async () => [], paused: null, engine: false });
  assert.deepEqual([next.tidied, next.calls, again.length], [[], 0, 0]);
});

test("tidies get at most three of the night's model calls, however much there is to tidy", async () => {
  empty();
  writeMemory("scout", notes("scout", 6000));        // past what a prompt loads: it takes two passes to bring back inside
  writeMemory("scribe", notes("scribe", 5600));      // past it too: one pass isn't enough, and the night has only one call left
  writeMemory("warden", notes("warden", 4000));
  writeMemory("artificer", notes("artificer", 3500));
  const before = everything();
  const seen: string[] = [];
  const record = await N.runNight({ now: at(14, 2), ask: tenthOff(seen), report: async () => [], paused: null, engine: false });

  assert.equal(seen.length, 3, "the model was called three times and no more");
  assert.equal(record.calls, 3);
  assert.deepEqual(record.tidied, ["agent:scout", "agent:scribe"], "the second is proposed from the draft the last call gave");
  assert.equal(record.notes.length, 1);
  assert.match(record.notes[0], /^Warden's memory wasn't looked at: the night's 3 model calls for tidying were used up\./);
  assert.equal(everything(), before);
  assert.equal(N.MAX_CALLS, 8, "three for tidies and five for the rule engine");

  // Run again the same night (Run it now, twice): it's the same night's record, and what was drafted is still on it.
  const more: string[] = [];
  const second = await N.runNight({ now: at(14, 3), ask: tenthOff(more), report: async () => [], paused: null, engine: false });
  assert.ok(more.length <= 3);
  assert.deepEqual(second.tidied, ["agent:scout", "agent:scribe", "agent:warden", "agent:artificer"]);
  assert.equal(N.nights().length, 1);
  assert.equal(everything(), before);
});

test("a memory that came back no shorter isn't sent again until it changes", async () => {
  empty();
  writeMemory("scout", notes("scout", 3500));
  const same = async (_s: string, prompt: string) => prompt.slice(prompt.indexOf("\n\n") + 2);
  const first = await N.runNight({ now: at(14, 2), ask: same, report: async () => [], paused: null, engine: false });
  assert.deepEqual([first.tidied, first.calls], [[], 1]);
  assert.match(first.notes[0], /^No shorter version was drafted for Scout's memory: It came back no shorter/);
  const seen: string[] = [];
  const second = await N.runNight({ now: at(15, 2), ask: tenthOff(seen), report: async () => [], paused: null, engine: false });
  assert.deepEqual([second.tidied, second.calls, seen.length], [[], 0, 0], "the same text isn't worth another call");
  writeMemory("scout", `${notes("scout", 3500)}\n- 2026-11-15 One more thing`);
  const third = await N.runNight({ now: at(16, 2), ask: tenthOff(seen), report: async () => [], paused: null, engine: false });
  assert.deepEqual([third.tidied, third.calls], [["agent:scout"], 1]);
});

test("unused notes are archived (after the rule engine), and the card lists them once", async () => {
  empty();
  logBegun();
  writeMemory("scout", ["- 2026-05-02 The staging host moved to eu-west", "- 2026-10-20 Inside forty-five days", "- 2026-11-01 Fresh from this month"].join("\n"));
  writeMemory("warden", "- 2026-01-09 Review checklist lives in the wiki");
  const record = await N.runNight({ now: at(14, 2), ask: async () => { throw new Error("no model is needed for this"); }, report: async () => [], paused: null });
  assert.deepEqual(record.stale.map((s) => [s.where, s.text, s.date, s.reason]).sort(), [
    ["agent:scout", "The staging host moved to eu-west", "2026-05-02", "unused"],
    ["agent:warden", "Review checklist lives in the wiki", "2026-01-09", "unused"],
  ], "recent lines stay");
  assert.equal(record.calls, 0);
  assert.equal(fullMemory("scout"), "- 2026-10-20 Inside forty-five days\n- 2026-11-01 Fresh from this month");
  assert.equal(fullMemory("warden"), "");
  assert.match(readFileSync("camp/agents/warden/memory.archive.md", "utf8"), /- 2026-01-09 Review checklist lives in the wiki\n  archived 2026-11-14: not used in 45 days/);
  assert.deepEqual(k.proposals(), []);

  const card = N.nightPage().night!;
  assert.deepEqual(card.stale.map((s) => s.name).sort(), ["Scout's memory", "Warden's memory"]);
  assert.equal(N.nightPage().lastNight!.line, "Archived 2 unused notes.");

  // The night after: nothing more is due, but the card still holds what you haven't seen.
  const next = await N.runNight({ now: at(15, 2), report: async () => [], paused: null, engine: false });
  assert.deepEqual(next.stale, []);
  assert.equal(N.nightPage().night!.stale.length, 2);
  assert.equal(N.nightPage().night!.nights, 2);
  assert.equal(N.nightPage().lastNight!.line, "Nothing needed doing.");

  // Dismissed: no card, and a night that finds nothing new brings none back.
  assert.equal(N.markNightSeen(), 2);
  assert.equal(N.nightPage().night, undefined);
  assert.ok(N.readNight("2026-11-14")!.seen);
  await N.runNight({ now: at(16, 2), report: async () => [], paused: null, engine: false });
  assert.equal(N.nightPage().night, undefined, "a night that did nothing shows no card");
  assert.equal(N.markNightSeen(), 1);
  // A night on record from before the archive (old lines only listed) still reads as it did.
  assert.equal(N.nightLine({ ...N.readNight("2026-11-14")!, stale: [{ where: "agent:scout", text: "x", date: "2026-01-01", reason: "old" }] }), "Listed 1 old line worth a look.");
});

test("an unused note that names a missing path is archived first, and says so", async () => {
  empty();
  logBegun();
  writeMemory("scout", [
    "- 2026-01-02 The staging host moved to eu-west",
    `- 2026-05-01 Config lives in camp/does-not-exist-${Date.now()}/settings.json`,
  ].join("\n"));
  const record = await N.runNight({ now: at(14, 2), ask: async () => { throw new Error("no model"); }, report: async () => [], paused: null });
  assert.deepEqual(record.stale.map((s) => s.reason), ["missing-path", "unused"]);
  assert.match(readFileSync("camp/agents/scout/memory.archive.md", "utf8"), /archived 2026-11-14: not used in 45 days, and it names a path that is gone \(camp\/does-not-exist-/);
  assert.equal(P.missingPaths("See camp/no-such-dir/x.ts")[0], "camp/no-such-dir/x.ts");
});

test("a slash doesn't make a path: only a file that's really gone from a real folder is called missing", async () => {
  const { mkdirSync, mkdtempSync, writeFileSync, realpathSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const { addLink, removeLink } = await import("../projects/links.service.ts");
  mkdirSync("src", { recursive: true });
  writeFileSync(join("src", "server.ts"), "// here\n");
  for (const text of [
    "Use tabs and/or spaces; CI/CD runs on push",
    "User works 24/7 on A/B tests, ok w/o review",
    "The chat route is /api/chat and it streams",
    "Docs are at github.com/acme/widgets and example.com/guide/start",
    "The server is src/server.ts",
  ]) assert.deepEqual(P.missingPaths(text), [], text);
  assert.deepEqual(P.missingPaths("The old entry point was src/main.ts"), ["src/main.ts"]);
  assert.equal(P.missingPaths(`Config is in ~/no-such-folder-${Date.now()}/settings.json`).length, 1);

  // A note about a linked repo names files as that repo has them: there, not here.
  const repo = join(realpathSync.native(mkdtempSync(join(tmpdir(), "outpost-night-"))), "billing");
  mkdirSync(join(repo, "src"), { recursive: true });
  writeFileSync(join(repo, "src", "invoice.ts"), "// rounds half up\n");
  const link = addLink(repo);
  assert.deepEqual(P.missingPaths("In the billing repo, src/invoice.ts rounds half up"), []);
  assert.deepEqual(P.missingPaths("In the billing repo, src/refunds.ts was removed"), ["src/refunds.ts"]);
  removeLink(link.name);
});

test("one chore failing doesn't stop the others, and the record says what couldn't be done", async () => {
  empty();
  writeMemory("scout", notes("scout", 3500));
  writeMemory("scribe", notes("scribe", 4000));
  writeMemory("warden", "- 2026-01-09 Review checklist lives in the wiki");
  logBegun();
  const before = [fullMemory("scout"), fullMemory("scribe")];
  const ask = async (system: string, prompt: string) => { if (prompt.includes("Scribe's memory")) throw new Error("the model is unreachable"); return tenthOff()(system, prompt); };
  const record = await N.runNight({ now: at(14, 2), ask, report: async () => { throw new Error("git isn't installed"); }, paused: null });
  assert.deepEqual(record.tidied, ["agent:scout"], "the memory after the one that failed was still drafted");
  assert.deepEqual(record.stale.map((s) => s.where), ["agent:warden"], "and the unused note was still archived");
  assert.equal(record.housekeeping, null);
  assert.deepEqual(record.notes, ["No shorter version was drafted for Scribe's memory: the model is unreachable", "The housekeeping report couldn't be made: git isn't installed"]);
  assert.deepEqual([fullMemory("scout"), fullMemory("scribe")], before, "the tidy only drafted");
  assert.deepEqual(N.nightPage().night!.notes, record.notes);
  assert.match(N.nightPage().lastNight!.line, /^Drafted a shorter version of 1 memory, archived 1 unused note\. 2 things couldn't be done\.$/);
});

test("with your usage limit used up it calls no model, and still reports", async () => {
  empty();
  writeMemory("scout", notes("scout", 3500));
  const seen: string[] = [];
  const record = await N.runNight({ now: at(14, 2), ask: tenthOff(seen), report: async () => [], paused: Date.now() + 3_600_000, engine: false });
  assert.deepEqual([record.tidied, record.calls, seen.length], [[], 0, 0]);
  assert.deepEqual(record.notes, ["Your usage limit was used up, so no shorter version was drafted for Scout's memory."]);
  // Not marked as tried: the night after, it gets its draft.
  const next = await N.runNight({ now: at(15, 2), ask: tenthOff(seen), report: async () => [], paused: null, engine: false });
  assert.deepEqual(next.tidied, ["agent:scout"]);
});

test("a weekly limit on the one model small jobs go to drafts no tidies, and one on another model holds nothing back", async (t) => {
  const { noteRateLimit, resetLimitsForTests } = await import("../../stores/limits.store.ts");
  const { CAMP_RUNTIME } = process.env;
  t.after(() => { resetLimitsForTests(); if (CAMP_RUNTIME === undefined) delete process.env.CAMP_RUNTIME; else process.env.CAMP_RUNTIME = CAMP_RUNTIME; });
  process.env.CAMP_RUNTIME = "claude-code"; // the only one with a plan to use up
  const night = async (type: string) => {
    empty();
    writeMemory("scribe", notes("scribe", 4500));
    resetLimitsForTests();
    noteRateLimit({ status: "rejected", rateLimitType: type, resetsAt: Math.floor(Date.now() / 1000) + 24 * 3600 });
    const seen: string[] = [];
    const record = await N.runNight({ now: at(14, 2), ask: tenthOff(seen, 0.5), report: async () => [], engine: false });
    return { asked: seen.length, tidied: record.tidied, notes: record.notes };
  };
  const held = await night("model:Haiku 5.5");
  assert.deepEqual([held.asked, held.tidied], [0, []]);
  assert.match(held.notes.join(" "), /no shorter version was drafted for/);
  assert.deepEqual(await night("seven_day_opus"), { asked: 1, tidied: ["agent:scribe"], notes: [] });
});

test("housekeeping is reported and never cleaned, and the same report twice isn't news", async () => {
  empty();
  const found = [{ step: "uploads" as const, title: "delete 3 uploaded files nothing uses any more", count: 3, bytes: 4096, items: ["a.png", "b.png", "c.png"], lost: "The files themselves." }];
  const record = await N.runNight({ now: at(14, 2), report: async () => found, paused: null, engine: false });
  assert.deepEqual(record.housekeeping, [{ step: "uploads", title: "delete 3 uploaded files nothing uses any more", count: 3, bytes: 4096 }]);
  assert.deepEqual([N.nightPage().night!.housekeeping.length, N.nightPage().night!.frees], [1, "4 KB"]);
  assert.equal(N.nightPage().lastNight!.line, "Found 1 thing housekeeping could clear.");
  N.markNightSeen();
  await N.runNight({ now: at(15, 2), report: async () => found, paused: null, engine: false });
  assert.equal(N.nightPage().night, undefined, "you've seen that report already");
  await N.runNight({ now: at(16, 2), report: async () => [{ ...found[0], count: 5, title: "delete 5 uploaded files nothing uses any more" }], paused: null });
  assert.equal(N.nightPage().night!.housekeeping[0].count, 5);

  // The real report, in an empty camp: it runs, finds nothing, and removes nothing.
  empty();
  const real = await N.runNight({ now: at(17, 2), paused: null, engine: false });
  assert.deepEqual([real.housekeeping, real.notes], [[], []]);
});

test("only one night shift runs at a time", async () => {
  empty();
  writeMemory("scout", notes("scout", 3500));
  let calls = 0, release = () => {};
  const held = new Promise<void>((r) => { release = r; });
  const slow = async (s: string, p: string) => { calls++; await held; return tenthOff()(s, p); };
  const first = N.runNight({ now: at(14, 2), ask: slow, report: async () => [], paused: null, engine: false });
  const second = N.runNight({ now: at(14, 2), ask: slow, report: async () => [], paused: null, engine: false });
  release();
  assert.equal(await first, await second, "asking again while one is under way gets the same night back");
  assert.equal(calls, 1);
});

test("checklists you've set to start the day unchecked are unticked, and the record says how many", async () => {
  empty();
  saveNote({ id: "aaaaaa111111", title: "Morning", text: "- [x] stretch\n- [ ] water the plants", nightly: true });
  saveNote({ id: "bbbbbb222222", title: "Packing", text: "- [x] passport" });
  const record = await N.runNight({ now: at(14, 2), ask: async () => { throw new Error("no model is needed for this"); }, report: async () => [], paused: null });
  assert.deepEqual(record.unchecked, ["aaaaaa111111"]);
  assert.equal(loadNotes().find((n) => n.id === "aaaaaa111111")!.text, "- [ ] stretch\n- [ ] water the plants");
  assert.equal(loadNotes().find((n) => n.id === "bbbbbb222222")!.text, "- [x] passport", "a checklist that isn't set to reset is left alone");
  assert.match(N.nightLine(record), /^Unchecked 1 checklist\./);
  assert.equal(N.nightCard([record]), null, "unticking boxes isn't news for the morning card");
  const next = await N.runNight({ now: at(15, 2), report: async () => [], paused: null, engine: false });
  assert.equal(next.unchecked, undefined, "nothing was ticked since");
});

test("a night whose record can't be written isn't run again and again: three tries, and no model call", async () => {
  empty();
  writeMemory("scout", notes("scout", 3500));
  mkdirSync(N.NIGHT_DIR, { recursive: true });
  chmodSync(N.NIGHT_DIR, 0o555);                       // a full disk, or a folder it may not write to
  try {
    let asks = 0, runs = 0, failures = 0;
    const ask = async (s: string, p: string) => { asks++; return tenthOff()(s, p); };
    for (let minute = 0; minute < 10; minute++) {          // ten ticks, a minute apart, inside the hours
      const now = at(20, 2, minute);
      if (!N.nightDue(now, { ...quiet(now), drive: on, ran: undefined })) continue;
      runs++;
      await N.runNight({ now, ask, report: async () => [], paused: null, engine: false }).catch(() => { failures++; });
    }
    assert.equal(runs, N.NIGHT_TRIES, "it stops trying for the night");
    assert.equal(failures, N.NIGHT_TRIES);
    assert.equal(asks, 0, "nothing is paid for: the record is written before the first chore");
    assert.equal(N.nightDue(at(21, 2), { ...quiet(at(21, 2)), drive: on, ran: undefined }), true, "the next night is a new one");
  } finally { chmodSync(N.NIGHT_DIR, 0o755); }
});

test("a night cut off by a restart after its third chore carries on from the fourth, and nothing is done twice", async () => {
  empty();
  logBegun();
  writeMemory("scout", notes("scout", 3500));
  writeMemory("warden", "- 2026-01-09 Review checklist lives in the wiki");
  saveNote({ id: "cccccc333333", title: "Morning", text: "- [x] stretch", nightly: true });
  let asks = 0;
  const ask = async (s: string, p: string) => { asks++; return tenthOff()(s, p); };
  const now = at(22, 2);
  // The first shift gets as far as housekeeping, the fourth chore, and the outpost goes down there.
  void N.runNight({ now, ask, report: () => new Promise<never>(() => {}), paused: null, engine: false });
  await new Promise((r) => setTimeout(r, 200));
  assert.equal(asks, 1, "the tidy was drafted");
  assert.equal(fullMemory("warden"), "", "and the unused note archived");
  assert.equal(loadNotes().find((n) => n.id === "cccccc333333")!.text, "- [x] stretch", "the checklists' turn hadn't come");
  const draftsBefore = k.proposals().length;

  // Started again: a fresh copy of the module, as after a restart.
  const again = await import(`./nightshift.service.ts?restart=${Date.now()}`) as typeof N;
  assert.equal(again.nightDue(at(22, 2, 5), { ...quiet(at(22, 2, 5)), drive: on, ran: undefined }), true, "the night isn't finished, so it's due");
  const record = await again.runNight({ now: at(22, 2, 5), ask, report: async () => [], paused: null, engine: false });
  assert.equal(asks, 1, "the tidy isn't drafted a second time");
  assert.equal(k.proposals().length, draftsBefore);
  assert.deepEqual(record.tidied, ["agent:scout"], "what the first shift did is in the record");
  assert.deepEqual(record.stale.map((s) => s.where), ["agent:warden"]);
  assert.equal(record.calls, 1);
  assert.deepEqual(record.housekeeping, []);
  assert.deepEqual(record.unchecked, ["cccccc333333"], "and it went on to the chores it hadn't done");
  assert.ok(record.finished);
  assert.equal(again.nightDue(at(22, 3), { ...quiet(at(22, 3)), drive: on, ran: undefined }), false, "done for the night");
});

test("a night started its last time and cut off again is over: it isn't due, and its record says what wasn't done", () => {
  empty();
  mkdirSync(N.NIGHT_DIR, { recursive: true });
  const started = at(23, 1, 40).toISOString();
  writeFileSync(`${N.NIGHT_DIR}/2026-11-23.json`, JSON.stringify({ day: "2026-11-23", started, finished: "", tidied: [], stale: [], housekeeping: null, notes: [], calls: 2, steps: ["tidies", "rules"], tries: N.NIGHT_TRIES }));
  assert.equal(N.nightDue(at(23, 2), { ...quiet(at(23, 2)), drive: on, ran: undefined }), false);
  assert.equal(N.readNight("2026-11-23")!.finished, started);
  assert.deepEqual(N.readNight("2026-11-23")!.notes, ["The night shift was started 3 times and didn't finish: archive, housekeeping, checklists weren't done."]);
  assert.deepEqual(N.nightPage().night!.notes, N.readNight("2026-11-23")!.notes, "the morning card has it");
  // One still under way isn't a night on record yet.
  writeFileSync(`${N.NIGHT_DIR}/2026-11-23.json`, JSON.stringify({ day: "2026-11-23", started, finished: "", tidied: [], stale: [], housekeeping: null, notes: [], calls: 0, steps: [], tries: 1 }));
  assert.equal(N.readNight("2026-11-23", at(23, 2)), null);
  assert.equal(N.nightDue(at(23, 2), { ...quiet(at(23, 2)), drive: on, ran: undefined }), true);
  const failure = N.nightFailure(new Error("ENOSPC: no space left on device"), at(23, 2));
  assert.deepEqual(failure, { last: false, text: "The night shift couldn't finish: ENOSPC: no space left on device. It tries again when the camp is next idle (1 of 3 tries so far)." });
});

test("a night cut off and not started again before its hours ended is over: the morning card has it, and its tries count", async () => {
  empty();
  logBegun();
  writeMemory("scout", notes("scout", 3500));
  writeMemory("warden", "- 2026-01-09 Review checklist lives in the wiki");
  let asks = 0;
  const ask = async (s: string, p: string) => { asks++; return tenthOff()(s, p); };
  // One try, cut off in housekeeping (its fourth chore) by the outpost going down. A copy of the
  // module of its own, so the shift left hanging is in that copy only.
  const first = await import(`./nightshift.service.ts?first=${Date.now()}`) as typeof N;
  void first.runNight({ now: at(24, 2), ask, report: () => new Promise<never>(() => {}), paused: null, engine: false });
  await new Promise((r) => setTimeout(r, 200));
  assert.equal(asks, 1, "the tidy was drafted");
  assert.equal(fullMemory("warden"), "", "and the unused note archived");

  // Started again later, after a restart: inside its hours it's still under way, and not reported.
  const again = await import(`./nightshift.service.ts?abandoned=${Date.now()}`) as typeof N;
  assert.equal(again.readNight("2026-11-24", at(24, 4, 59)), null);
  assert.deepEqual(again.nights(30, at(24, 4, 59)), []);
  // Once its hours are over nothing will carry it on: it reads as over, saying what wasn't done.
  const over = again.readNight("2026-11-24", at(24, 5))!;
  assert.ok(over.finished);
  assert.deepEqual(over.notes, ["The night shift was cut off and its hours ended before it was started again: housekeeping, checklists weren't done."]);
  const page = again.nightPage();
  assert.equal(page.night!.day, "2026-11-24");
  assert.deepEqual(page.night!.stale.map((s) => [s.name, s.text]), [["Warden's memory", "Review checklist lives in the wiki"]], "the card lists what it archived");
  assert.deepEqual(page.night!.notes, over.notes);
  assert.match(page.lastNight!.line, /^Drafted a shorter version of 1 memory, archived 1 unused note\. 1 thing couldn't be done\.$/);

  // What it tried is remembered: the same memory, at the same size, isn't sent to the model again.
  for (const p of k.proposals()) k.settleProposal(p.id, "dismiss");
  const next = await again.runNight({ now: at(25, 2), ask, report: async () => [], paused: null, engine: false });
  assert.equal(asks, 1, "scout's memory isn't sent again");
  assert.deepEqual(next.tidied, []);

  // Seen: it's written back finished, and the note isn't added a second time.
  assert.equal(again.markNightSeen(), 2);
  const onFile = JSON.parse(readFileSync(`${N.NIGHT_DIR}/2026-11-24.json`, "utf8"));
  assert.ok(onFile.finished && onFile.seen);
  assert.deepEqual(again.readNight("2026-11-24")!.notes, over.notes);
});

test("hours inside the hour the clocks skip in spring still come round, starting when the clock jumps", () => {
  const tz = process.env.TZ;
  process.env.TZ = "America/New_York";                 // the clocks went forward at 02:00 on 03/14/2027
  try {
    const t = (day: number, h: number, m = 0) => new Date(2027, 2, day, h, m);
    assert.equal(t(14, 2, 30).getHours(), 3, "02:30 doesn't happen that day");
    assert.deepEqual([N.inWindow(t(14, 1, 59), "02:00", "03:00"), N.inWindow(t(14, 3, 0), "02:00", "03:00"), N.inWindow(t(14, 3, 59), "02:00", "03:00"), N.inWindow(t(14, 4, 0), "02:00", "03:00")],
      [false, true, true, false], "the hour after the jump stands in for it");
    assert.deepEqual([N.inWindow(t(13, 2, 30), "02:00", "03:00"), N.inWindow(t(13, 3, 30), "02:00", "03:00")], [true, false], "any other day is as it was");
    assert.deepEqual([N.inWindow(t(14, 1, 30), "01:00", "05:00"), N.inWindow(t(14, 4, 30), "01:00", "05:00"), N.inWindow(t(14, 5, 0), "01:00", "05:00")], [true, true, false], "hours that begin before the jump are as they were");
  } finally { if (tz === undefined) delete process.env.TZ; else process.env.TZ = tz; }
});

// ---------- A night that never started (N-1125-a) ----------
// watchNight is what the clock calls every minute (ticks.service.ts), with what holds tonight's shift back.
const nightFile = (day: string) => `${N.NIGHT_DIR}/${day}.json`;
function nightsFrom(evening: Date) {
  empty();
  rmSync(`${N.NIGHT_DIR}/watch.json`, { force: true });
  setDrive(on);
  assert.equal(N.watchNight(evening, "outside"), null); // the switch is seen on, before the night's hours
}

test("a night that never started, with nobody looking during its hours: the outpost wasn't running", () => {
  nightsFrom(at(12, 20));
  assert.equal(N.watchNight(at(13, 4, 59), "outside"), null, "not while its hours last");
  const missed = N.watchNight(at(13, 6), "outside")!;
  assert.equal(missed.day, "2026-11-13");
  assert.equal(missed.missed, "down");
  assert.deepEqual(missed.notes, ["The night shift didn't run on the night of 11/13/2026: the outpost wasn't running, or this machine was asleep, during its hours."]);
  assert.ok(existsSync(nightFile("2026-11-13")));
  assert.equal(N.watchNight(at(13, 6, 1), "outside"), null, "written up once");
  assert.equal(N.nightDue(at(13, 6, 1), { ...quiet(at(13, 6, 1)), ran: undefined }), false);
  assert.equal(N.nightLine(N.nights(1, at(13, 7))[0]), "Didn't run: the outpost wasn't running, or this machine was asleep, during its hours.");
  assert.deepEqual(N.nightCard(N.nights(5, at(13, 7)))?.notes, missed.notes, "the morning's card says so");
});

test("a night that never started says what held it, when that was seen to the end of its hours", () => {
  for (const [held, why] of [["busy", /still waiting for nothing to be running or queued/], ["asked", /half an hour with nothing asked/], ["limit", /usage limit was still used up/], ["paused", /everything was still paused/]] as const) {
    nightsFrom(at(12, 20));
    for (let m = 0; m < 240; m += 1) assert.equal(N.watchNight(new Date(at(13, 1).getTime() + m * 60_000), held), null);
    const missed = N.watchNight(at(13, 5, 1), "outside")!;
    assert.equal(missed.missed, held);
    assert.match(missed.notes[0], why);
  }
});

test("what held a night back early on isn't blamed when the outpost went down for the rest of it", () => {
  nightsFrom(at(12, 20));
  N.watchNight(at(13, 1, 5), "busy");
  N.watchNight(at(13, 1, 30), "busy"); // …and then it went down, or the lid was shut
  assert.equal(N.watchNight(at(13, 8), "outside")!.missed, "down");
});

test("why tonight hasn't started is written down when it changes and every ten minutes, not every minute", () => {
  nightsFrom(at(12, 20));
  const writes = new Set<string>();
  for (let m = 0; m < 60; m++) { N.watchNight(new Date(at(13, 1).getTime() + m * 60_000), m < 30 ? "busy" : "asked"); writes.add(readFileSync(`${N.NIGHT_DIR}/watch.json`, "utf8")); }
  assert.equal(writes.size, 6, "three for each half hour");
});

test("no line for a night the shift wasn't on for, one that ran, or one it was switched on part-way through", () => {
  empty();
  rmSync(`${N.NIGHT_DIR}/watch.json`, { force: true });
  setDrive({ ...on, night: false });
  assert.equal(N.watchNight(at(13, 6), "off"), null, "switched off");
  setDrive(on);
  assert.equal(N.watchNight(at(13, 3), "busy"), null);          // first seen on inside the hours of the 13th
  assert.equal(N.watchNight(at(13, 6), "outside"), null, "switched on after its hours began: that night wasn't owed");
  assert.ok(!existsSync(nightFile("2026-11-13")));

  // The night after is owed, and it ran: its own record stands.
  mkdirSync(N.NIGHT_DIR, { recursive: true });
  const ran = { day: "2026-11-14", started: at(14, 1).toISOString(), finished: at(14, 1, 2).toISOString(), tidied: [], stale: [], housekeeping: [], notes: [], calls: 0 };
  writeFileSync(nightFile("2026-11-14"), JSON.stringify(ran));
  assert.equal(N.watchNight(at(14, 6), "outside"), null);
  assert.deepEqual(JSON.parse(readFileSync(nightFile("2026-11-14"), "utf8")), ran);

  // Switched off, what was seen is let go of: switched on again later, it counts from then.
  setDrive({ ...on, night: false });
  N.watchNight(at(14, 7), "off");
  assert.ok(!existsSync(`${N.NIGHT_DIR}/watch.json`));
});

test("a run of nights missed for the same reason is one card, and a week away is one line", () => {
  nightsFrom(at(12, 20));
  assert.equal(N.watchNight(at(13, 6), "outside")!.seen, undefined, "the first shows on the card");
  assert.equal(N.markNightSeen(at(13, 9)), 1);
  const second = N.watchNight(at(14, 6), "outside")!;
  assert.ok(second.seen, "the next, for the same reason, is on record and already seen");
  assert.equal(N.nightCard(N.nights(5, at(14, 7))), null, "so there's no card for it");
  assert.match(N.nightLine(N.nights(1, at(14, 7))[0]), /^Didn't run: /, "and the Settings row still says how the last night went");

  // Away for a week: the latest night is written up, not each of the seven.
  const back = N.watchNight(at(21, 9), "outside")!;
  assert.equal(back.day, "2026-11-21");
  assert.equal(readdirSync(N.NIGHT_DIR).filter((f) => /^\d{4}-\d\d-\d\d\.json$/.test(f)).length, 3);

  // A different reason is news again.
  // (The 24th: an earlier test in this file leaves a shift under way on the 22nd.)
  for (let m = 0; m < 240; m++) N.watchNight(new Date(at(24, 1).getTime() + m * 60_000), "limit");
  const other = N.watchNight(at(24, 6), "outside")!;
  assert.equal(other.missed, "limit");
  assert.equal(other.seen, undefined);
});

test("a housekeeping report isn't shown again for a missed night between two that said the same", () => {
  nightsFrom(at(12, 20));
  mkdirSync(N.NIGHT_DIR, { recursive: true });
  const found = [{ step: "logs", title: "clear old logs", count: 3, bytes: 2048 }];
  const night = (day: number, more = {}) => ({ day: `2026-11-${day}`, started: at(day, 1).toISOString(), finished: at(day, 1, 2).toISOString(), tidied: [], stale: [], housekeeping: found, notes: [], calls: 0, ...more });
  writeFileSync(nightFile("2026-11-13"), JSON.stringify(night(13, { seen: at(13, 9).toISOString() })));
  N.watchNight(at(14, 6), "outside");
  N.markNightSeen(at(14, 9));
  writeFileSync(nightFile("2026-11-15"), JSON.stringify(night(15)));
  assert.equal(N.nightCard(N.nights(5, at(15, 7))), null, "the same report as the last night that ran: not news");
});

test("a missed night doesn't hide what the night before it found, if you hadn't seen that yet", () => {
  nightsFrom(at(12, 20));
  mkdirSync(N.NIGHT_DIR, { recursive: true });
  const found = [{ step: "logs", title: "clear old logs", count: 3, bytes: 2048 }];
  writeFileSync(nightFile("2026-11-13"), JSON.stringify({ day: "2026-11-13", started: at(13, 1).toISOString(), finished: at(13, 1, 2).toISOString(), tidied: [], stale: [], housekeeping: found, notes: ["One memory file couldn't be read."], calls: 0 }));
  N.watchNight(at(14, 6), "outside"); // and the night after never started
  const card = N.nightCard(N.nights(5, at(14, 7)))!;
  assert.equal(card.day, "2026-11-14");
  assert.equal(card.nights, 2);
  assert.deepEqual(card.housekeeping.map((f) => f.step), ["logs"], "the report of the night that ran is still there");
  assert.equal(card.notes.length, 2);
  assert.match(card.notes[0], /^The night shift didn't run on the night of 11\/14\/2026/);
  assert.equal(card.notes[1], "One memory file couldn't be read.");
});

test("hours changed after a night has run: the night the new hours name isn't written up as missed", () => {
  empty();
  rmSync(`${N.NIGHT_DIR}/watch.json`, { force: true });
  setDrive({ ...on, nightFrom: "23:00", nightTo: "06:00" });
  N.watchNight(at(12, 20), "outside");
  mkdirSync(N.NIGHT_DIR, { recursive: true });
  // Last night's shift ran, under the day its hours began.
  writeFileSync(nightFile("2026-11-12"), JSON.stringify({ day: "2026-11-12", started: at(12, 23).toISOString(), finished: at(12, 23, 5).toISOString(), tidied: [], stale: [], housekeeping: null, notes: [], calls: 0 }));
  assert.equal(N.watchNight(at(13, 9), "outside"), null);
  setDrive(on); // at ten the hours become 01:00 to 05:00, which name a night on the 13th that's already over
  try {
    assert.equal(N.watchNight(at(13, 10), "outside"), null, "nothing was owed under hours that weren't set");
    assert.ok(!existsSync(nightFile("2026-11-13")));
    assert.equal(N.watchNight(at(14, 6), "outside")!.day, "2026-11-14", "the first night under the new hours is watched as any other");
  } finally { setDrive(on); }
});

test("a night written up as never started isn't a night that was done, and its line stays on the card when another night follows", () => {
  nightsFrom(at(12, 20));
  const missed = N.watchNight(at(13, 6), "outside")!;
  assert.equal(missed.missed, "down");
  assert.equal(N.nightDone("2026-11-13"), false, "if its hours come round again (they were changed), the shift runs");
  // The next night runs, before you've looked: its notes lead, and the line for the night before is still there.
  mkdirSync(N.NIGHT_DIR, { recursive: true });
  writeFileSync(nightFile("2026-11-14"), JSON.stringify({ day: "2026-11-14", started: at(14, 1).toISOString(), finished: at(14, 1, 2).toISOString(), tidied: [], stale: [], housekeeping: null, notes: ["One memory file couldn't be read."], calls: 0 }));
  const card = N.nightCard(N.nights(5, at(14, 7)))!;
  assert.deepEqual(card.notes.map((n) => n.slice(0, 33)), ["One memory file couldn't be read.", "The night shift didn't run on the"]);
});

test("a watch that can't be kept on file goes on in memory, and still writes up a night that never started", () => {
  empty();
  rmSync(`${N.NIGHT_DIR}/watch.json`, { recursive: true, force: true });
  setDrive(on);
  mkdirSync(`${N.NIGHT_DIR}/watch.json`, { recursive: true }); // a folder where the file goes: it can be neither read nor written, whoever runs this
  try {
    assert.equal(N.watchNight(at(12, 20), "outside"), null);
    for (let m = 0; m < 240; m++) assert.equal(N.watchNight(new Date(at(13, 1).getTime() + m * 60_000), "limit"), null); // every minute of the night, without a throw
    const missed = N.watchNight(at(13, 6), "outside")!;
    assert.equal(missed.missed, "limit", "what held it back was kept, though not on file");
  } finally { rmSync(`${N.NIGHT_DIR}/watch.json`, { recursive: true, force: true }); }
});

test("hours that cross midnight: the night is the day its hours began", () => {
  empty();
  rmSync(`${N.NIGHT_DIR}/watch.json`, { force: true });
  setDrive({ ...on, nightFrom: "23:00", nightTo: "05:00" });
  N.watchNight(at(12, 20), "outside");
  assert.equal(N.watchNight(at(13, 2), null), null, "inside tonight's hours and due: nothing to write up");
  const missed = N.watchNight(at(13, 5, 30), "outside")!;
  assert.equal(missed.day, "2026-11-12");
  assert.match(missed.notes[0], /on the night of 11\/12\/2026/);
  setDrive(on);
});
