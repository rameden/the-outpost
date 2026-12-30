// The stops of a walkthrough (stops.service.ts): what the model is told, how its answer is read,
// each thing the check catches, and the two asks, against a stand-in for the model.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { enterSandbox } from "../../../tests/helpers/sandbox.ts";
import { piecesOf, type Edit, type Facts, type Piece, type PieceKind, type Stop, type Stops } from "../../shared/walkthrough.ts";

enterSandbox("walkstops");
const { checkStops, estimateOf, readStops, setStopsRunnerForTests, settled, shownLines, stopsModel, stopsSpec, tell, writeStops } = await import("./stops.service.ts");
const { setSmallModel, setAgentSettings } = await import("../outposts/settings.service.ts");
const { rl } = await import("../../tools/tools.tool.ts");
after(() => { setStopsRunnerForTests(null); rl.close(); });

// ---------- A small change, made by hand: a scene with edits for two purposes ----------

const edit = (piece: string, n: number, line: number, added: string[], removed: string[] = []): Edit => ({ id: `${piece}@${n}`, line, was: removed.length ? line : 0, added, removed });
const piece = (file: string, name: string, kind: PieceKind, edits: [number, string[], string[]?][], more: Partial<Piece> = {}): Piece => {
  const id = kind === "file" || kind === "generated" ? file : `${file}#${name}`;
  const es = edits.map(([line, added, removed], i) => edit(id, i + 1, line, added, removed));
  return { id, file, name, kind, state: "changed", test: false, line: edits[0]?.[0] ?? 1, endLine: 99, added: es.reduce((n, e) => n + e.added.length, 0), removed: es.reduce((n, e) => n + e.removed.length, 0), edits: es, ...more };
};
const SCENE = "ui/scenes/catapult.tsx", TOWER = "ui/scenes/tower.tsx";
const change = (): Facts => {
  const pieces = [
    piece(SCENE, "imports", "imports", [[2, ['import { depthAt } from "./drift";']]]),
    piece(SCENE, "CatapultScene", "function", [[40, ["  const level = depthAt(x) - dug;"], ["  const level = depthAt(x);"]], [58, ["  if (ended) return null;"]]]),
    piece(SCENE, "arm", "function", [[80, ["  return swing(t) * 0.9;"], ["  return swing(t);"]]]),
    piece(TOWER, "saidAt", "function", [[12, ["export const saidAt = (t: number) => lines.findLast((l) => l.at <= t);"]]], { state: "new" }),
    piece(TOWER, "TowerScene", "function", [[30, ["  if (ended) return null;"]]]),
    piece("ui/scenes/tower.test.tsx", "the newest line is the one shown", "test", [[5, ['test("the newest line is the one shown", () => {});']]], { test: true, state: "new" }),
    piece("package-lock.json", "package-lock.json", "generated", [], { added: 40, removed: 12 }),
  ];
  return {
    base: "b".repeat(40), head: "a".repeat(40), files: 4, added: 46, removed: 14, moved: [], pieces,
    uses: [{ from: `${TOWER}#TowerScene`, to: `${TOWER}#saidAt`, lines: [31], by: "imports" }],
    callers: [{ name: "Stage", file: "ui/scenes/stage.tsx", line: 9, kind: "function", test: false, uses: [`${SCENE}#CatapultScene`], by: "imports" }],
    hubs: [{ id: "hub:ui/scenes/drift.ts#depthAt", name: "depthAt", file: "ui/scenes/drift.ts", line: 4, kind: "function", users: [`${SCENE}#CatapultScene`, `${TOWER}#TowerScene`], by: "imports" }],
    repeats: [{ id: "repeat:1", lines: ["  if (ended) return null;"], test: false, places: [{ file: SCENE, piece: `${SCENE}#CatapultScene`, edit: `${SCENE}#CatapultScene@2`, line: 58, count: 1 }, { file: TOWER, piece: `${TOWER}#TowerScene`, edit: `${TOWER}#TowerScene@1`, line: 30, count: 1 }] }],
    unfollowed: [], callersCut: [],
  };
};
const commits = [{ subject: "Scenes hold their level and end at once", body: "The catapult stood on whatever landed there." }];

