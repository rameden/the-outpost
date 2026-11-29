// Every route mission control answers, read out of src/server.ts: its method, its path, how the
// path is matched, whether it needs the camp's key, whether the key may ride in the address
// (?t=), and whether the handler asks if the request came from this machine.
//
//   npx tsx scripts/route-inventory.ts            print the routes as JSON
//   npx tsx scripts/route-inventory.ts --write    save them to tests/fixtures/routes.json
//
// The server's request handler is one long chain of `if`s at one indentation. This reads that
// chain, statement by statement, and knows the shapes it uses: two or more paths in one
// condition, a prefix group with its own `if`s inside (/api/tree, /api/voice/, /api/providers/,
// /api/memory/), a guard that covers a prefix without answering itself (/api/term/), the
// page's own addresses (isAppPath), and a path named by a constant from another file. A shape
// it doesn't know is an error, not a route left out. tests/server/route-inventory.test.ts checks the
// fixture against what this reads today; once the routes are a table, that test compares the
// table with the same fixture instead.

import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
export const FIXTURE = join(ROOT, "tests", "fixtures", "routes.json");

export type Method = "GET" | "POST" | "ANY";
// exact: url.pathname === path. prefix: url.pathname.startsWith(path). segment: the page's own
// addresses, matched by their first part (/c, /c/<id>…: isAppPath in src/services/outposts/ui-files.service.ts).
export type Match = "exact" | "prefix" | "segment";
export interface Route {
  method: Method;
  path: string;
  match: Match;
  public: boolean; // answered before the key is asked for
  keyInAddress: boolean; // a GET that takes the key as ?t= (KEY_IN_ADDRESS)
  thisMachineOnly: boolean; // the handler (or a guard over it) asks fromHere(req)
}

// A route as src/routes/router.ts holds it: only what's read here, so this file loads nothing of the server's.
export interface TableRoute { method: Method; path: string; match?: Match; public?: boolean; keyInAddress?: boolean; localOnly?: boolean; handler?: unknown }

// The route table, described as the list's Routes. A route is for this machine only when it says
// so (localOnly) or when its handler asks fromHere(req) itself; `source` is how a handler's text
// is read (the Windows test passes one that gives it CRLF line ends). A guard, which has no
// handler, is listed by the prefix it covers.
export function describeRoutes(table: TableRoute[], source: (handler: unknown) => string = String): Route[] {
  const routes: Route[] = [];
  for (const r of table) {
    const match = r.match ?? "exact";
    if (!r.handler) { if (match === "prefix") routes.push({ method: r.method, path: r.path, match, public: false, keyInAddress: false, thisMachineOnly: true }); continue; }
    routes.push({ method: r.method, path: r.path, match, public: !!r.public, keyInAddress: !!r.keyInAddress, thisMachineOnly: !!r.localOnly || /fromHere\(req\)/.test(source(r.handler)) });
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

const INDENT = "    "; // the chain's statements, inside createServer's try
const order = (a: Route, b: Route) => (a.path < b.path ? -1 : a.path > b.path ? 1 : a.method < b.method ? -1 : a.method > b.method ? 1 : a.match < b.match ? -1 : a.match > b.match ? 1 : 0);

export function sortRoutes(routes: Route[]): Route[] {
  return [...routes].sort(order);
}

// The fixture's own layout: one route to a line, so a change shows as the lines it changes.
export function formatRoutes(routes: Route[]): string {
  return `[\n${sortRoutes(routes).map((r) => `  ${JSON.stringify(r)}`).join(",\n")}\n]\n`;
}

const readSrc = (file: string) => readFileSync(join(ROOT, "src", file), "utf8");

// A path named by a constant (GCAL_CALLBACK): followed through server.ts's import to the string
// the other file exports.
function constant(name: string, server: string, read: (file: string) => string): string {
  const imp = [...server.matchAll(/^import \{([^}]*)\} from "\.\/([\w./-]+)\.js";/gm)]
    .map((m) => ({ names: m[1].split(",").map((s) => s.trim()), file: `${m[2]}.ts` }))
    .find((i) => i.names.some((n) => n === name || n.endsWith(` as ${name}`)));
  if (!imp) throw new Error(`route-inventory: can't find where ${name} comes from`);
  const original = imp.names.find((n) => n === name || n.endsWith(` as ${name}`))!.split(" as ")[0];
  const m = read(imp.file).match(new RegExp(`export const ${original} = "([^"]+)"`));
  if (!m) throw new Error(`route-inventory: ${imp.file} doesn't export ${original} as a string`);
  return m[1];
}

// The pages of the app (APP_PATHS in src/services/outposts/ui-files.service.ts), each one a first part of the address.
function appPaths(read: (file: string) => string): string[] {
  const m = read("services/outposts/ui-files.service.ts").match(/export const APP_PATHS = \[([^\]]*)\]/);
  if (!m) throw new Error("route-inventory: APP_PATHS isn't in src/services/outposts/ui-files.service.ts");
  return [...m[1].matchAll(/"([^"]+)"/g)].map((x) => `/${x[1]}`);
}

