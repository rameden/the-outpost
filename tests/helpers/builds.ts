// A made-up checkout whose "build" writes a few files, for the tests of what's built from the code
// and how a new build takes its place (builds.service.ts, scripts/outpost.ts prepareBuilds).
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { build, type Part } from "../../src/services/outposts/builds.service.ts";

const LONG_AGO = new Date(Date.now() - 3_600_000);

export function world() {
  const root = mkdtempSync(join(tmpdir(), "outpost-builds-"));
  const put = (file: string, text: string) => {
    mkdirSync(dirname(join(root, file)), { recursive: true });
    writeFileSync(join(root, file), text);
    utimesSync(join(root, file), LONG_AGO, LONG_AGO); // written before any build here began
  };
  const read = (file: string) => readFileSync(join(root, file), "utf8");
  put("package-lock.json", "{}");
  put("node_modules/.package-lock.json", "{}");
  put("ui/src/main.tsx", "one");
  put("src/shared/words.ts", "hello");
  put("src/server.ts", "server one");
  // A page of the two pages and one script named after the source, as Vite names them by what's in them.
  const page = async (out: string) => {
    const name = `main-${read("ui/src/main.tsx")}-${read("src/shared/words.ts")}.js`;
    mkdirSync(join(out, "assets"));
    writeFileSync(join(out, "assets", name), name);
    for (const f of ["index.html", "hub.html"]) writeFileSync(join(out, f), `assets/${name}`);
    return [join(root, "ui/src/main.tsx"), join(root, "src/shared/words.ts")];
  };
  const server = async (out: string) => { writeFileSync(join(out, "server.js"), read("src/server.ts")); return ["src/server.ts"]; };
  const make = (part: Part, o: { next?: boolean; ifStale?: boolean; commit?: string; make?: (out: string) => Promise<Iterable<string>> } = {}) =>
    build(root, part, { next: false, ifStale: false, commit: "abc1234", make: part === "page" ? page : server, ...o });
  // The page that would be served, and whether what it names is there.
  const served = () => { const names = read("ui/dist/index.html"); assert.ok(existsSync(join(root, "ui/dist", names)), `${names} is there`); return names; };
  return { root, put, read, page, make, served, assets: () => readdirSync(join(root, "ui/dist/assets")).sort() };
}
