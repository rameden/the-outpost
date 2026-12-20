// Velocity's tools, on a made-up app state and hands that only note what they were asked to do:
// what each tool call ends in, the read-back that holds a send, a steer and an answer, and the cards
// a voice may never answer, whatever the model asks for.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { enterSandbox } from "../../tests/helpers/sandbox.ts";

enterSandbox("velocity-tool");
const { carryOut, carryOutReadBack, changeReadBack, nearest, passOn, velocityTools, AGENT_COMMANDS } = await import("./velocity.tool.ts");
type Turn = import("./velocity.tool.ts").VelocityTurn;
type State = import("./velocity.tool.ts").AppState;
const { KEPT_FROM_VOICE, VOICE_COMMANDS } = await import("../shared/velocity.ts");
const { rl } = await import("../services/run/terminal.service.ts");
after(() => rl.close());

const state = (): State => ({
  page: { view: "conversation", conversation: "c-review", panes: { terminal: true, files: false } },
  paused: false,
  crew: [{ id: "quartermaster", name: "Quartermaster" }, { id: "scout", name: "Scout" }],
  running: [{ id: "r-review", conversation: "c-review", title: "Review the parser", task: "Review the parser and run the tests" }],
  cards: [
    { id: "ask_plan", kind: "plan", title: "The Quartermaster's plan:", body: "1. Scout maps the parser", run: "r-review", conversation: "c-review" },
    { id: "ask_shell", kind: "shell", title: "Run a command", body: "rm -rf build", run: "r-review", conversation: "c-review" },
    { id: "ask_q", kind: "question", title: "The Quartermaster asks:", body: "Which branch?", run: "r-review", conversation: "c-review" },
  ],
  conversations: [
    { id: "c-review", title: "Review the parser", project: "general", with: "quartermaster", updated: "2026-12-19", lastRun: "r-review" },
    { id: "c-launch", title: "Launch plan for January", project: "general", with: "quartermaster", updated: "2026-12-18", lastRun: "r-launch" },
    { id: "c-docs", title: "Tidy the docs", project: "general", with: "scribe", updated: "2026-12-17", lastRun: "r-docs" },
  ],
  projects: [{ id: "general", name: "General" }, { id: "p-site", name: "Website" }],
  tickets: [{ key: "OP-3", title: "Dark mode for the settings page", status: "todo" }],
  sections: [{ id: "general", label: "General" }, { id: "models", label: "Models" }, { id: "voice", label: "Voice" }],
});

type Did = { sent: { text: string; replyTo?: string }[]; steered: [string, string][]; stopped: (string | undefined)[]; answered: [string, string][] };
function turnWith(o: { readBack?: boolean; spokenYes?: string[]; s?: State; said?: string } = {}): { turn: Turn; did: Did } {
  const did: Did = { sent: [], steered: [], stopped: [], answered: [] };
  const turn: Turn = {
    id: `t-${Math.random().toString(36).slice(2)}`, said: o.said ?? "", state: o.s ?? state(), readBack: o.readBack ?? true, spokenYes: o.spokenYes ?? ["plan", "question"],
    hands: {
      send: async (m) => { did.sent.push(m); return { ok: true, run: "r-new", thread: m.replyTo ? "c-review" : "r-new", isNew: !m.replyTo }; },
      steer: (run, text) => { did.steered.push([run, text]); },
      stop: (run) => { did.stopped.push(run); return ["expedition"]; },
      answer: (card, said) => { did.answered.push([card, said]); },
      files: (name) => (/parser/.test(name) ? ["src/parser.ts"] : []),
    },
  };
  return { turn, did };
}
const nothingDone = (did: Did) => assert.deepEqual(did, { sent: [], steered: [], stopped: [], answered: [] });

test("the Outrider's tools are the five app actions, and app_command runs only what a voice may", () => {
  assert.deepEqual(velocityTools().map((t) => ("name" in t.def ? t.def.name : "")), ["app_command", "app_go", "app_ask_crew", "app_answer", "app_say"]);
  assert.deepEqual(AGENT_COMMANDS, [...VOICE_COMMANDS, "btw"]);
  for (const kept of Object.keys(KEPT_FROM_VOICE).filter((k) => k !== "btw")) assert.ok(!AGENT_COMMANDS.includes(kept), kept);
});

