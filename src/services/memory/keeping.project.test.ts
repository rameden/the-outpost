// Small jobs over the notes the crew keeps say whose text they hold. Notes kept in one place for every
// project (a crew member's memory, the note about you) go where the strictest project's text may; a
// project's own notes go by that project. So what Settings and the projects say about which model a
// small job may go to holds for all of them.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { appendFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { enterSandbox } from "../../../tests/helpers/sandbox.ts";
import { startFakeApi } from "../../../tests/helpers/fake-api.ts";
import { listenLocally } from "../../../tests/helpers/stand-in.ts";

enterSandbox("keeping-project");
// Claude, and another provider: each counts what it was asked, and says the new note changes the old one.
let claude = 0, other = 0;
const api = await startFakeApi(() => { claude++; return { whole: true, text: "updates" }; });
process.env.ANTHROPIC_BASE_URL = api.url;
const groq = http.createServer((req, res) => {
  if (req.url === "/models") { res.writeHead(200, { "content-type": "application/json" }); return res.end(JSON.stringify({ data: [{ id: "llama-fast" }] })); }
  other++;
  req.resume().on("end", () => {
    res.writeHead(200, { "content-type": "text/event-stream" });
    res.end(`data: ${JSON.stringify({ choices: [{ delta: { content: "updates" }, finish_reason: "stop" }] })}\n\ndata: [DONE]\n\n`);
  });
});
process.env.PROVIDER_BASE_URL_GROQ = await listenLocally(groq);
delete process.env.GROQ_API_KEY;

const k = await import("./keeping.service.ts");
const { emptyOutcome, reviewTool } = await import("./learning.service.ts");
const { runDebrief, runRetro, weekOf } = await import("../reports/reports.service.ts");
const { connectProvider } = await import("../../providers/providers.provider.ts");
const { setProviderApproved, setSmallModel } = await import("../outposts/settings.service.ts");
const { addProject, getProject, moveConversation } = await import("../projects/conversations.service.ts");
const { suggestIdeas } = await import("../projects/ideas.service.ts");
const { saveNote } = await import("../../stores/notes.store.ts");
const { addProjectNote } = await import("../projects/projects.service.ts");
const { withExpedition } = await import("../run/context.service.ts");
const { piecesFrom, runEngine } = await import("./rules.service.ts");
const { maybeCheckRules } = await import("./rulecheck.service.ts");
const { runRuleEngine } = await import("./ruleopt.service.ts");
const { RULES_PATH } = await import("../../stores/rules.store.ts");
const { rl } = await import("../../tools/tools.tool.ts");
after(async () => { rl.close(); await api.close(); groq.closeAllConnections(); groq.close(); });

await connectProvider("groq", "good-key-123456");
setSmallModel("groq:llama-fast");
const open = addProject({ name: "Open" });

// A note, and one that reads like it and changes what it says: near enough that the model is asked.
const OLD = "Deploy to the staging server before every release", NOW = "Don't deploy to the staging server before every release";
const OTHERS = ["Run the tests before you commit", "Use pnpm here", "Say which file changed", "Keep replies short"];
addProjectNote(open.id, OLD);
for (const id of ["scout", "quartermaster"]) {
  mkdirSync(`camp/agents/${id}`, { recursive: true });
  writeFileSync(`camp/agents/${id}/memory.md`, `# ${id}\n\n${[OLD, ...OTHERS].map((n) => `- 2026-12-01 ${n}`).join("\n")}\n`);
}
writeFileSync("camp/about-you.md", `- 2026-12-01 ${OLD}\n`);
// One of your own notes: they're one list, whichever project a note is about.
saveNote({ id: "note01", title: "Move staging off the old server", text: OLD });
const near = async () => [];
const asked = async (fn: () => Promise<unknown>) => {
  rmSync("camp/memory-proposals.json", { force: true }); // what waits already is asked about too
  claude = other = 0;
  await fn();
  return { claude: claude > 0, other: other > 0 };
};
const ON_CLAUDE = { claude: true, other: false }, ON_YOURS = { claude: false, other: true };


// A conversation in a project, with enough asked in it for a week's retro, on a ticket for the debrief.
const time = new Date().toISOString();
const worked = (project: string, key: string) => {
  for (const n of [1, 2, 3]) appendFileSync("camp/threads.jsonl", JSON.stringify({ thread: `t-${key}`, expedition: `${key}-${n}`, agent: "quartermaster", direct: false, time, task: `Work on ${key}, part ${n}`, reply: "Done.", status: "done", jira: key }) + "\n");
  assert.ok(moveConversation(`t-${key}`, project));
};
worked(open.id, "AB-1");
// What the crew did on a run, for the lessons drafted from it.
appendFileSync("camp/quest-log.jsonl", JSON.stringify({ kind: "quest", id: "q1", expedition: "r1", character: "Scout", task: "Look at the release", result: "The release is out, and staging has it too, as asked.", time, status: "done" }) + "\n");
const oneThing = async (t: string[]) => t.flatMap((_, a) => t.flatMap((_, b) => (a < b ? [{ a, b, sim: 0.95 }] : [])));
const signing = [1, 2, 3].map((d) => ({ where: "agent:scout", text: `Sign commits, way ${d}`, date: `2026-12-0${d}` }));

