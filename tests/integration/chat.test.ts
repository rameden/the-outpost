// A plain chat: outside any project, a message with no @ goes to a model and nobody else. No
// Quartermaster, no plan, no quests, no crew persona or memory; it can read, and it can't change anything.
import { test, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { enterSandbox } from "../helpers/sandbox.ts";
import { startFakeApi, isFirstTurn, type Reply } from "../helpers/fake-api.ts";

enterSandbox("chat");
let script: (body: any) => Reply | Promise<Reply> = () => ({ text: "ok" });
const api = await startFakeApi((body) => script(body));
process.env.ANTHROPIC_BASE_URL = api.url;

const { runChat, runExpedition, CHAT } = await import("../../src/services/run/quartermaster.service.ts");
const { threadFor } = await import("../../src/stores/threads.store.ts");
const { writeAbout } = await import("../../src/stores/memlog.store.ts");
const { appendMemory } = await import("../../src/services/memory/memory.service.ts");
const c = await import("../../src/services/projects/conversations.service.ts");
const { setAsker } = await import("../../src/services/run/ask.service.ts");
const { onEvent } = await import("../../src/services/run/events.service.ts");
const { rl } = await import("../../src/tools/tools.tool.ts");
const { pendingSkills } = await import("../../src/services/skills/forge.service.ts");
after(async () => { rl.close(); await api.close(); });
let asked = 0;
setAsker(async () => { asked++; return "y"; });
const events: any[] = [];
onEvent((e) => events.push(e));
beforeEach(() => { events.length = 0; api.seen.length = 0; asked = 0; });
const system = (i = 0) => api.seen[i].body.system.map((x: any) => x.text).join("\n");
const toolNames = (i = 0) => api.seen[i].body.tools.map((t: any) => t.name).sort();

test("it's the model and you: no crew, no plan, no memory of theirs; it can read and nothing else", async () => {
  writeAbout("- Keep answers short.");
  appendMemory("quartermaster", "A Quartermaster-only lesson", "you");
  mkdirSync("docs", { recursive: true });
  writeFileSync("docs/policy.md", "Deploy freezes start on the 15th.\n");
  script = (b) => (isFirstTurn(b) ? { tools: [{ name: "read_file", input: { path: "docs/policy.md" } }] } : { text: "Freezes start on the 15th." });
  const r = await runChat("When do deploy freezes start? It's in docs/policy.md", { id: "c1" });
  assert.equal(r.status, "done");
  assert.match(r.text, /15th/);
  assert.equal(r.model, "claude-sonnet-5-5", "the camp's default, when you haven't picked one");
  assert.equal(asked, 0, "no plan to approve, nothing to ask");

  // What the model is told: a plain assistant, the note about you, and none of the crew's world.
  assert.match(system(), /^You are a helpful assistant, talking with the user directly/);
  assert.match(system(), /This is a plain chat: you are not one of the app's agents/);
  assert.match(system(), /start their message with @ to bring in the crew/);
  assert.match(system(), /## About the user[^\n]*\n- Keep answers short\./);
  for (const not of ["Quartermaster-only lesson", "## Your memory", "## Using what you remember", "## Camp wiki", "## Your skills", "You are the Quartermaster", "## Your recent sessions"]) assert.ok(!system().includes(not), `not in the prompt: ${not}`);
  // What it can do: read, search, look things up, and propose a skill for you to approve. Nothing that
  // writes, runs, dispatches or remembers.
  assert.deepEqual(toolNames(), ["glob", "grep", "list_dir", "propose_skill", "read_file", "view_file", "web_fetch", "web_search"]);

  // On the page: a run with nobody from the crew in it, whose words come from "Chat".
  const start = events.find((e) => e.type === "expedition_start");
  assert.deepEqual([start.chat, start.source, start.task], [true, "user", "When do deploy freezes start? It's in docs/policy.md"]);
  assert.ok(events.every((e) => !("who" in e) || e.who === "Chat"));
  assert.equal(events.some((e) => e.type === "dispatch" || e.type === "ask" || e.type === "plan"), false);
  assert.ok(events.some((e) => e.type === "tool" && e.tool === "read_file"));
  // Its record: a conversation in General, with "chat"; no session is kept for a crew member that isn't there.
  assert.deepEqual([threadFor("c1")!.agent, threadFor("c1")!.direct], [CHAT, false]);
  const listed = c.history().conversations.find((x) => x.id === "c1")!;
  assert.deepEqual([listed.agent, listed.direct, listed.project], ["chat", false, "general"]);
  assert.ok(!existsSync("camp/agents/chat"));
});

test("asked to add a skill, it proposes it: the skill waits for your approval, marked as the chat's", async () => {
  script = (b) => (isFirstTurn(b)
    ? { tools: [{ name: "propose_skill", input: { owner: "shared", name: "code-tldr", description: "Use for a plain-words TLDR of code.", triggers: ["tldr", "explain this diff"], instructions: "# TLDR\n\nFour parts, in order.", reason: "You asked for it." } }] }
    : { text: "Proposed shared/code-tldr: approve it in Skills." });
  const r = await runChat("Can you add this as a skill: # TLDR ...", { id: "c-skill" });
  assert.equal(r.status, "done");
  assert.match(system(), /propose it with propose_skill rather than writing it out/);
  assert.deepEqual(pendingSkills().map((p: any) => `${p.owner}/${p.name}`), ["shared/code-tldr"]);
  assert.ok(!existsSync("skills/shared/code-tldr/SKILL.md"), "nothing live until you approve it");
  assert.match(readFileSync(pendingSkills()[0].path, "utf8"), /^created_by: chat$/m);
  assert.equal(asked, 0);
});

test("a reply carries the conversation on, on the model you picked; and the Quartermaster is still there when you ask for it", async () => {
  script = () => ({ text: "A rebase replays your commits; a merge joins two histories." });
  await runChat("What's the difference between a rebase and a merge?", { id: "c2", model: "claude-haiku-5-5" });
  assert.equal(api.seen[0].body.model, "claude-haiku-5-5");
  assert.equal(threadFor("c2")!.model, "claude-haiku-5-5");
  api.seen.length = 0;
  script = () => ({ text: "Rebase before you push; merge shared branches." });
  const r = await runChat("When would I use each?", { id: "c3", replyTo: "c2", model: threadFor("c2")!.model });
  assert.equal(r.model, "claude-haiku-5-5");
  assert.match(system(), /## This conversation so far[\s\S]*What's the difference between a rebase and a merge\?[\s\S]*A rebase replays your commits/);
  assert.equal(c.history().conversations.find((x) => x.id === "c2")!.expeditions.length, 2);

  // The crew hasn't gone anywhere: an expedition still plans, asks, and runs as the Quartermaster.
  api.seen.length = 0; events.length = 0;
  script = (b) => (isFirstTurn(b) ? { tools: [{ name: "submit_plan", input: { plan: "1. Look it up\n2. Answer it" } }] } : { text: "Done." });
  await runExpedition("Plan something", { id: "e1", project: "general", links: [] });
  assert.match(system(), /You are the Quartermaster/);
  assert.equal(asked, 1);
  assert.equal(events.find((e) => e.type === "expedition_start").chat, undefined);
});

test("@quartermaster in a chat that's going puts the crew on that conversation, not on a new one", async () => {
  const { sendMessage } = await import("../../src/services/run/send.service.ts");
  script = () => ({ text: "Here's a game design: a turn-based campaign with fog of war." });
  await runChat("How could we turn this into a game?", { id: "c4", model: "claude-haiku-5-5" });
  api.seen.length = 0; events.length = 0;
  script = (b) => (isFirstTurn(b) ? { tools: [{ name: "submit_plan", input: { plan: "1. Build it\n2. Test it" } }] } : { text: "Built." });
  const ended = new Promise<any>((done) => onEvent((e) => { if (e.type === "expedition_end") done(e); }));
  const sent = await sendMessage({ text: "@quartermaster start", replyTo: "c4" } as Parameters<typeof sendMessage>[0]);
  assert.equal(sent.status, 200);
  assert.equal((sent.body as any).thread, "c4");
  await ended;
  assert.match(system(), /You are the Quartermaster/);
  assert.match(system(), /## This conversation so far[\s\S]*How could we turn this into a game\?[\s\S]*turn-based campaign/);
  assert.equal(api.seen[0].body.model === "claude-haiku-5-5", false); // the chat's model stays the chat's
  const t = threadFor("c4")!;
  assert.deepEqual([t.thread, t.agent, t.turns], ["c4", "quartermaster", 2]);
});

// ---------- The camp's own hooks: SessionStart and UserPromptSubmit (hooks.service.ts) ----------

test("SessionStart: a new conversation's first run is told what the camp's hooks said; a reply runs none", async () => {
  const { setCampHooks } = await import("../../src/services/outposts/settings.service.ts");
  setCampHooks([{ event: "SessionStart", command: `node -e "console.log('On call this week: Sam.')"` }]);
  after(() => setCampHooks([]));
  script = () => ({ text: "Noted." });
  await runChat("Who's on call?", { id: "ss1" });
  assert.match(system(), /\[From one of the camp's SessionStart hooks .*\]\nOn call this week: Sam\./);
  assert.ok(events.some((e) => e.type === "tool" && e.tool === "hook" && e.expeditionId === "ss1" && /^SessionStart:/.test(e.input)), "shown under the run");
  api.seen.length = 0; events.length = 0;
  await runChat("And next week?", { id: "ss2", replyTo: "ss1" });
  assert.doesNotMatch(system(), /SessionStart hooks/);
  assert.ok(!events.some((e) => e.type === "tool" && e.tool === "hook"));
  setCampHooks([]);
});

test("UserPromptSubmit: a sent message's run gets what the hook added; exit 2 stops the message, nothing is queued, and the feed says why", async () => {
  const { setCampHooks } = await import("../../src/services/outposts/settings.service.ts");
  const { sendMessage } = await import("../../src/services/run/send.service.ts");
  const { queuedWork, runningWork } = await import("../../src/services/run/queue.service.ts");
  after(() => setCampHooks([]));
  const send = (text: string) => sendMessage({ text } as any);

  setCampHooks([{ event: "UserPromptSubmit", command: `node -e "const c = JSON.parse(require('fs').readFileSync(0, 'utf8')); console.log(JSON.stringify({ additionalContext: 'The message was: ' + c.prompt }))"` }]);
  script = () => ({ text: "On it." });
  const sent = await send("Tidy the changelog");
  assert.equal(sent.status, 200);
  const id = (sent.body as { id: string }).id;
  for (let i = 0; i < 200 && !events.some((e) => e.type === "expedition_end" && e.id === id); i++) await new Promise((r) => setTimeout(r, 25));
  assert.match(system(), /UserPromptSubmit hooks .*\]\nThe message was: Tidy the changelog/);

  events.length = 0; api.seen.length = 0;
  setCampHooks([{ event: "UserPromptSubmit", command: `node -e "process.stderr.write('No deploys on Fridays.'); process.exit(2)"` }]);
  const stopped = await send("Deploy to production");
  assert.equal(stopped.status, 422);
  assert.match((stopped.body as { error: string }).error, /A hook stopped this message, so it wasn't sent .*: No deploys on Fridays\./);
  assert.equal(queuedWork().length + runningWork().size, 0, "nothing queued");
  assert.ok(events.some((e) => e.type === "notice" && /stopped your message[\s\S]*No deploys on Fridays/.test(e.text)), "the feed says why");
  assert.equal(api.seen.length, 0, "no model was asked");
  setCampHooks([]);
});
