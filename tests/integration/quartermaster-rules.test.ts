// The Quartermaster's remember can put a standing rule to you, as the crew's can (roster.ts wires
// theirs): an add proposal waiting for your OK, never a rule on its own.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { enterSandbox } from "../helpers/sandbox.ts";

enterSandbox("qm-rules");
const { quartermasterSpec } = await import("../../src/services/run/quartermaster.service.ts");
const k = await import("../../src/services/memory/keeping.service.ts");
const R = await import("../../src/stores/rules.store.ts");
const { withExpedition } = await import("../../src/services/run/context.service.ts");
const { rl } = await import("../../src/tools/tools.tool.ts");
after(() => rl.close());

test("the Quartermaster's propose_rule puts a rule to you instead of saying rules can't be proposed", async () => {
  const remember = quartermasterSpec().tools.find((t) => (t.def as any).name === "remember")!;
  const said = await withExpedition({ id: "runQ", project: "general", scope: [] }, () =>
    remember.run!({ mode: "propose_rule", entry: "Answer in British English", why: "The user is in the UK", place: "everyone" }).then(String));
  assert.doesNotMatch(said, /can't be proposed/);
  assert.match(said, /for everyone/);
  const p = k.proposals().find((x) => x.kind === "rule")!;
  assert.ok(p.kind === "rule");
  assert.deepEqual([p.change, p.place, p.after, p.by], ["add", "camp", "Answer in British English", "quartermaster"]);
  assert.equal(R.loadRules().rules.length, 0, "nothing became a rule");
});
