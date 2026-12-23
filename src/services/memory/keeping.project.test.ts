// Checking a new note against the ones there are asks the small model, and that ask names the project
// the note comes from, as every other small job does: so what Settings and the project say about which
// model it may go to holds for it too, whoever put the note forward.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { appendFileSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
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
const { addProject, moveConversation } = await import("../projects/conversations.service.ts");
const { addProjectNote } = await import("../projects/projects.service.ts");
const { withExpedition } = await import("../run/context.service.ts");
const { rl } = await import("../../tools/tools.tool.ts");
after(async () => { rl.close(); await api.close(); groq.closeAllConnections(); groq.close(); });

await connectProvider("groq", "good-key-123456");
setSmallModel("groq:llama-fast");
const careful = addProject({ name: "Careful", settings: { web: "careful" } }), open = addProject({ name: "Open" });

// A note, and one that reads like it and changes what it says: near enough that the model is asked.
const OLD = "Deploy to the staging server before every release", NOW = "Don't deploy to the staging server before every release";
for (const p of [careful, open]) addProjectNote(p.id, OLD);
for (const id of ["scout", "quartermaster"]) {
  mkdirSync(`camp/agents/${id}`, { recursive: true });
  writeFileSync(`camp/agents/${id}/memory.md`, `# ${id}\n\n- 2026-12-01 ${OLD}\n`);
}
const near = async () => [];
const asked = async (fn: () => Promise<unknown>) => {
  rmSync("camp/memory-proposals.json", { force: true }); // what waits already is asked about too
  claude = other = 0;
  await fn();
  return { claude: claude > 0, other: other > 0 };
};
const ON_CLAUDE = { claude: true, other: false }, ON_YOURS = { claude: false, other: true };

test("a line a crew member remembers is checked as part of the run it's in", async () => {
  const remember = (project: string) => asked(() => withExpedition({ id: "run", project }, () => k.againstOwn([OLD], NOW, near)));
  assert.deepEqual(await remember(careful.id), ON_CLAUDE);
  assert.deepEqual(await remember(open.id), ON_YOURS);
});

test("a suggestion is checked as part of the project whose notes it's for, or the one it comes from", async () => {
  const suggest = (where: string, project?: string) => asked(() => k.proposeKeeps([{ where, text: NOW }], undefined, { near, project }));
  assert.deepEqual(await suggest(`project:${careful.id}`), ON_CLAUDE);
  assert.deepEqual(await suggest(`project:${open.id}`), ON_YOURS);
  assert.deepEqual(await suggest("agent:scout", careful.id), ON_CLAUDE);
  assert.deepEqual(await suggest("agent:scout", open.id), ON_YOURS);
  assert.deepEqual(await suggest("agent:scout"), ON_YOURS, "one that comes from no project");
});

test("whoever puts a note forward says which project it comes from", async () => {
  // A conversation in each project, with enough asked in it for a week's retro, on a ticket for the debrief.
  const time = new Date().toISOString();
  for (const [p, key] of [[careful, "AB-1"], [open, "AB-2"]] as const) {
    for (const n of [1, 2, 3]) appendFileSync("camp/threads.jsonl", JSON.stringify({ thread: `t-${key}`, expedition: `${key}-${n}`, agent: "quartermaster", direct: false, time, task: `Work on ${key}, part ${n}`, reply: "Done.", status: "done", jira: key }) + "\n");
    assert.ok(moveConversation(`t-${key}`, p.id));
  }
  writeFileSync("camp/about-you.md", `- 2026-12-01 ${OLD}\n`);
  const run = { who: "scout", task: "Ship it", reply: "Shipped: the release is out, and staging has it too.", run: "r1" };
  const ways: Record<string, (project: string, key: string) => Promise<unknown>> = {
    "after a run": (project) => k.suggestKeeps({ ...run, project }, async () => JSON.stringify([{ where: "me", text: NOW }])),
    "a learning review": (project) => reviewTool("remember", { entry: NOW }, { agent: "scout", name: "Scout", toolNames: ["remember"], project }, emptyOutcome()),
    "a week's retro": (project) => runRetro(project, weekOf(), async () => JSON.stringify([{ where: "user", text: NOW }])),
    "a ticket's debrief": (_project, key) => runDebrief(key, async () => JSON.stringify({ well: [], better: [], lessons: [{ for: "quartermaster", text: NOW }] })),
  };
  for (const [name, way] of Object.entries(ways)) {
    assert.deepEqual(await asked(() => way(careful.id, "AB-1")), ON_CLAUDE, name);
    assert.deepEqual(await asked(() => way(open.id, "AB-2")), ON_YOURS, name);
  }
});

test("a provider you've approved for such a project is used for it", async () => {
  setProviderApproved("groq", true);
  try { assert.deepEqual(await asked(() => k.proposeKeeps([{ where: `project:${careful.id}`, text: NOW }], undefined, { near })), ON_YOURS); }
  finally { setProviderApproved("groq", false); }
});
