// Where there's no Chrome, a run isn't sent the browser tools at all: each would only say there's
// no browser here. (Where there is one, browser.tool.test.ts. Chrome is looked for once a process,
// so this needs a test file of its own.)
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { enterSandbox } from "../../tests/helpers/sandbox.ts";

enterSandbox("browser-offered");
process.env.OUTPOST_CHROME = "/nowhere/chrome"; // (named and not there: nothing else is looked for)
const B = await import("../services/browser/browser.service.ts");
const { browserFor } = await import("./browser.tool.ts");
const { offeredNow, rl } = await import("./tools.tool.ts");
const { ROSTER } = await import("../config/roster.ts");
after(() => rl.close());

const names = (tools: { def: unknown }[]) => tools.map((t) => (t.def as { name: string }).name);

test("no Chrome: the browser tools aren't sent, and everything else is, as it was", () => {
  assert.equal(B.browserAvailable(), false);
  assert.match(B.browserState().reason ?? "", /OUTPOST_CHROME says Chrome is at \/nowhere\/chrome/);
  assert.deepEqual(offeredNow(browserFor("artificer")), []);
  const all = names(ROSTER.artificer.tools), sent = names(offeredNow(ROSTER.artificer.tools));
  assert.ok(all.includes("browser_open"));
  assert.deepEqual(sent, all.filter((n) => !n.startsWith("browser_") && !n.startsWith("figma")), "(and no Figma here: it isn't linked in this test's folder)");
  assert.ok(sent.includes("bash") && sent.includes("process_output"), "the shell and its background processes are always sent");
});