// The condition of an `if (` that starts at `from` in line: what's between its parentheses.
function condition(line: string, from: number): { cond: string; end: number } {
  let depth = 0;
  for (let i = from; i < line.length; i++) {
    if (line[i] === "(") depth++;
    else if (line[i] === ")" && --depth === 0) return { cond: line.slice(from + 1, i), end: i + 1 };
  }
  throw new Error(`route-inventory: an if's condition runs past its line: ${line.trim()}`);
}

export function extractRoutes(server: string, read: (file: string) => string = readSrc): Route[] {
  // A Windows checkout may hold the file with CRLF line ends: read here as LF, whoever passes it in.
  const lines = server.replace(/\r\n/g, "\n").split("\n");
  const start = lines.findIndex((l) => /^const server = http\.createServer\(async \(req, res\) => \{$/.test(l));
  if (start < 0) throw new Error("route-inventory: no http.createServer handler in server.ts");
  const end = lines.findIndex((l, i) => i > start && l === "});");
  const body = lines.slice(start + 1, end);

  const keySet = server.match(/const KEY_IN_ADDRESS = new Set(?:<string>)?\(\[([^\]]*)\]\)/);
  if (!keySet) throw new Error("route-inventory: KEY_IN_ADDRESS isn't a Set literal");
  const inAddress = new Set([...keySet[1].matchAll(/"([^"]+)"/g)].map((m) => m[1]));
  if (!body.some((l) => l.includes('req.method === "GET" && KEY_IN_ADDRESS.has(url.pathname)'))) throw new Error("route-inventory: the key-in-address check has changed shape");

  const routes: Route[] = [];
  const guards: { exact: string[]; prefix: string[] }[] = [];
  let gated = false, postOnly = false;

  for (let i = 0; i < body.length; i++) {
    const line = body[i];
    if (!line.startsWith(`${INDENT}if (`)) continue;
    if (/^ {4}if \(!authed\) return send\(res, 401/.test(line)) { gated = true; continue; }
    if (/^ {4}if \(req\.method !== "POST"\) return send\(res, 404/.test(line)) { postOnly = true; continue; }

    const { cond, end: after } = condition(line, INDENT.length + 3);
    // The block: this line, or to the closing brace at the chain's indentation.
    const opens = line.slice(after).trim() === "{";
    let last = i;
    if (opens) { while (!body[++last].startsWith(`${INDENT}}`)) { /* to the block's end */ } }
    const block = body.slice(i, last + 1).join("\n");
    const inner = body.slice(i + 1, last + 1).join("\n");
    i = last;

    const methods = [...cond.matchAll(/req\.method === "(\w+)"/g)].map((m) => m[1]);
    if (methods.length > 1 || /req\.method !==/.test(cond)) throw new Error(`route-inventory: a condition it can't read the method of: ${cond}`);
    const method = (methods[0] ?? (postOnly ? "POST" : "ANY")) as Method;
    if (method !== "GET" && method !== "POST" && method !== "ANY") throw new Error(`route-inventory: method ${method}`);
    if (postOnly && method !== "POST") throw new Error(`route-inventory: a ${method} route after the POST-only line: ${cond}`);

    const exact = [...cond.matchAll(/url\.pathname === (?:"([^"]+)"|([A-Z][A-Z0-9_]*))/g)].map((m) => m[1] ?? constant(m[2], server, read));
    const prefix = [...cond.matchAll(/url\.pathname\.startsWith\("([^"]+)"\)/g)].map((m) => m[1]);
    const segment = /isAppPath\(url\.pathname\)/.test(cond) ? appPaths(read) : [];
    if (!exact.length && !prefix.length && !segment.length) {
      if (/pathname/.test(cond)) throw new Error(`route-inventory: a path test it can't read: ${cond}`);
      continue; // not a route (no such statement today)
    }
    // Inside a prefix group, its own routes; anywhere else, a path tested inside the block must be one of the condition's.
    const within = [...inner.matchAll(/url\.pathname === "([^"]+)"/g)].map((m) => m[1]);
    if (!prefix.length && within.some((p) => !exact.includes(p))) throw new Error(`route-inventory: a block that answers a path its condition doesn't name: ${cond}`);
    if (prefix.length && within.some((p) => !prefix.some((x) => p.startsWith(x)))) throw new Error(`route-inventory: a prefix group with a path outside it: ${cond}`);

    const here = /fromHere\(req\)/.test(block);
    // A guard: no method, before the GETs and POSTs it covers, and no answer of its own but a refusal.
    if (method === "ANY") {
      if (!here || /send\(res, 2\d\d/.test(block)) throw new Error(`route-inventory: a block for any method that isn't a this-machine guard: ${cond}`);
      guards.push({ exact, prefix });
      for (const p of prefix) routes.push({ method, path: p, match: "prefix", public: !gated, keyInAddress: false, thisMachineOnly: true });
      continue;
    }
    const add = (path: string, match: Match) => routes.push({ method, path, match, public: !gated, keyInAddress: method === "GET" && match === "exact" && inAddress.has(path), thisMachineOnly: here });
    for (const p of exact) add(p, "exact");
    for (const p of prefix) add(p, "prefix");
    for (const p of segment) add(p, "segment");
    for (const p of new Set(within)) if (!exact.includes(p)) add(p, "exact");
  }

  // What a guard covers asks fromHere too, wherever its own handler is.
  for (const r of routes) {
    if (guards.some((g) => g.exact.includes(r.path) || g.prefix.some((p) => r.path.startsWith(p)))) r.thisMachineOnly = true;
  }
  const seen = new Set<string>();
  for (const r of routes) {
    const k = `${r.method} ${r.path} ${r.match}`;
    if (seen.has(k)) throw new Error(`route-inventory: ${k} is answered twice`);
    seen.add(k);
  }
  for (const p of inAddress) if (!routes.some((r) => r.keyInAddress && r.path === p)) throw new Error(`route-inventory: ${p} takes the key in the address but isn't a GET route`);
  return sortRoutes(routes);
}

// While the routes move: the table's, and what is still in the chain.
export async function readRoutes(): Promise<Route[]> {
  return sortRoutes([...describeRoutes(await loadTable()), ...extractRoutes(readSrc("server.ts"))]);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const text = formatRoutes(await readRoutes());
  if (process.argv.includes("--write")) { writeFileSync(FIXTURE, text); console.log(`Saved ${JSON.parse(text).length} routes to ${FIXTURE}`); }
  else process.stdout.write(text);
  process.exit(0); // the server's modules keep the terminal open
}
