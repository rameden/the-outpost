// Every route mission control answers, kept in tests/fixtures/routes.json: a route added, taken
// away, moved in front of the key, or changed in what it asks of the request shows up here as a
// difference from that list. The routes are read out of the route table (src/routes/table.ts,
// by scripts/route-inventory.ts). The list itself was made when they were still a chain of ifs
// in src/server.ts and has not changed since: that's how the move to a table shows it changed nothing.
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { enterSandbox } from "../helpers/sandbox.ts";
import { FIXTURE, formatRoutes, readRoutes, sortRoutes, type Route } from "../../scripts/route-inventory.ts";

enterSandbox("route-inventory"); // the table loads the server's modules: in a folder of its own
const fixture = JSON.parse(readFileSync(FIXTURE, "utf8")) as Route[];
const actual: Route[] = await readRoutes();
const { rl } = await import("../../src/tools/tools.tool.ts");
after(() => rl.close());

test("the routes the server answers are the ones on the list", () => {
  assert.deepEqual(sortRoutes(actual), fixture, "regenerate with `npx tsx scripts/route-inventory.ts --write` only if the change is meant");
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
    if (r.path.startsWith("/api/browser")) assert.ok(r.thisMachineOnly, `${r.path}: the in-app browser is for this machine only`);
  }
  // One route is let in by a one-time link in place of the key: the inbox a bug report is sent to
  // (src/routes/inbox.routes.ts). It's nothing else at once, and nothing under the browser's own routes.
  assert.deepEqual(fixture.filter((r) => r.byLink).map((r) => `${r.method} ${r.path} ${r.match}`), ["POST /api/report-inbox exact"]);
  for (const r of fixture.filter((x) => x.byLink)) assert.ok(!r.public && !r.keyInAddress && !r.thisMachineOnly, `${r.path}: let in by a link and by nothing else`);
  // One route may be asked with a proof of the key in place of the key, its answer sealed: the
  // sign-in link npm run outpost -- link and the star chart ask for (src/utils/keyedask.ts).
  assert.deepEqual(fixture.filter((r) => r.byProof).map((r) => `${r.method} ${r.path} ${r.match}`), ["POST /api/login/link exact"]);
  // Only these answer without the key: the page's own addresses (a GET under each, the only routes
  // that match a segment), the page and its files, the sign-in, an HTML file shown in the file
  // viewer's frame (let in by a name held for the address that asked, src/services/projects/pagepreview.service.ts),
  // Google's way back and an MCP server's, the Tour, the Films page, their films, fonts and screenshots, and the Parts Catalog.
  for (const r of fixture.filter((x) => x.match === "segment")) assert.ok(r.method === "GET" && r.public && !r.keyInAddress && !r.thisMachineOnly && !r.byLink, `${r.path}: a segment route is one of the page's own addresses`);
  assert.deepEqual(fixture.filter((r) => r.public && r.match !== "segment").map((r) => `${r.method} ${r.path}`),
    ["GET /", "POST /api/login", "GET /api/preview/", "GET /assets/", "GET /films", "GET /films/", "GET /fonts/", "GET /oauth/google", "GET /oauth/mcp", "GET /parts", "GET /shots/", "GET /splash"]);
});
