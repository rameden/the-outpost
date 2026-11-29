// Every route mission control answers, kept in tests/fixtures/routes.json: a route added, taken
// away, moved in front of the key, or changed in what it asks of the request shows up here as a
// difference from that list. Today the routes are read out of src/server.ts's chain of ifs
// (scripts/route-inventory.ts). Once they're a table, `actual` is read from the table instead,
// and the fixture stays as it is: that's how the rewrite shows it changed nothing.
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { enterSandbox } from "../helpers/sandbox.ts";
import { FIXTURE, ROOT, describeRoutes, extractRoutes, formatRoutes, loadTable, readRoutes, sortRoutes, type Route } from "../../scripts/route-inventory.ts";

enterSandbox("route-inventory"); // the table loads the server's modules: in a folder of its own
const fixture = JSON.parse(readFileSync(FIXTURE, "utf8")) as Route[];
const actual: Route[] = await readRoutes();
const { rl } = await import("../../src/tools/tools.tool.ts");
after(() => rl.close());

test("the routes the server answers are the ones on the list", () => {
  assert.deepEqual(sortRoutes(actual), fixture, "regenerate with `npx tsx scripts/route-inventory.ts --write` only if the change is meant");
});

test("a checkout with Windows line ends reads the same routes", async () => {
  const crlf = (file: string) => readFileSync(join(ROOT, "src", file), "utf8").replace(/\r?\n/g, "\r\n");
  const handlerCrlf = (handler: unknown) => String(handler).replace(/\r?\n/g, "\r\n");
  assert.deepEqual(sortRoutes([...describeRoutes(await loadTable(), handlerCrlf), ...extractRoutes(crlf("server.ts"), crlf)]), fixture);
});

test("the list is in order, one route to a line, with nothing twice", () => {
  assert.equal(readFileSync(FIXTURE, "utf8"), formatRoutes(fixture));
  const keys = fixture.map((r) => `${r.method} ${r.path} ${r.match}`);
  assert.equal(new Set(keys).size, keys.length);
});

test("what the list says about the key and this machine holds together", () => {
  for (const r of fixture) {
    if (r.keyInAddress) assert.ok(r.method === "GET" && !r.public && r.match === "exact", `${r.path}: the key rides in the address only on a GET that needs it`);
    if (r.method === "ANY") assert.ok(r.match === "prefix" && r.thisMachineOnly, `${r.path}: a route for any method is a this-machine guard`);
    if (r.path.startsWith("/api/term")) assert.ok(r.thisMachineOnly, `${r.path}: the terminal is for this machine only`);
  }
  // Only these answer without the key: the page and its files, the sign-in, Google's way back, the tour.
  assert.deepEqual(fixture.filter((r) => r.public && r.match !== "segment").map((r) => `${r.method} ${r.path}`),
    ["GET /", "POST /api/login", "GET /assets/", "GET /oauth/google", "GET /splash"]);
});