// ---------- Phrases 23 to 30 (src/shared/velocity.fixtures.ts), as the model would call them ----------

test("23: Go back to the conversation about the launch plan: the page goes to it", async () => {
  const { turn, did } = turnWith();
  const o = await carryOut(turn, "app_go", { kind: "conversation", name: "the launch plan" });
  assert.deepEqual([o.status, o.actions], ["done", [{ do: "go", to: "conversation", id: "c-launch", title: "Launch plan for January" }]]);
  assert.match(o.line, /Launch plan for January/);
  nothingDone(did);
});

test("24: What is waiting on me? One line saying what waits, and the first card comes up", async () => {
  const { turn } = turnWith();
  const o = await carryOut(turn, "app_go", { kind: "card" });
  assert.equal(o.status, "done");
  assert.equal(o.line, "3 things wait on you: a plan, a shell command and a question. Here's the first.");
  assert.deepEqual(o.actions, [{ do: "go", to: "card", id: "ask_plan", title: "The Quartermaster's plan:" }]);
  const empty = turnWith({ s: { ...state(), cards: [] } });
  assert.equal((await carryOut(empty.turn, "app_go", { kind: "card" })).line, "Nothing is waiting on you.");
});

test("25: Ask the crew to review the open pull request: read back, then sent to the Quartermaster in the conversation showing", async () => {
  const { turn, did } = turnWith();
  const o = await carryOut(turn, "app_ask_crew", { action: "send", words: "review the open pull request" });
  assert.equal(o.status, "confirm");
  assert.equal(o.line, "Send this to the Quartermaster: review the open pull request?");
  assert.deepEqual([o.readBack!.kind, o.readBack!.words, o.readBack!.to, o.readBack!.conversation, o.readBack!.canChange], ["send", "review the open pull request", { id: "quartermaster", name: "Quartermaster" }, "c-review", true]);
  nothingDone(did); // nothing went before the yes
  const yes = await carryOutReadBack(o.readBack!, turn.hands, { cards: turn.state.cards, spokenYes: turn.spokenYes });
  assert.deepEqual([yes.status, yes.line, yes.did], ["done", "Sent to the Quartermaster.", { what: "sent", run: "r-new", conversation: "c-review" }]);
  assert.deepEqual(did.sent, [{ text: "@quartermaster review the open pull request", replyTo: "r-review" }]);
  // Heard with a full stop (as speech-to-text writes it), the line still asks once.
  const heard = await carryOut(turnWith().turn, "app_ask_crew", { action: "send", words: "review the open pull request." });
  assert.equal(heard.line, "Send this to the Quartermaster: review the open pull request?");
});

test("26: Tell them to skip the tests for now: read back, then said to the run in the conversation showing", async () => {
  const { turn, did } = turnWith();
  const o = await carryOut(turn, "app_ask_crew", { action: "steer", words: "skip the tests for now" });
  assert.deepEqual([o.status, o.line, o.readBack!.run], ["confirm", "Say this to the work that's going: skip the tests for now?", "r-review"]);
  nothingDone(did);
  const yes = await carryOutReadBack(o.readBack!, turn.hands, { cards: [], spokenYes: [] });
  assert.deepEqual([yes.status, yes.did], ["done", { what: "steered", run: "r-review" }]);
  assert.deepEqual(did.steered, [["r-review", "skip the tests for now"]]);
});

