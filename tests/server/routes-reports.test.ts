// The weekly Rules reports (camp/reports/rules/<monday>.md): the list, newest first, one week's, a week
// with none, and a week that isn't a date (nothing that could name a file outside the folder).
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { enterSandbox } from "../helpers/sandbox.ts";
import { pins, startRouteServer } from "../helpers/route-server.ts";

const camp = enterSandbox("routes-reports");
const s = await startRouteServer(camp);

test("no Rules reports yet: an empty list", async () => {
  const got = await s.get("/api/rules-reports");
  assert.deepEqual([got.status, got.json], [200, { reports: [] }]);
});

test("the Rules reports, newest first, and one week's", async () => {
  const dir = join(camp, "camp", "reports", "rules");
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "2026-11-23.md"), "# Rules, 11/23 to 11/29/2026\n\nNothing changed in the rules this week, and none keep breaking.\n");
  writeFileSync(join(dir, "2026-11-30.md"), "# Rules, 11/30 to 12/06/2026\n\n## Added\n- (Everyone) Say what changed first\n");
  writeFileSync(join(dir, "notes.txt"), "not a report");

  const list = await s.get("/api/rules-reports");
  assert.equal(list.status, 200);
  assert.deepEqual(list.json.reports, [
    { week: "2026-11-30", label: "11/30 to 12/06/2026" },
    { week: "2026-11-23", label: "11/23 to 11/29/2026" },
  ]);

  const one = await s.get("/api/rules-report?week=2026-11-30");
  assert.equal(one.status, 200);
  assert.equal(one.json.label, "11/30 to 12/06/2026");
  assert.match(one.json.text, /## Added\n- \(Everyone\) Say what changed first/);
});

test("a week with no report, and weeks that aren't a Monday's date", async () => {
  await pins(s, [
    ["GET", "/api/rules-report?week=2026-11-16", null, 404, ["error"]],
    ["GET", "/api/rules-report", null, 400, ["error"]],
    ["GET", "/api/rules-report?week=..%2F..%2Fsecrets", null, 400, ["error"]],
    ["GET", "/api/rules-report?week=2026-11-30%2F..%2F..%2Fx", null, 400, ["error"]],
    ["GET", "/api/rules-report?week=2026-11-30.md", null, 400, ["error"]],
  ]);
});
