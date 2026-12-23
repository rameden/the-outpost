// Which model a crew member's default comes to when the sign-in isn't offered the newest one: the
// Wizard's is Opus 5.6, and 5.5 stands in where the live list has only that.
import { test, after, mock } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { enterSandbox } from "../../tests/helpers/sandbox.ts";
import { listenLocally } from "../../tests/helpers/stand-in.ts";

enterSandbox("models");
let offered: string[] | null = null; // null: the list can't be read
const server = http.createServer((_req, res) => {
  res.writeHead(offered ? 200 : 404, { "content-type": "application/json" });
  const data = (offered ?? []).map((id) => ({ type: "model", id, display_name: id, created_at: "2026-12-21T00:00:00Z", capabilities: { effort: { medium: { supported: true }, high: { supported: true } } } }));
  res.end(JSON.stringify(offered ? { data, has_more: false, first_id: data[0]?.id ?? null, last_id: data.at(-1)?.id ?? null } : {}));
});
process.env.ANTHROPIC_BASE_URL = await listenLocally(server);
const { claudeModels, modelFor, resolveModel } = await import("./models.provider.ts");
const { setAgentSettings } = await import("../services/outposts/settings.service.ts");
const { ROSTER } = await import("../config/roster.ts");
const { rl } = await import("../tools/tools.tool.ts");
mock.timers.enable({ apis: ["Date"], now: Date.now() });
after(() => { mock.timers.reset(); rl.close(); server.closeAllConnections(); server.close(); });

// What the Wizard runs on once the list has been read again (it's kept for ten minutes).
const wizardWith = async (list: string[] | null) => {
  offered = list;
  mock.timers.tick(11 * 60_000);
  assert.equal((await claudeModels()).live, !!list);
  return resolveModel(ROSTER.wizard).model;
};

test("the Wizard's default is Opus 5.6, or 5.5 where only that is offered", async () => {
  assert.equal(await wizardWith(["claude-opus-5-6", "claude-opus-5-5", "claude-sonnet-5-5"]), "claude-opus-5-6");
  assert.equal(await wizardWith(["claude-opus-5-5", "claude-sonnet-5-5"]), "claude-opus-5-5");
  assert.equal(await wizardWith(["claude-opus-5-6[1m]", "claude-opus-5-5"]), "claude-opus-5-6", "listed with Claude Code's 1M mark");
  assert.equal(await wizardWith(["claude-sonnet-5-5"]), "claude-opus-5-6", "neither is listed: the default stands");
  assert.equal(await wizardWith(null), "claude-opus-5-6", "the list can't be read: the default stands");
});

test("a model you picked yourself is never swapped, and the rest of the crew's default isn't touched", async () => {
  setAgentSettings("wizard", { model: "claude-opus-5-6" });
  assert.equal(await wizardWith(["claude-opus-5-5", "claude-sonnet-5-5"]), "claude-opus-5-6");
  setAgentSettings("wizard", { model: null });
  for (const id of ["scout", "scribe", "artificer", "warden"]) assert.equal(resolveModel(ROSTER[id]).model, "claude-sonnet-5-5", id);
});

test("the model work will run on is known before it starts: its own, else the project's, else yours, else the default", async () => {
  const { addProject, updateProject } = await import("../services/projects/conversations.service.ts");
  const project = addProject("Lanterns").id;
  assert.equal(modelFor(ROSTER.scout, { project }), resolveModel(ROSTER.scout).model);
  setAgentSettings("scout", { model: "claude-opus-5-5" });
  assert.equal(modelFor(ROSTER.scout, { project }), "claude-opus-5-5");
  updateProject(project, { settings: { agents: { scout: { model: "claude-haiku-5-5" } } } });
  assert.equal(modelFor(ROSTER.scout, { project }), "claude-haiku-5-5");
  assert.equal(modelFor(ROSTER.scout), "claude-opus-5-5", "elsewhere it's still yours");
  assert.equal(modelFor(ROSTER.scout, { project, run: "claude-sonnet-5-5" }), "claude-sonnet-5-5");
  setAgentSettings("scout", { model: null });
});