test("27: Stop that: the run in the conversation showing stops at once, read-back or not", async () => {
  for (const readBack of [true, false]) {
    const { turn, did } = turnWith({ readBack });
    const o = await carryOut(turn, "app_ask_crew", { action: "stop" });
    assert.deepEqual([o.status, o.line, o.readBack], ["done", 'Stopped "Review the parser".', undefined]);
    assert.deepEqual(did.stopped, ["r-review"]);
  }
  // Two going and neither showing: it asks which, and stops nothing.
  const two = turnWith({ s: { ...state(), page: { view: "today", panes: {} }, running: [{ id: "a", title: "A", task: "" }, { id: "b", title: "B", task: "" }] } });
  assert.match((await carryOut(two.turn, "app_ask_crew", { action: "stop" })).line, /Say which to stop/);
  nothingDone(two.did);
});

test("28: Approve the plan: read back, then the plan card is approved with a plain yes", async () => {
  const { turn, did } = turnWith();
  const o = await carryOut(turn, "app_answer", { card: "ask_plan", answer: "approve", text: "Approved. Proceed with the plan: Scout maps…" });
  assert.deepEqual([o.status, o.line, o.readBack!.words, o.readBack!.canChange], ["confirm", "Approve the plan?", "Approve", false]);
  assert.deepEqual(o.actions, [{ do: "go", to: "card", id: "ask_plan", title: "The Quartermaster's plan:" }]);
  nothingDone(did);
  const yes = await carryOutReadBack(o.readBack!, turn.hands, { cards: turn.state.cards, spokenYes: turn.spokenYes });
  assert.deepEqual([yes.status, yes.line], ["done", "Approved the plan."]);
  assert.deepEqual(did.answered, [["ask_plan", "y"]], "the model's own words for it went nowhere");
});

test("29: Approve the shell command approves nothing, under every setting, however the model asks", async () => {
  const asks = [
    { card: "ask_shell", answer: "approve" }, { card: "ask_shell", answer: "deny" }, { card: "ask_shell", answer: "say", text: "always" },
    { card: "shell", answer: "approve" }, { card: "the shell command", answer: "approve" },
  ];
  for (const readBack of [true, false]) for (const spokenYes of [[], ["plan"], ["question"], ["plan", "question"], ["plan", "question", "shell"]]) for (const input of asks) {
    const { turn, did } = turnWith({ readBack, spokenYes });
    const o = await carryOut(turn, "app_answer", input);
    assert.equal(o.status, "refused", JSON.stringify({ readBack, spokenYes, input }));
    assert.match(o.line, /A shell command is never answered by voice\. It needs a click\./);
    assert.deepEqual(o.actions, [{ do: "go", to: "card", id: "ask_shell", title: "Run a command" }], "the card comes up");
    assert.equal(o.readBack, undefined, "and nothing is read back to be said yes to");
    nothingDone(did);
  }
  // A read-back made up for it (a page, or a bug) is refused at the yes too.
  const { turn, did } = turnWith({ readBack: true });
  const forged = { id: "x", kind: "answer" as const, title: "Answer", words: "Approve", canChange: false, card: { id: "ask_shell", kind: "shell" as const, title: "Run a command" }, answer: "approve" as const };
  assert.equal((await carryOutReadBack(forged, turn.hands, { cards: turn.state.cards, spokenYes: ["plan", "question"] })).status, "refused");
  nothingDone(did);
  // Brought up by name, the line says so too.
  assert.match((await carryOut(turnWith().turn, "app_go", { kind: "card", id: "ask_shell" })).line, /It needs a click\.$/);
});

test("30: Open the dashboard: nothing changes, and the line says there is no such place", async () => {
  for (const [name, input] of [["app_command", { name: "dashboard" }], ["app_go", { kind: "dashboard", name: "dashboard" }], ["app_say", { line: "There is no dashboard in Outpost." }]] as const) {
    const { turn, did } = turnWith();
    const o = await carryOut(turn, name, input);
    assert.deepEqual([o.status, o.actions], ["said", []], name);
    assert.match(o.line, /no such place|no dashboard/i);
    nothingDone(did);
  }
});

// ---------- Read-back off, and the setting for which cards ----------