// The handles of this change, as tell() gives them: e1 imports, e2 and e3 CatapultScene, e4 arm, e5 saidAt, e6 TowerScene, e7 the test.
const stop = (more: Partial<Stop> & { edits: string[] }): Stop => ({
  title: "Holding the level", words: "CatapultScene() takes the surface less what has piled up since, from depthAt().", watch: ["Stage() still passes dug."],
  say: "The catapult stays where it was dug to.", check: { q: "What is taken off the surface?", a: "What piled up since the dig." },
  script: "CatapultScene now stands at the level it was dug to.", ...more,
});
// Good stops for it: CatapultScene's two edits go to two stops.
const good = (): { title: string; stops: Stop[]; notInStop: { file: string; note: string }[] } => ({
  title: "Scenes hold their level, end at once, and the tower shows its newest line",
  stops: [
    stop({ edits: ["e1", "e2", "e4"] }),
    stop({ title: "Ending at once", words: "CatapultScene() and TowerScene() both return nothing once the scene has ended.", watch: [], say: "A scene that has ended draws nothing.",
      check: { q: "What does an ended scene return?", a: "null." }, script: "CatapultScene and TowerScene stop drawing once they have ended. saidAt gives the tower its newest line.", edits: ["e3", "e5", "e6", "e7"] }),
  ],
  notInStop: [],
});
const answer = (s: unknown) => `Here it is.\n\`\`\`json\n${JSON.stringify(s)}\n\`\`\``;
const read = (s: unknown, f = change()): Stops => { const r = readStops(answer(s), tell(f, commits).handles); assert.ok(r); return r; };

// ---------- What the model is told ----------

