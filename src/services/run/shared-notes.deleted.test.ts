// The notes kept across projects, after a confidential project is deleted: they still hold what was
// learned in it, so they go on being held as they were while it was here (webaccess.service.ts,
// strictestWith). Stand-ins play Claude and another provider, and each counts what it was asked.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { enterSandbox } from "../../../tests/helpers/sandbox.ts";
import { startFakeApi } from "../../../tests/helpers/fake-api.ts";
import { listenLocally } from "../../../tests/helpers/stand-in.ts";

enterSandbox("shared-notes-deleted");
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

const k = await import("../memory/keeping.service.ts");
const { runRuleEngine } = await import("../memory/ruleopt.service.ts");
const { RULES_PATH } = await import("../../stores/rules.store.ts");
const { connectProvider } = await import("../../providers/providers.provider.ts");
const { setProviderApproved, setSmallModel } = await import("../outposts/settings.service.ts");
const { addProject, deletedConfidential, getProject, removeProject } = await import("../projects/conversations.service.ts");
const W = await import("./webaccess.service.ts");
const { rl } = await import("../../tools/tools.tool.ts");
after(async () => { rl.close(); await api.close(); groq.closeAllConnections(); groq.close(); });

await connectProvider("groq", "good-key-123456");
setSmallModel("groq:llama-fast");

// A crew member's note, and a new one that reads like it and changes what it says: near enough that the model is asked.
const OLD = "Deploy to the staging server before every release", NOW = "Don't deploy to the staging server before every release";
mkdirSync("camp/agents/scout", { recursive: true });
writeFileSync("camp/agents/scout/memory.md", `# scout\n\n- 2026-12-01 ${OLD}\n`);
const near = async () => [];
const oneThing = async (t: string[]) => t.flatMap((_, a) => t.flatMap((_, b) => (a < b ? [{ a, b, sim: 0.95 }] : [])));
const days = (n: number) => new Date(Date.now() - n * 86_400_000).toISOString();
// The night's passes over a rule kept for every project, with your corrections from a project's work near it
// (a dry run: nothing is proposed, and the rules are put back as they were).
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
const JOBS: Record<string, (project: string) => Promise<unknown>> = {
  "a suggestion for a crew member": () => k.proposeKeeps([{ where: "agent:scout", text: NOW }], undefined, { near }),
  "the night's work on the rules in force": (project) => nightOverRules(project),
};
const ON_CLAUDE = { claude: true, other: false }, ON_YOURS = { claude: false, other: true };
const goesTo = async (project: string, where: { claude: boolean; other: boolean }, when: string) => {
  for (const [name, job] of Object.entries(JOBS)) {
    rmSync("camp/memory-proposals.json", { force: true }); // what waits already is asked about too
    claude = other = 0;
    await job(project).catch(() => {});
    assert.deepEqual({ claude: claude > 0, other: other > 0 }, where, `${name}, ${when}`);
  }
};

const open = addProject({ name: "Open" });

test("deleting a project that wasn't confidential holds nothing", async () => {
  const plain = addProject({ name: "Plain" });
  assert.ok(removeProject(plain.id));
  assert.deepEqual(deletedConfidential(), []);
  assert.equal(W.sharedHeldFrom("groq", open.id), false);
  await goesTo(open.id, ON_YOURS, "with no confidential project, here or deleted");
});

test("a confidential project deleted: the notes kept across projects stay where its text could go", async () => {
  const careful = addProject({ name: "Careful", settings: { web: "careful" } });
  await goesTo(open.id, ON_CLAUDE, "while it's here");
  assert.match(W.HELD_WHY("Groq"), /^a project here is confidential, and Groq isn't approved/);

  assert.ok(removeProject(careful.id));
  assert.equal(getProject(careful.id), undefined);
  assert.deepEqual(deletedConfidential(), [careful.id]);
  assert.equal(W.isConfidential(W.webAccessOf(W.strictestWith(open.id))), true);
  assert.equal(W.isConfidential(W.webAccessOf(W.strictestWith(undefined))), true, "and for work in no project");
  assert.equal(W.sharedHeldFrom("groq", open.id), true, "a crew member on the provider goes without them, as before");
  await goesTo(open.id, ON_CLAUDE, "after it's deleted");
  await goesTo(careful.id, ON_CLAUDE, "for what was learned in it");
  assert.match(W.HELD_WHY("Groq"), /^notes from a confidential project you deleted are kept, and Groq isn't approved/, "and the reason given says which it is");

  // The way out is the one there always was: a provider you've approved for confidential work has them.
  setProviderApproved("groq", true);
  try { assert.equal(W.sharedHeldFrom("groq", open.id), false); await goesTo(open.id, ON_YOURS, "once the provider is approved"); }
  finally { setProviderApproved("groq", false); }
});

test("it's remembered in the file, once for each", () => {
  const off = addProject({ name: "Off", settings: { web: "off" } });
  assert.ok(removeProject(off.id));
  assert.ok(!removeProject(off.id), "it's gone already");
  assert.equal(deletedConfidential().filter((id) => id === off.id).length, 1);
  const saved = JSON.parse(readFileSync("camp/conversations.json", "utf8"));
  assert.deepEqual(saved.heldFor, deletedConfidential());
});
