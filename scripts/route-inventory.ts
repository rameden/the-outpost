// Every route mission control answers, read out of its route table: its method, its path, how the
// path is matched, whether it needs the camp's key, whether the key may ride in the address
// (?t=), and whether the handler asks if the request came from this machine.
//
//   npx tsx scripts/route-inventory.ts            print the routes as JSON
//   npx tsx scripts/route-inventory.ts --write    save them to tests/fixtures/routes.json
//
// The routes are a table (src/routes/table.ts, put together from src/routes/*.routes.ts), and
// this describes each line of it. tests/server/route-inventory.test.ts checks the fixture
// against what the table says today. (Before the table, the same list was read out of the
// request handler's chain of `if`s in src/server.ts; the fixture is the one that reading made.)

import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
export const FIXTURE = join(ROOT, "tests", "fixtures", "routes.json");

export type Method = "GET" | "POST" | "ANY";
// exact: the address is the path. prefix: it starts with it. segment: the page's own
// addresses, matched by their first part (/c, /c/<id>…: isAppPath in src/services/outposts/ui-files.service.ts).
export type Match = "exact" | "prefix" | "segment";
export interface Route {
  method: Method;
  path: string;
  match: Match;
  public: boolean; // answered before the key is asked for
  keyInAddress: boolean; // a GET that takes the key as ?t=
  thisMachineOnly: boolean; // the handler (or a guard over it) asks fromHere(req)
  byLink?: true; // let in by a one-time link, not the key (only said of a route that is)
  byProof?: true; // a tool here may ask it with a proof of the key, answered sealed (only said of a route that may)
}

// A route as src/routes/router.ts holds it: only what's read here, so this file loads nothing of the server's.
export interface TableRoute { method: Method; path: string; match?: Match; public?: boolean; keyInAddress?: boolean; localOnly?: boolean; byLink?: unknown; byProof?: boolean; handler?: unknown }

// The route table, described as the list's Routes. A route is for this machine only when it says
// so (localOnly) or when its handler asks fromHere(req) itself; `source` is how a handler's text
// is read. A guard, which has no
// handler, is listed by the prefix it covers.
export function describeRoutes(table: TableRoute[], source: (handler: unknown) => string = String): Route[] {
  const routes: Route[] = [];
  for (const r of table) {
    const match = r.match ?? "exact";
    if (!r.handler) { if (match === "prefix") routes.push({ method: r.method, path: r.path, match, public: false, keyInAddress: false, thisMachineOnly: true }); continue; }
    routes.push({ method: r.method, path: r.path, match, public: !!r.public, keyInAddress: !!r.keyInAddress, thisMachineOnly: !!r.localOnly || /fromHere\(req\)/.test(source(r.handler)), ...(r.byLink ? { byLink: true as const } : {}), ...(r.byProof ? { byProof: true as const } : {}) });
  }
  return routes;
}

// The table itself. Loading it loads the server's modules, which fix the camp's folder as they
// load (and make its key): so it's loaded from a folder of its own, never from this checkout.
// A test that has entered its sandbox is already in one.
export async function loadTable(): Promise<TableRoute[]> {
  if (resolve(process.cwd()) === ROOT) process.chdir(mkdtempSync(join(tmpdir(), "outpost-routes-")));
  return (await import("../src/routes/table.ts")).ROUTES;
}

const order = (a: Route, b: Route) => (a.path < b.path ? -1 : a.path > b.path ? 1 : a.method < b.method ? -1 : a.method > b.method ? 1 : a.match < b.match ? -1 : a.match > b.match ? 1 : 0);

export function sortRoutes(routes: Route[]): Route[] {
  return [...routes].sort(order);
}

// The fixture's own layout: one route to a line, so a change shows as the lines it changes.
export function formatRoutes(routes: Route[]): string {
  return `[\n${sortRoutes(routes).map((r) => `  ${JSON.stringify(r)}`).join(",\n")}\n]\n`;
}

export async function readRoutes(): Promise<Route[]> {
  return sortRoutes(describeRoutes(await loadTable()));
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const text = formatRoutes(await readRoutes());
  if (process.argv.includes("--write")) { writeFileSync(FIXTURE, text); console.log(`Saved ${JSON.parse(text).length} routes to ${FIXTURE}`); }
  else process.stdout.write(text);
  process.exit(0); // the server's modules keep the terminal open
}
