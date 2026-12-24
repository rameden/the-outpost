// What the real builds of the page and the server say they were built from (scripts/ui-build.ts,
// scripts/server-build.ts), which is what a build is taken for stale by. The lists are the build
// tools' own, so a folder the page comes to import from is counted without anyone saying so: held
// here to a second reading of the same imports, by esbuild for the page's and by hand for a small
// page that has one of each kind.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import * as esbuild from "esbuild";
import { build as vite } from "vite";
import { buildInto as buildPage, filesRead } from "../../scripts/ui-build.ts";
import { buildInto as buildServer } from "../../scripts/server-build.ts";
import { sourcesOf } from "../../src/services/outposts/builds.service.ts";
import { headNow, updater } from "../../src/services/outposts/update.service.ts";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));
const temp = () => realpathSync(mkdtempSync(join(tmpdir(), "outpost-built-from-")));

// Every file of the checkout reached from these by an import, as esbuild reads them.
async function reached(...entries: string[]): Promise<string[]> {
  const { metafile } = await esbuild.build({
    absWorkingDir: ROOT, entryPoints: entries, bundle: true, write: false, outdir: "nowhere", metafile: true, packages: "external",
    format: "esm", jsx: "automatic", logLevel: "silent", treeShaking: false,
    loader: { ".woff2": "empty", ".png": "empty", ".svg": "empty", ".jpg": "empty", ".webp": "empty", ".mp3": "empty" },
    external: ["virtual:*"],
    plugins: [{ name: "vite's ?url and ?raw", setup: (b) => { b.onLoad({ filter: /.*/ }, (a) => (a.suffix ? { contents: "export default ''" } : null)); } }],
  });
  return [...new Set(Object.keys(metafile.inputs).map((f) => f.replace(/\?.*$/, "")))].filter((f) => !f.includes("node_modules")).sort();
}

test("every file the page imports, from whatever folder, is counted in its build", async () => {
  const counted = new Set(sourcesOf(ROOT, await buildPage(temp(), { logLevel: "silent", build: { minify: false, sourcemap: false, reportCompressedSize: false } })));
  const imports = await reached("ui/src/main.tsx", "ui/src/hub/main.tsx");
  assert.ok(imports.some((f) => f.startsWith("src/shared/")), "the page does import from outside ui/");
  assert.deepEqual(imports.filter((f) => !counted.has(f)), []);
  for (const f of ["ui/index.html", "ui/hub.html", "ui/vite.config.ts", "scripts/ui-build.ts", "ui/tsconfig.json"]) assert.ok(counted.has(f), f);
  const fonts = readdirSync(join(ROOT, "ui/src/styles/fonts")).filter((f) => f.endsWith(".woff2"));
  assert.ok(fonts.length && fonts.every((f) => counted.has(`ui/src/styles/fonts/${f}`)), "the fonts its stylesheet names");
});

test("every file the server imports, and what's copied beside it, is counted in its build", async () => {
  const counted = new Set(sourcesOf(ROOT, await buildServer(temp())));
  assert.deepEqual((await reached("src/server.ts")).filter((f) => !counted.has(f)), []);
  for (const f of ["scripts/server-build.ts", "src/services/memory/embedder.worker.mjs", "src/services/integrations/listenmachine.helper.mjs", "src/services/code/queries/typescript-tags.scm"]) assert.ok(counted.has(f), f);
});

test("a page's build counts each kind of file it can take in", async () => {
  const root = temp();
  const put = (file: string, text: string) => { mkdirSync(dirname(join(root, file)), { recursive: true }); writeFileSync(join(root, file), text); };
  put("ui/index.html", `<script type="module" src="/src/main.ts"></script>`);
  put("ui/src/main.ts", `import "./main.css"; import { a } from "../../elsewhere/a.ts"; import raw from "../../words/raw.txt?raw"; import type { T } from "../../elsewhere/types.ts"; console.log(a, raw, import("../../later/b.ts")); export type U = T;`);
  put("ui/src/main.css", `@import "../../sheets/more.css"; body { color: red }`);
  put("sheets/more.css", `.x { background: url("../pictures/big.svg") }`);
  put("pictures/big.svg", `<svg xmlns="http://www.w3.org/2000/svg">${"<g/>".repeat(3000)}</svg>`);
  put("elsewhere/a.ts", `import { unused } from "./unused.ts"; export const a = 1; export const b = () => unused;`);
  put("elsewhere/unused.ts", `export const unused = 1;`);
  put("elsewhere/types.ts", `export type T = 1;`);
  put("later/b.ts", `export const b = 2;`);
  put("words/raw.txt", `words`);
  const read = new Set<string>();
  await vite({ root: join(root, "ui"), configFile: false, logLevel: "silent", plugins: [filesRead(read)], build: { outDir: join(root, "out") } });
  assert.deepEqual(sourcesOf(root, read), [
    "elsewhere/a.ts", "elsewhere/unused.ts", "later/b.ts", "pictures/big.svg", "sheets/more.css", "ui/index.html", "ui/src/main.css", "ui/src/main.ts", "words/raw.txt",
  ], `types alone make no difference to the page (${relative(ROOT, root)})`);
});