// The night's passes over the rules in force, with one rule kept for every project and your corrections
// near it, from a project's work (a dry run: nothing is proposed, and the rules are put back as they were).
const days = (n: number) => new Date(Date.now() - n * 86_400_000).toISOString();
async function nightOverRules(project: string) {
  const before = existsSync(RULES_PATH) ? readFileSync(RULES_PATH, "utf8") : null;
  const added = days(30);
  writeFileSync(RULES_PATH, JSON.stringify({ version: 1, archive: [], tombstones: [],
    rules: [{ id: "r_staging", place: "camp", text: OLD, evidence: [], added, approvedBy: "you", history: [{ time: added, change: "added" }] }] }));
  const fix = (n: number, text: string) => ({ time: days(n), kind: "correction" as const, how: "followup", text, project, ref: `signals.jsonl@${n}` });
  try {
    return await runRuleEngine({ pieces: [], propose: false, likeness: oneThing, lines: [], gone: () => [], lives: () => true,
      evidence: [fix(10, "Stop deploying to the staging server before a release"), fix(5, NOW)] });
  } finally { if (before === null) rmSync(RULES_PATH, { force: true }); else writeFileSync(RULES_PATH, before); }
}

// Every small job that's sent notes kept for all projects, from a project's work. Each ends however it
// ends (the stand-ins say one word): what's looked at is who was asked.
let checks = 0;
const run = { who: "scout", task: "Ship it", reply: "Shipped: the release is out, and staging has it too.", run: "r1" };
const SHARED: Record<string, (project: string, key: string) => Promise<unknown>> = {
  "a line remembered": (project) => withExpedition({ id: "run", project }, () => k.againstOwn([OLD], NOW, near)),
  "a suggestion for a crew member": (project) => k.proposeKeeps([{ where: "agent:scout", text: NOW }], undefined, { near, project }),
  "a suggestion for the project": (project) => k.proposeKeeps([{ where: `project:${project}`, text: NOW }], undefined, { near }),
  "one that comes from no project": () => k.proposeKeeps([{ where: "agent:scout", text: NOW }], undefined, { near }),
  "a learning review's": (project) => reviewTool("remember", { entry: NOW }, { agent: "scout", name: "Scout", toolNames: ["remember"], project }, emptyOutcome()),
  "after a run": (project) => k.suggestKeeps({ ...run, project }),
  "what the crew learned": (project) => k.suggestCrewKeeps({ run: "r1", project }),
  "a tidy": () => k.proposeTidy("agent:scout"),
  "a merge": () => k.proposeMerge("agent:scout", OTHERS.slice(0, 2)),
  "a note made a rule": () => k.proposeRuleFromNote("agent:scout", OLD),
  "a week's retro": (project) => runRetro(project, weekOf()),
  "a ticket's debrief": (_project, key) => runDebrief(key),
  "the night's look for rules": () => runEngine({ pieces: piecesFrom(signing, []), rules: [], propose: false, likeness: oneThing }),
  "the night's work on the rules in force": (project) => nightOverRules(project),
  // (Your rules are kept for every project, and the run's request, steps and reply may hold what it was given of the notes.)
  "a check that a run kept your rules": (project) => maybeCheckRules({ run: `check-${++checks}`, agent: "scout", project, task: run.task, summary: "", reply: run.reply }, [{ id: "r_staging", text: OLD }], undefined, { why: "down" }),
  // (What's already in your notes is listed, so they aren't suggested again: titles from the whole list.)
  "ideas for a project": (project) => suggestIdeas(getProject(project)!),
};
const goesTo = async (project: string, key: string, where: { claude: boolean; other: boolean }) => {
  for (const [name, job] of Object.entries(SHARED)) assert.deepEqual(await asked(() => job(project, key).catch(() => {})), where, name);
};

test("with no confidential project, small jobs over shared notes go to the model you chose", () => goesTo(open.id, "AB-1", ON_YOURS));

test("while any project is confidential, they stay on Claude, whichever project the work is in", async () => {
  const careful = addProject({ name: "Careful", settings: { web: "careful" } });
  addProjectNote(careful.id, OLD);
  worked(careful.id, "AB-2");
  await goesTo(open.id, "AB-1", ON_CLAUDE);
  await goesTo(careful.id, "AB-2", ON_CLAUDE);

  // A project's own notes go by that project alone.
  for (const p of [open, careful]) for (const n of OTHERS) addProjectNote(p.id, n);
  const tidy = (project: string) => asked(() => k.proposeTidy(`project:${project}`).catch(() => {}));
  assert.deepEqual(await tidy(open.id), ON_YOURS);
  assert.deepEqual(await tidy(careful.id), ON_CLAUDE);

  // A provider you've approved for confidential work is used for all of it.
  setProviderApproved("groq", true);
  try { await goesTo(open.id, "AB-1", ON_YOURS); await goesTo(careful.id, "AB-2", ON_YOURS); }
  finally { setProviderApproved("groq", false); }
});