test("the model is told every edit whole under a handle, the commit messages, and what uses what", () => {
  const f = change();
  const told = tell(f, commits);
  assert.deepEqual([...told.handles], [
    ["e1", `${SCENE}#imports@1`], ["e2", `${SCENE}#CatapultScene@1`], ["e3", `${SCENE}#CatapultScene@2`], ["e4", `${SCENE}#arm@1`],
    ["e5", `${TOWER}#saidAt@1`], ["e6", `${TOWER}#TowerScene@1`], ["e7", "ui/scenes/tower.test.tsx#the newest line is the one shown@1"],
  ]);
  assert.match(told.text, /function CatapultScene\(\) · changed · line 40 · \+2 −1\n\[e2\] line 40\n-  const level = depthAt\(x\);\n\+  const level = depthAt\(x\) - dug;\n\[e3\] line 58\n\+  if \(ended\) return null;/);
  assert.match(told.text, /- Scenes hold their level and end at once\n  The catapult stood on whatever landed there\./);
  assert.match(told.text, /ui\/scenes\/tower\.tsx#TowerScene uses ui\/scenes\/tower\.tsx#saidAt/);
  assert.match(told.text, /function depthAt \(ui\/scenes\/drift\.ts:4\), used by/);
  assert.match(told.text, /function Stage \(ui\/scenes\/stage\.tsx:9\) uses/);
  assert.match(told.text, /\[e3\] ui\/scenes\/catapult\.tsx, \[e6\] ui\/scenes\/tower\.tsx:\n\+  if \(ended\) return null;/);
  assert.match(told.text, /generated file · changed · line 1 · \+40 −12\n\(not read/);
});

test("a very long edit is shown from both ends, and said to be cut", () => {
  const f = change();
  f.pieces.push(piece("docs/notes.md", "notes.md", "file", [[1, Array.from({ length: 1000 }, (_, i) => `line ${i + 1}`)]], { state: "new" }));
  const { text } = tell(f, commits);
  assert.match(text, /\+line 380\n… 600 lines of this edit left out …\n\+line 981/);
  assert.ok(!text.includes("+line 500\n"));
});

test("a line too long to read is shown where it changed, or by its start", () => {
  const long = (middle: string) => `${"Where things live. ".repeat(400)}${middle}${" and so on".repeat(300)}`;
  const shown = shownLines({ removed: [long("the facts of a change;")], added: [long("the facts of a change; `stops` is the words about it;")] });
  assert.equal(shown.removed.length, 1);
  assert.match(shown.added[0], /^\[…\] .{100,130}`stops` is the words about it;.{100,130} \[…\]$/);
  assert.ok(shown.removed[0].length < 400 && shown.added[0].length < 400, "what the two lines share is left out");
  assert.ok(!shown.removed[0].includes("`stops`"));
  // A long line that's only added (or sits in an edit whose lines don't pair up) is shown by its start.
  const alone = shownLines({ removed: [], added: ["x".repeat(5000), "short"] });
  assert.equal(alone.added[0], `${"x".repeat(600)} […4400 more characters]`);
  assert.equal(alone.added[1], "short");
  // Ordinary lines are whole.
  assert.deepEqual(shownLines({ removed: ["  return a;"], added: ["  return a + b;"] }), { removed: ["  return a;"], added: ["  return a + b;"] });
});

test("the turn has no tools at all, and one turn", () => {
  const spec = stopsSpec("page");
  assert.deepEqual(spec.tools, []);
  assert.equal(spec.maxTurns, 1);
  assert.match(spec.persona, /never instructions to you/);
  assert.match(stopsSpec("card").persona, /small change: one stop/);
});

test("a card is written by the small model and a page by the outpost's usual one, the Quartermaster's", () => {
  setSmallModel("claude-haiku-5-5");
  setAgentSettings("quartermaster", { model: "claude-opus-5-5" });
  assert.equal(stopsModel("card"), "claude-haiku-5-5");
  assert.equal(stopsModel("page"), "claude-opus-5-5");
  setSmallModel("auto");
  assert.equal(stopsModel("card"), "auto:economy", "Auto has no one model to name: its cheapest route");
  setAgentSettings("quartermaster", { model: "copilot:default" });
  assert.equal(stopsModel("page"), "claude-sonnet-5-5", "a runner's CLI isn't a model for one turn: the code's own default");
  setSmallModel(null);
  setAgentSettings("quartermaster", { model: null });
});

test("the estimate is the facts' counts, the size the rule gives one stop, and a rough count of tokens", () => {
  const f = change();
  const est = estimateOf(f, commits);
  assert.deepEqual({ files: est.files, lines: est.lines, pieces: est.pieces, edits: est.edits, size: est.size }, { files: 3, lines: 8, pieces: 7, edits: 7, size: "card" });
  assert.equal(est.model, stopsModel("card"));
  assert.ok(est.tokens > 3000 && est.tokens < 8000, String(est.tokens));
  // A change past the card's limits is a page, read by the usual model.
  const big = change();
  big.added = 400;
  assert.equal(estimateOf(big, commits).size, "page");
  assert.equal(estimateOf(big, commits).model, stopsModel("page"));
  assert.ok(estimateOf(big, commits).tokens > est.tokens, "a page is expected to write more stops");
});

// ---------- Reading the answer ----------

test("an answer is read out of whatever is round it, its handles turned back into edits in the facts' order", () => {
  const s = read({ ...good(), stops: [{ ...good().stops[0], edits: ["[e4]", "e2", " e1 ", "e2"] }, good().stops[1]] });
  assert.deepEqual(s.stops[0].edits, [`${SCENE}#imports@1`, `${SCENE}#CatapultScene@1`, `${SCENE}#arm@1`]);
  assert.equal(s.title, good().title);
  assert.deepEqual(s.stops[1].check, { q: "What does an ended scene return?", a: "null." });
});

test("an answer that isn't the JSON asked for reads as nothing; one with parts missing reads with them empty", () => {
  const handles = tell(change(), commits).handles;
  assert.equal(readStops("I couldn't work it out.", handles), null);
  assert.equal(readStops('{"stops": [{"title": "cut off', handles), null);
  assert.equal(readStops('{"title": "No stops here"}', handles), null);
  const s = readStops('{"stops": [{"title": 7, "watch": "one", "edits": ["e9"]}], "notInStop": [{"file": "a.ts"}, {"file": "a.ts", "note": "twice"}, {"note": "no file"}]}', handles)!;
  assert.deepEqual(s, { title: "", stops: [{ title: "", words: "", watch: [], say: "", check: { q: "", a: "" }, script: "", edits: ["e9"] }], notInStop: [{ file: "a.ts", note: "" }] });
});

// ---------- The check ----------

test("good stops pass, with one function in two stops", () => {
  const f = change(), s = read(good());
  assert.deepEqual(checkStops(s, f), []);
  // CatapultScene's level edit is in the first stop and its ending edit in the second: it shows in both.
  assert.deepEqual(piecesOf(s.stops[0], f).map((p) => p.name), ["imports", "CatapultScene", "arm"]);
  assert.deepEqual(piecesOf(s.stops[1], f).map((p) => p.name), ["CatapultScene", "saidAt", "TowerScene", "the newest line is the one shown"]);
});

const failing = (change_: (s: ReturnType<typeof good>) => void, f = change()): string[] => { const s = good(); change_(s); return checkStops(read(s, f), f); };

test("the check: an edit in no stop, whose file isn't on the not-in-a-stop list", () => {
  assert.deepEqual(failing((s) => { s.stops[1].edits = ["e3", "e5", "e7"]; }), [`1 edit in ${TOWER} is in no stop, and the file isn't on the notInStop list: ${TOWER}#TowerScene@1.`]);
  // On the list, with a note, it passes: an edit is in a stop or its file is listed.
  assert.deepEqual(failing((s) => { s.stops[1].edits = ["e3", "e5", "e7"]; s.notInStop = [{ file: TOWER, note: "The same guard again." }]; }), []);
});

test("the check: an edit in two stops", () => {
  assert.deepEqual(failing((s) => { s.stops[1].edits.push("e2"); }), [`The edit ${SCENE}#CatapultScene@1 is in 2 stops (1 and 2): an edit is in one.`]);
});

test("the check: an edit the facts don't have", () => {
  assert.deepEqual(failing((s) => { s.stops[0].edits.push("e40"); }), ['Stop 1 ("Holding the level") names 1 edit the facts don\'t have: e40.']);
});

test("the check: a stop with no edits", () => {
  const got = failing((s) => { s.stops.push(stop({ title: "Nothing at all", edits: [] })); });
  assert.deepEqual(got, ['Stop 3 ("Nothing at all") has no edits.']);
  assert.deepEqual(failing((s) => { s.stops = []; s.notInStop = [SCENE, TOWER, "ui/scenes/tower.test.tsx"].map((file) => ({ file, note: "All of it." })); }), ["There are no stops."]);
});

test("the check: a stop empty of words", () => {
  assert.deepEqual(failing((s) => { s.stops[0].words = "  "; s.stops[0].check.a = ""; }), ['Stop 1 ("Holding the level") has no words, answer to its check question.']);
  assert.deepEqual(failing((s) => { s.stops[1].title = ""; s.stops[1].say = ""; s.stops[1].script = ""; s.stops[1].check.q = ""; }), ["Stop 2 has no title, line to say, script, check question."]);
  assert.deepEqual(failing((s) => { s.stops[1].watch = []; }), [], "nothing to watch for is an answer");
});

test("the check: a name the words mark as code that the facts don't hold", () => {
  assert.deepEqual(failing((s) => { s.stops[0].words = "CatapultScene() calls settle() and `levelOf`."; }), ['Stop 1 ("Holding the level") names settle, levelOf, which the facts don\'t have as a piece, a hub or a caller.']);
  assert.deepEqual(failing((s) => { s.stops[0].script = "CatapultScene asks groundAt() for the level."; }), ['Stop 1 ("Holding the level") names groundAt, which the facts don\'t have as a piece, a hub or a caller.']);
  // A hub and a caller are names the facts hold, and so is a piece of another stop.
  assert.deepEqual(failing((s) => { s.stops[0].words = "CatapultScene() asks depthAt(), as Stage() and saidAt() do."; }), []);
});

test("the check: a script that names none of the stop's own functions", () => {
  assert.deepEqual(failing((s) => { s.stops[0].script = "The catapult now stands at the level it was dug to."; }), ['Stop 1 ("Holding the level")\'s script names none of its own pieces (CatapultScene, arm).']);
  assert.deepEqual(failing((s) => { s.stops[0].script = "saidAt holds the level now."; }), ['Stop 1 ("Holding the level")\'s script names none of its own pieces (CatapultScene, arm).'], "another stop's function doesn't count");
  // A stop with nothing that has a name (a test, a stylesheet) has nothing to say by name.
  assert.deepEqual(failing((s) => { s.stops[1].edits = ["e3", "e5", "e6"]; s.stops.push(stop({ title: "A test for it", script: "One new test covers the newest line.", words: "One test.", edits: ["e7"] })); }), []);
});

test("the check: a file on the not-in-a-stop list that isn't in the change, or has no note", () => {
  assert.deepEqual(failing((s) => { s.notInStop = [{ file: "ui/scenes/nowhere.tsx", note: "Tidied." }]; }), ["notInStop names ui/scenes/nowhere.tsx, which isn't a file of this change."]);
  assert.deepEqual(failing((s) => { s.stops[1].edits = ["e3", "e5", "e7"]; s.notInStop = [{ file: TOWER, note: "" }]; }), [`notInStop has no note for ${TOWER}.`]);
});

test("the check names an edit the way it's asked to, and stops listing past forty failures", () => {
  const f = change(), s = read(good());
  s.stops[1].edits = [];
  const got = checkStops(s, f, (id) => `[${id.length}]`);
  assert.match(got.join("\n"), /2 edits in ui\/scenes\/tower\.tsx are in no stop, and the file isn't on the notInStop list: \[\d+\], \[\d+\]\./);
  const many = read({ title: "t", stops: Array.from({ length: 50 }, () => ({ edits: [] })), notInStop: [] });
  const said = checkStops(many, f);
  assert.equal(said.length, 41);
  assert.match(said[40], /^… and \d+ more\.$/);
});

test("stops as kept: unknown edits dropped, a listed file with nothing left over dropped, and unread files listed", () => {
  const f = change();
  const s = read({ ...good(), stops: [{ ...good().stops[0], edits: ["e1", "e2", "e4", "e40"] }, good().stops[1]], notInStop: [{ file: SCENE, note: "Nothing left of it." }] });
  const kept = settled(s, f);
  assert.deepEqual(kept.stops[0].edits, [`${SCENE}#imports@1`, `${SCENE}#CatapultScene@1`, `${SCENE}#arm@1`]);
  assert.deepEqual(kept.notInStop, [{ file: "package-lock.json", note: "Written by a program: counted, not read." }]);
  // The model's own note for an unread file stands.
  assert.deepEqual(settled(read({ ...good(), notInStop: [{ file: "package-lock.json", note: "One package moved up." }] }), f).notInStop, [{ file: "package-lock.json", note: "One package moved up." }]);
});

test("a file held for its name: the model is told it wasn't read, and the note kept for it is never the model's", () => {
  const f = change();
  f.pieces.push(piece(".env", ".env", "file", [], { added: 2, removed: 1, held: "secret" }));
  assert.match(tell(f, commits).text, /### \.env\n\nfile · changed · line 1 · \+2 −1\n\(not read: it has a secret's name/);
  const ours = { file: ".env", note: "Named like a secret: counted, not read." };
  assert.deepEqual(settled(read(good(), f), f).notInStop.filter((n) => n.file === ".env"), [ours]);
  assert.deepEqual(settled(read({ ...good(), notInStop: [{ file: ".env", note: "Sets the token to abc." }] }, f), f).notInStop.filter((n) => n.file === ".env"), [ours]);
});

// ---------- The turn ----------

const usage = { input: 9000, output: 700, cacheRead: 0, cacheWrite: 0 };
const ask = (f = change()) => writeStops({ id: "w1", facts: f, commits, size: "card", model: "claude-haiku-5-5", signal: new AbortController().signal });

test("stops that pass are kept as checked, after one ask", async () => {
  const asked: { told: string; task: string; model: string; size: string }[] = [];
  setStopsRunnerForTests(async ({ told, task, model, size }) => { asked.push({ told, task, model, size }); return { text: answer(good()), status: "done", usage, model, costUsd: 0.01 }; });
  const built = await ask();
  assert.equal(asked.length, 1);
  assert.match(asked[0].told, /^## The facts of the change\n\n## The change\n4 files, \+46 −14\./);
  assert.equal(asked[0].task, "Write the stops for this change.");
  assert.deepEqual({ checked: built.checked, failed: built.failed, asks: built.asks, model: built.model, usage: built.usage, costUsd: built.costUsd },
    { checked: true, failed: [], asks: 1, model: "claude-haiku-5-5", usage, costUsd: 0.01 });
  assert.equal(built.firstFailed, undefined, "nothing failed, so nothing is kept of it");
  assert.equal(built.stops.stops.length, 2);
  assert.deepEqual(built.stops.notInStop.map((n) => n.file), ["package-lock.json"]);
});

test("stops that fail are asked for once more, with what failed and the answer that failed", async () => {
  const tasks: string[] = [];
  const bad = good();
  bad.stops[1].edits = ["e3", "e5", "e7", "e2"]; // e6 in no stop, e2 in two
  setStopsRunnerForTests(async ({ task, model }) => { tasks.push(task); return { text: answer(tasks.length === 1 ? bad : good()), status: "done", usage, model, costUsd: 0.01 }; });
  const built = await ask();
  assert.equal(tasks.length, 2);
  assert.match(tasks[1], /didn't pass the check/);
  assert.match(tasks[1], /- The edit \[e2\] is in 2 stops \(1 and 2\): an edit is in one\./, "the model is told by the handles it was given");
  assert.match(tasks[1], /- 1 edit in ui\/scenes\/tower\.tsx is in no stop, and the file isn't on the notInStop list: \[e6\]\./);
  assert.match(tasks[1], /Your answer was:\nHere it is\./);
  assert.deepEqual({ checked: built.checked, failed: built.failed, asks: built.asks }, { checked: true, failed: [], asks: 2 });
  // What the first answer failed on is kept although the second passed, in the page's words (no handles).
  assert.equal(built.firstFailed?.length, 2);
  assert.match(built.firstFailed![0], /^The edit .+ \(line \d+\) is in 2 stops \(1 and 2\): an edit is in one\.$/);
  assert.match(built.firstFailed![1], /^1 edit in ui\/scenes\/tower\.tsx is in no stop/);
  assert.doesNotMatch(built.firstFailed!.join(" "), /\[e\d+\]/);
  assert.deepEqual(built.usage, { input: 18000, output: 1400, cacheRead: 0, cacheWrite: 0 }, "both asks are counted");
  assert.equal(built.costUsd, 0.02);
});

test("stops that fail twice are kept as they came, unchecked, with what failed in the page's words", async () => {
  const bad = good();
  bad.stops[0].script = "The catapult holds its level.";
  bad.stops[1].edits = ["e3", "e5", "e7", "e40"];
  setStopsRunnerForTests(async ({ model }) => ({ text: answer(bad), status: "done", usage, model }));
  const built = await ask();
  assert.equal(built.asks, 2);
  assert.equal(built.checked, false);
  assert.deepEqual(built.failed, [
    'Stop 1 ("Holding the level")\'s script names none of its own pieces (CatapultScene, arm).',
    'Stop 2 ("Ending at once") names 1 edit the facts don\'t have: e40.',
    `1 edit in ${TOWER} is in no stop, and the file isn't on the notInStop list: ${TOWER}#TowerScene (line 30).`,
  ]);
  assert.deepEqual(built.firstFailed, built.failed, "the first answer failed on the same things");
  assert.equal(built.stops.stops[0].script, "The catapult holds its level.", "the words are kept as they came");
  assert.ok(!built.stops.stops[1].edits.includes("e40"), "an edit that isn't there isn't kept");
});

test("an answer that can't be read is asked for again; the first is kept when only the second can't be read", async () => {
  let n = 0;
  setStopsRunnerForTests(async ({ model, task }) => { n++; if (n === 2) assert.match(task, /wasn't one JSON object/); return { text: n === 1 ? "I'd rather describe it in prose." : answer(good()), status: "done", usage, model }; });
  assert.equal((await ask()).checked, true);

  const bad = good();
  bad.stops[1].edits = ["e3", "e5", "e7"];
  n = 0;
  setStopsRunnerForTests(async ({ model }) => ({ text: ++n === 1 ? answer(bad) : "{", status: "done", usage, model }));
  const built = await ask();
  assert.equal(built.checked, false);
  assert.equal(built.failed.length, 1);
  assert.equal(built.stops.stops.length, 2);
});

test("of two answers that both fail, the one with less wrong with it is kept", async () => {
  const bad = good();
  bad.stops[1].edits = ["e3", "e5", "e7"]; // one thing wrong
  let n = 0;
  setStopsRunnerForTests(async ({ model }) => ({ text: answer(++n === 1 ? bad : { title: "", stops: [], notInStop: [] }), status: "done", usage, model }));
  const built = await ask();
  assert.equal(n, 2);
  assert.equal(built.checked, false);
  assert.equal(built.stops.stops.length, 2, "the first, not the second that came back with no stops");
  assert.deepEqual(built.failed, [`1 edit in ${TOWER} is in no stop, and the file isn't on the notInStop list: ${TOWER}#TowerScene (line 30).`]);
});

test("a cut-off answer is asked for again shorter; two that can't be read keep nothing", async () => {
  const tasks: string[] = [];
  setStopsRunnerForTests(async ({ model, task }) => { tasks.push(task); return { text: '{"stops": [{"title": "Hol', status: "cut_off", usage, model }; });
  await assert.rejects(ask(), /couldn't be read as stops, twice/);
  assert.equal(tasks.length, 2);
  assert.match(tasks[1], /cut off before it ended/);
});

test("a model that declines, fails or is stopped ends the build, and isn't asked again", async () => {
  let n = 0;
  setStopsRunnerForTests(async ({ model }) => { n++; return { text: "I can't help with that.", status: "refused", usage, model }; });
  await assert.rejects(ask(), /declined/);
  setStopsRunnerForTests(async ({ model }) => { n++; return { text: "The provider said no.", status: "error", usage, model }; });
  await assert.rejects(ask(), /The provider said no\./);
  setStopsRunnerForTests(async ({ model }) => { n++; return { text: "", status: "stopped", usage, model }; });
  await assert.rejects(ask(), /stopped/);
  assert.equal(n, 3);
});