// The scripts as they are, run by the updater as it runs them, in a checkout of its own.
test("an update whose page or server doesn't build says which file and line, then and after", async () => {
  const top = temp(), root = join(top, "checkout"), origin = join(top, "origin.git");
  const git = (cwd: string, ...args: string[]) => execFileSync("git", ["-c", "user.name=T", "-c", "user.email=t@example.invalid", ...args], { cwd, stdio: "ignore" });
  const put = (file: string, text: string) => { mkdirSync(dirname(join(root, file)), { recursive: true }); writeFileSync(join(root, file), text); };
  for (const f of ["src", "scripts", "package.json", "package-lock.json", "tsconfig.json", "ui/tsconfig.json"]) cpSync(join(ROOT, f), join(root, f), { recursive: true });
  symlinkSync(realpathSync(join(ROOT, "node_modules")), join(root, "node_modules"));
  put(".gitignore", "node_modules\ndist\ndist.*\ncamp\n");
  put("ui/vite.config.ts", "export default { root: import.meta.dirname, build: { rolldownOptions: { input: [`${import.meta.dirname}/index.html`, `${import.meta.dirname}/hub.html`] } } };");
  for (const page of ["index", "hub"]) put(`ui/${page}.html`, `<script type="module" src="/src/${page}.ts"></script>`);
  put("ui/src/hub.ts", "export const hub = 1;\n");
  put("ui/src/index.ts", "const a = 1;\n");
  git(top, "init", "--quiet", "--bare", "-b", "main", origin);
  git(root, "init", "--quiet", "-b", "main"); git(root, "add", "-A"); git(root, "commit", "--quiet", "-m", "One");
  git(root, "remote", "add", "origin", origin); git(root, "push", "--quiet", "-u", "origin", "main");

  // What's built from the commit before, and running.
  const served = { "ui/dist/index.html": "old page", "ui/dist/hub.html": "old chart", "dist/server.js": "old server" };
  for (const [file, text] of Object.entries(served)) put(file, text);
  const broken = async (part: "page" | "server", file: string) => {
    put(file, "const a = 1;\nconst b = ;\n");
    git(root, "commit", "--quiet", "-am", "Doesn't build"); git(root, "push", "--quiet"); git(root, "reset", "--quiet", "--hard", "HEAD~1");
    const u = updater({ root, running: headNow(root), canRestart: true, work: () => [], builds: [part] });
    const said = await u.apply().then(() => "it built", (e: Error) => e.message);
    return [said.split("\n").slice(1), (await u.status()).unfinished];
  };
  assert.deepEqual(await broken("page", "ui/src/index.ts"), [
    ["ui/src/index.ts:2:11: Unexpected token"],
    "The last update didn't finish: the new page didn't build (ui/src/index.ts:2:11: Unexpected token). Update again to finish it, before Outpost restarts.",
  ]);
  assert.deepEqual(await broken("server", "src/server.ts"), [
    ['src/server.ts:2:11: Unexpected ";"'],
    'The last update didn\'t finish: the new server didn\'t build (src/server.ts:2:11: Unexpected ";"). Update again to finish it, before Outpost restarts.',
  ]);
  for (const [file, text] of Object.entries(served)) assert.equal(readFileSync(join(root, file), "utf8"), text);
  assert.deepEqual([...readdirSync(root), ...readdirSync(join(root, "ui"))].filter((f) => f.startsWith("dist.")), [], "nothing is left to be put in place");
});
