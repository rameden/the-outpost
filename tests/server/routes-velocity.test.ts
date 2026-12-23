// Velocity's routes: how it's set and changing that, only from the outpost's own machine; and what
// turning it on and off does to the crew the page is sent.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { enterSandbox } from "../helpers/sandbox.ts";
import { GATE, startRouteServer } from "../helpers/route-server.ts";

const camp = enterSandbox("routes-velocity");
const s = await startRouteServer(camp);

const SEVEN = ["quartermaster", "scout", "scribe", "artificer", "warden", "wizard", "surveyor"];
const KEYS = ["crew", "defaultModel", "defaultTalkKey", "kinds", "model", "modelNow", "on", "readBack", "spokenReplies", "spokenYes", "talkKey"];
const crewNow = async () => ((await s.get("/api/state")).json.characters as { id: string }[]).map((c) => c.id);
const kept = () => JSON.parse(readFileSync(join(camp, "camp", "velocity.json"), "utf8"));

test("the state as an outpost starts: off, with its defaults, and nothing written", async () => {
  const r = await s.get("/api/velocity/state");
  assert.equal(r.status, 200);
  assert.deepEqual(Object.keys(r.json).sort(), KEYS);
  assert.deepEqual(r.json, {
    on: false, model: null, talkKey: { code: "Space", ctrl: true, alt: true }, readBack: true, spokenYes: ["plan", "question"], spokenReplies: false,
    modelNow: r.json.defaultModel, defaultModel: r.json.defaultModel, defaultTalkKey: { code: "Space", ctrl: true, alt: true }, kinds: ["plan", "question"],
    crew: { id: "outrider", name: "Outrider", called: "the Outrider", emoji: "🐎" },
  });
  assert.match(r.json.defaultModel, /^claude-haiku/);
  assert.ok(!existsSync(join(camp, "camp", "velocity.json")));
  const state = (await s.get("/api/state")).json;
  assert.deepEqual(state.velocity, r.json, "/api/state carries the same");
  assert.deepEqual(state.characters.map((c: { id: string }) => c.id), SEVEN);
});

test("turning it on puts its crew member in the crew the page is sent, and turning it off takes them out", async () => {
  const on = await s.post("/api/velocity/set", { on: true });
  assert.equal(on.status, 200);
  assert.deepEqual(Object.keys(on.json).sort(), ["ok", "velocity"]);
  assert.deepEqual(Object.keys(on.json.velocity).sort(), KEYS);
  assert.equal(on.json.velocity.on, true);
  assert.equal(kept().on, true);
  const state = (await s.get("/api/state")).json;
  assert.equal(state.velocity.on, true);
  assert.deepEqual(state.characters.map((c: { id: string }) => c.id), [...SEVEN, "outrider"]);
  const shown = state.characters.at(-1);
  assert.deepEqual([shown.name, shown.emoji, shown.custom, shown.velocity, shown.model], ["Outrider", "🐎", false, true, state.velocity.modelNow]);
  // Their page opens, as anyone's in the crew does, and lists the tools that work the app, and none of a quest.
  const page = await s.get("/api/agent?id=outrider");
  assert.equal(page.status, 200);
  assert.deepEqual([page.json.name, page.json.tools], ["Outrider", ["app_command", "app_go", "app_ask_crew", "app_answer", "app_say"]]);

  const off = await s.post("/api/velocity/set", { on: false });
  assert.equal(off.json.velocity.on, false);
  assert.deepEqual(await crewNow(), SEVEN);
  assert.equal((await s.get("/api/agent?id=outrider")).status, 404);
  assert.equal((await s.post("/api/agents", { id: "outrider", reset: true })).status, 404);
});

test("the other settings: only what's sent changes, and a value that isn't what it should be is a 400 that keeps nothing", async () => {
  const set = await s.post("/api/velocity/set", { readBack: false, spokenYes: ["plan"], spokenReplies: true, talkKey: { code: "KeyV", ctrl: true, shift: true } });
  assert.equal(set.status, 200);
  assert.deepEqual([set.json.velocity.on, set.json.velocity.readBack, set.json.velocity.spokenYes, set.json.velocity.spokenReplies, set.json.velocity.talkKey],
    [false, false, ["plan"], true, { code: "KeyV", ctrl: true, shift: true }]);
  const before = kept();
  for (const [body, why] of [
    [{ on: "yes" }, /Velocity is on or off/],
    [{ spokenYes: ["shell"] }, /plan cards, question cards, both or neither/],
    [{ spokenYes: ["plan", "post"] }, /plan cards, question cards, both or neither/],
    [{ talkKey: { code: "Space" } }, /talk key is a key with Ctrl, Alt or ⌘ held/],
    [{ model: "no-such-model" }, /no model called "no-such-model"/],
  ] as const) {
    const r = await s.post("/api/velocity/set", body);
    assert.equal(r.status, 400, JSON.stringify(body));
    assert.match(r.json.error, why);
  }
  assert.deepEqual(kept(), before);
  const back = await s.post("/api/velocity/set", { talkKey: null, readBack: true, spokenYes: ["plan", "question"], spokenReplies: false });
  assert.deepEqual([back.json.velocity.talkKey, back.json.velocity.readBack, back.json.velocity.spokenYes], [{ code: "Space", ctrl: true, alt: true }, true, ["plan", "question"]]);
});

