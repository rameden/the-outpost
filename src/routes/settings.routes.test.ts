// The settings routes, where one does more than keep what it's sent.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import type http from "node:http";
import { enterSandbox } from "../../tests/helpers/sandbox.ts";

enterSandbox("settings-routes");
const { settingsRoutes } = await import("./settings.routes.ts");
const { questSlotsForTests: slots } = await import("../services/run/questslots.service.ts");
const { setQuestLimit, questLimit, QUESTS_DEFAULT } = await import("../services/outposts/settings.service.ts");
const { rl } = await import("../tools/tools.tool.ts");
after(() => rl.close());

// The route's handler, called as the router calls it once the body is read; what it answered.
async function post(path: string, body: unknown): Promise<{ status: number; json: any }> {
  const route = settingsRoutes.find((r) => r.method === "POST" && r.path === path);
  assert.ok(route?.handler, `no POST ${path}`);
  const got = { status: 0, json: undefined as any };
  const res = { writeHead: (status: number) => { got.status = status; return res; }, end: (text: string) => { got.json = JSON.parse(text); } } as unknown as http.ServerResponse;
  await route.handler({ res, body } as never);
  return got;
}
const tick = () => new Promise((ok) => setTimeout(ok, 20));

test("raising \"quests at once\" starts the quests that are waiting for a slot", async () => {
  setQuestLimit(1);
  try {
    assert.equal(await slots.take(), true);
    const line = [slots.take(), slots.take(), slots.take(), slots.take()];
    await tick();
    assert.deepEqual(slots.now(), { running: 1, waiting: 4 });
    assert.deepEqual(await post("/api/quests-at-once", { n: 4 }), { status: 200, json: { ok: true, questsAtOnce: 4 } });
    await tick();
    assert.deepEqual(slots.now(), { running: 4, waiting: 1 }, "three more start now, not one each time a quest ends");
    slots.release();
    assert.equal(await line[3], true);
    for (let i = 0; i < 4; i++) slots.release();
    assert.deepEqual(slots.now(), { running: 0, waiting: 0 });
    assert.equal(questLimit(), 4);
  } finally {
    setQuestLimit(QUESTS_DEFAULT);
  }
});