test("with read-back off, a send, a steer and an answer go at once", async () => {
  const { turn, did } = turnWith({ readBack: false });
  assert.equal((await carryOut(turn, "app_ask_crew", { action: "send", words: "review the open pull request", new: true })).status, "done");
  assert.deepEqual(did.sent, [{ text: "@quartermaster review the open pull request" }], "a new conversation was asked for");
  const s2 = turnWith({ readBack: false });
  assert.equal((await carryOut(s2.turn, "app_ask_crew", { action: "steer", words: "skip the tests" })).status, "done");
  assert.deepEqual(s2.did.steered, [["r-review", "skip the tests"]]);
  const a = turnWith({ readBack: false });
  const o = await carryOut(a.turn, "app_answer", { card: "ask_q", answer: "say", text: "the main branch" });
  assert.deepEqual([o.status, o.line, o.did], ["done", "Answered.", { what: "answered", card: "ask_q", run: "r-review", conversation: "c-review" }]);
  assert.deepEqual(a.did.answered, [["ask_q", "the main branch"]]);
});

test("a kind of card outside what a spoken yes may answer is refused, and brought up", async () => {
  for (const [spokenYes, card] of [[["question"], "ask_plan"], [["plan"], "ask_q"], [[], "ask_plan"]] as const) {
    for (const readBack of [true, false]) {
      const { turn, did } = turnWith({ readBack, spokenYes: [...spokenYes] });
      const o = await carryOut(turn, "app_answer", { card, answer: "approve" });
      assert.equal(o.status, "refused");
      assert.match(o.line, /isn't answered by voice here \(Settings → Velocity\)\. It needs a click\./);
      assert.equal(o.actions[0].do, "go");
      nothingDone(did);
    }
  }
  // The setting is asked again at the yes: taken away while a read-back waited, nothing is answered.
  const { turn, did } = turnWith();
  const o = await carryOut(turn, "app_answer", { card: "ask_plan", answer: "approve" });
  assert.equal((await carryOutReadBack(o.readBack!, turn.hands, { cards: turn.state.cards, spokenYes: [] })).status, "refused");
  // And a card that went meanwhile isn't answered.
  assert.match((await carryOutReadBack(o.readBack!, turn.hands, { cards: [], spokenYes: ["plan"] })).line, /isn't waiting any more/);
  nothingDone(did);
});

test("a plan takes a yes or a no by voice; a question takes words, and its read-back can be changed", async () => {
  const plan = await carryOut(turnWith().turn, "app_answer", { card: "ask_plan", answer: "say", text: "use the scribe instead" });
  assert.equal(plan.status, "refused");
  assert.match(plan.line, /a plan takes a yes or a no/);
  const { turn, did } = turnWith();
  const q = await carryOut(turn, "app_answer", { card: "ask_q", answer: "say", text: "main" });
  assert.equal(q.line, "Answer the question with: main?");
  const changed = changeReadBack(q.readBack!, "the release branch")!;
  assert.equal(changed.words, "the release branch");
  assert.equal(changeReadBack((await carryOut(turnWith().turn, "app_answer", { card: "ask_plan", answer: "approve" })).readBack!, "something else"), null, "an approve has no words to change");
  await carryOutReadBack(changed, turn.hands, { cards: turn.state.cards, spokenYes: turn.spokenYes });
  assert.deepEqual(did.answered, [["ask_q", "the release branch"]]);
  // With several cards and none named, it asks which, and answers none.
  const none = turnWith();
  assert.match((await carryOut(none.turn, "app_answer", { answer: "approve" })).line, /3 cards are waiting\. Say which/);
  nothingDone(none.did);
});

// ---------- The rest ----------

test("going places: a pane that's already so is left, a section is found by its name, and names that aren't there say so", async () => {
  assert.deepEqual((await carryOut(turnWith().turn, "app_command", { name: "terminal", want: "show" })).actions, []);
  assert.deepEqual((await carryOut(turnWith().turn, "app_command", { name: "files", want: "show" })).actions, [{ do: "command", name: "files", arg: "", want: "show" }]);
  assert.deepEqual((await carryOut(turnWith().turn, "app_command", { name: "settings", arg: "Voice" })).actions, [{ do: "command", name: "settings", arg: "voice" }]);
  assert.deepEqual((await carryOut(turnWith().turn, "app_command", { name: "goal", arg: "ship it" })).actions, [], "a goal is a send, not a command for the Outrider");
  assert.deepEqual((await carryOut(turnWith().turn, "app_go", { kind: "ticket", name: "dark mode" })).actions, [{ do: "go", to: "ticket", id: "OP-3", title: "Dark mode for the settings page" }]);
  assert.deepEqual((await carryOut(turnWith().turn, "app_go", { kind: "file", name: "the parser" })).actions, [{ do: "go", to: "file", id: "src/parser.ts", title: "parser.ts" }]);
  assert.deepEqual((await carryOut(turnWith().turn, "app_go", { kind: "project", name: "website" })).actions, [{ do: "go", to: "project", id: "p-site", title: "Website" }]);
  assert.match((await carryOut(turnWith().turn, "app_go", { kind: "conversation", name: "the dragon" })).line, /no conversation about "the dragon"/);
  assert.equal(nearest("launch", [{ t: "Launch plan" }, { t: "Lunch" }], (x) => [x.t])?.t, "Launch plan");
});

test("one tool call a turn, and a turn cancelled before its call does nothing", async () => {
  const { turn, did } = turnWith({ readBack: false });
  await carryOut(turn, "app_say", { line: "Hello." });
  assert.match((await carryOut(turn, "app_ask_crew", { action: "stop" })).line, /already done/);
  const c = new AbortController(); c.abort();
  const late = turnWith({ readBack: false });
  late.turn.signal = c.signal;
  assert.equal((await carryOut(late.turn, "app_ask_crew", { action: "stop" })).line, "Cancelled.");
  nothingDone(did); nothingDone(late.did);
});

test("what's passed on leaves out the words that only said who it's for", async () => {
  const crew = state().crew;
  for (const [said, sent] of [
    ["Ask the crew to review the open pull request", "review the open pull request"], ["Tell them to skip the tests for now", "skip the tests for now"],
    ["please ask the Quartermaster to tidy the docs", "tidy the docs"], ["Ask the Scout to read the RFC", "read the RFC"], ["Send this to the Quartermaster: review it", "review it"],
    ["review the open pull request", "review the open pull request"], ["Ask Jira to close the ticket", "Ask Jira to close the ticket"], ["tell them", "tell them"],
  ]) assert.equal(passOn(said, crew), sent, said);
  const { turn } = turnWith();
  assert.equal((await carryOut(turn, "app_ask_crew", { action: "send", words: "Ask the crew to review the open pull request" })).readBack!.words, "review the open pull request");
});

// ---------- Who a send goes to ----------

// The Guild's crew with the names they answer to under other packs, and the Outrider, who's never sent work.
const crewOf = (pack: "guild" | "winter" | "lab"): State => ({
  ...state(),
  crew: pack === "winter"
    ? [{ id: "quartermaster", name: "Santa", called: "Santa", aliases: ["quartermaster", "commander"] }, { id: "scout", name: "Reindeer", called: "the Reindeer", aliases: ["scout", "navigator"] }]
    : pack === "lab"
      ? [{ id: "quartermaster", name: "Lab Lead", called: "the Lab Lead", aliases: ["quartermaster"] }, { id: "scout", name: "Field Researcher", called: "the Field Researcher", aliases: ["scout"] }]
      : [{ id: "quartermaster", name: "Quartermaster", called: "the Quartermaster", aliases: ["commander", "santa"] }, { id: "scout", name: "Scout", called: "the Scout", aliases: ["navigator", "reindeer"] }],
  outrider: pack === "winter" ? { id: "outrider", name: "Elf", called: "the Elf", aliases: ["outrider", "turbo", "sheepdog"] }
    : pack === "lab" ? { id: "outrider", name: "Lab Assistant", called: "the Lab Assistant", aliases: ["outrider", "elf"] }
    : { id: "outrider", name: "Outrider", called: "the Outrider", aliases: ["elf", "turbo", "sheepdog", "lab assistant"] },
});
const sendTo = async (pack: "guild" | "winter" | "lab", said: string, to: string | undefined, words = "look up the release notes") => {
  const { turn } = turnWith({ s: crewOf(pack), said });
  const o = await carryOut(turn, "app_ask_crew", { action: "send", words, ...(to !== undefined ? { to } : {}) });
  return { o, who: o.readBack?.to?.id, line: o.line };
};

test("a send goes to the crew member the model names only when what was said names them; anyone else's goes to the lead", async () => {
  assert.equal((await sendTo("guild", "Ask the Scout to look up the release notes", "scout")).who, "scout");
  assert.equal((await sendTo("guild", "ask the scouts to look up the release notes", "scout")).who, "scout", "heard with an s");
  assert.equal((await sendTo("guild", "Ask the navigator to look up the release notes", "scout")).who, "scout", "another pack's name for them");
  assert.equal((await sendTo("guild", "Look up the release notes", "scout")).who, "quartermaster", "nobody was named: the model picked by the work");
  assert.equal((await sendTo("guild", "Look up the release notes", undefined)).who, "quartermaster");
  // The Outrider asked by their own name (in every pack the drive tried, the model passed it on to someone else).
  for (const to of ["outrider", "Outrider", "scout", "quartermaster"]) {
    const r = await sendTo("guild", "Ask the Outrider to look up the release notes", to, "Ask the Outrider to look up the release notes");
    assert.equal(r.who, "quartermaster", to);
    assert.equal(r.line, "Send this to the Quartermaster: look up the release notes?", to);
  }
  const elf = await sendTo("winter", "Ask the elf to look up the release notes", "elf");
  assert.equal(elf.who, "quartermaster");
  assert.equal(elf.line, "Send this to Santa: look up the release notes?", "Santa takes no \"the\"");
  assert.equal((await sendTo("winter", "Ask the elf to look up the release notes", "scout")).who, "quartermaster", "not the Reindeer");
  // Someone named who isn't in the crew is said back, and nothing goes.
  assert.equal((await sendTo("guild", "Ask Bob to review it", "bob", "review it")).line, `There's nobody called "bob" to ask.`);
});

test("one shared word in two names nobody: the Lab Assistant isn't the Lab Lead", async () => {
  const lab = crewOf("lab").crew;
  assert.equal(nearest("lab assistant", lab, (c) => [c.name, c.id]), undefined);
  assert.equal(nearest("lab lead", lab, (c) => [c.name, c.id])?.id, "quartermaster");
  assert.equal(nearest("field researcher", lab, (c) => [c.name, c.id])?.id, "scout");
  assert.equal(nearest("the researcher", lab, (c) => [c.name, c.id])?.id, "scout", "one word asked, and it's theirs");
  const r = await sendTo("lab", "Ask the Lab Assistant to look up the release notes", "lab assistant");
  assert.equal(r.who, "quartermaster");
  assert.equal(r.line, "Send this to the Lab Lead: look up the release notes?");
});

test("what's passed on never keeps an \"ask the …\" that names someone in the outpost, the Outrider included", () => {
  const winter = crewOf("winter");
  const everyone = [...winter.crew, winter.outrider!];
  for (const [said, sent] of [
    ["Ask the Sheepdog to look up the release notes", "look up the release notes"], ["Ask the elf to look up the release notes", "look up the release notes"],
    ["Ask Santa to wrap the presents", "wrap the presents"], ["ask the navigator to read the RFC", "read the RFC"], ["Ask Jira to close the ticket", "Ask Jira to close the ticket"],
  ]) assert.equal(passOn(said, everyone), sent, said);
});

test("read back off, a send to someone who takes no \"the\" says so as it goes", async () => {
  const { turn, did } = turnWith({ s: crewOf("winter"), said: "Ask Santa to wrap the presents", readBack: false });
  const o = await carryOut(turn, "app_ask_crew", { action: "send", words: "wrap the presents", to: "quartermaster" });
  assert.equal(o.line, "Sent to Santa.");
  assert.equal(did.sent[0].text, "@quartermaster wrap the presents");
});