test("their model is Velocity's: a pick from their card is kept there, and they have nothing else to set", async () => {
  await s.post("/api/velocity/set", { on: true });
  const model = (await s.get("/api/velocity/state")).json.defaultModel as string;
  const other = ((await s.get("/api/models")).json.models as { id: string }[]).map((m) => m.id).find((id) => id !== model);
  assert.ok(other, "the outpost has another model to pick");
  assert.equal((await s.post("/api/agents", { id: "outrider", model: other })).status, 200);
  const state = (await s.get("/api/state")).json;
  assert.deepEqual([state.velocity.model, state.velocity.modelNow, state.characters.at(-1).model, state.characters.at(-1).overridden], [other, other, other, false]);
  const settings = join(camp, "camp", "settings.json");
  assert.equal(existsSync(settings) ? JSON.parse(readFileSync(settings, "utf8")).agents?.outrider : undefined, undefined, "nothing is kept with the crew's own settings");
  assert.equal((await s.post("/api/agents", { id: "outrider", model: "no-such-model" })).status, 400);
  assert.equal((await s.post("/api/agents", { id: "outrider", model: "auto:balanced" })).status, 400);
  assert.equal((await s.post("/api/agents", { id: "outrider", helpers: true })).status, 400);
  assert.equal((await s.post("/api/agents", { id: "outrider", reset: true })).status, 200);
  assert.deepEqual([(await s.get("/api/velocity/state")).json.model, (await s.get("/api/velocity/state")).json.modelNow], [null, model]);
  await s.post("/api/velocity/set", { on: false });
});

test("only from the outpost's own machine, and only with the key", async () => {
  const relay = { "x-forwarded-for": "203.0.113.9" }; // what a proxy adds: a request from elsewhere
  assert.equal((await s.send("GET", "/api/velocity/state", { headers: relay })).status, 403);
  const away = await s.send("POST", "/api/velocity/set", { body: JSON.stringify({ on: true }), headers: relay });
  assert.equal(away.status, 403);
  assert.equal((await s.get("/api/velocity/state")).json.on, false, "and nothing changed");
  assert.deepEqual((await s.get("/api/velocity/state", null)).json, GATE);
  assert.deepEqual((await s.post("/api/velocity/set", { on: true }, null)).json, GATE);
  for (const [path, body] of [["/api/velocity/ask", { text: "open the dashboard" }], ["/api/velocity/confirm", { action: "yes" }], ["/api/velocity/cancel", {}]] as const) {
    assert.equal((await s.send("POST", path, { body: JSON.stringify(body), headers: relay })).status, 403, path);
    assert.deepEqual((await s.post(path, body, null)).json, GATE, path);
  }
  assert.deepEqual(await crewNow(), SEVEN);
});

test("while it's off, its turn's routes refuse: nothing is asked, confirmed or cancelled", async () => {
  assert.equal((await s.get("/api/velocity/state")).json.on, false);
  for (const [path, body] of [["/api/velocity/ask", { text: "Go back to the conversation about the launch plan" }], ["/api/velocity/confirm", { action: "yes" }], ["/api/velocity/cancel", {}]] as const) {
    const r = await s.post(path, body);
    assert.equal(r.status, 409, path);
    assert.match(r.json.error, /Velocity is off/, path);
  }
});

test("turned on, an ask with nothing to say is a 400, a confirm with nothing waiting a 409, and a cancel says there was nothing", async () => {
  await s.post("/api/velocity/set", { on: true });
  assert.equal((await s.post("/api/velocity/ask", { text: "   " })).status, 400);
  const c = await s.post("/api/velocity/confirm", { action: "yes" });
  assert.equal(c.status, 409);
  assert.match(c.json.error, /lapsed, so nothing was sent/);
  assert.deepEqual((await s.post("/api/velocity/cancel", {})).json, { ok: true, cancelled: false, dropped: false });
  await s.post("/api/velocity/set", { on: false });
});
