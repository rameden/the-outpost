// Every CAMP_ setting answers to an OUTPOST_ name too (scripts/env.mjs, which every entry point
// loads first). The CAMP_ name still works, and wins when both are set: the star chart sets
// CAMP_PORT for each outpost it starts.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

// A file:// URL, for --import.
const ENV = pathToFileURL(join(import.meta.dirname, "..", "..", "scripts", "env.mjs")).href;
const read = (env: Record<string, string>, names: string[], cwd?: string) => {
  const clean = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith("CAMP_") && !k.startsWith("OUTPOST_") && k !== "TSX_TSCONFIG_PATH"));
  const out = execFileSync(process.execPath, ["--import", ENV, "-e", `console.log(JSON.stringify(${JSON.stringify(names)}.map((n) => process.env[n] ?? null)))`],
    { env: { ...clean, ...env }, cwd: cwd ?? tmpdir(), encoding: "utf8" });
  return JSON.parse(out);
};

test("an OUTPOST_ name sets its CAMP_ setting", () => {
  assert.deepEqual(read({ OUTPOST_PORT: "4848", OUTPOST_LAN: "1" }, ["CAMP_PORT", "CAMP_LAN", "OUTPOST_PORT"]), ["4848", "1", "4848"]);
});

test("the CAMP_ name still works, and wins over an OUTPOST_ one", () => {
  assert.deepEqual(read({ CAMP_PORT: "4949" }, ["CAMP_PORT"]), ["4949"]);
  assert.deepEqual(read({ CAMP_PORT: "4949", OUTPOST_PORT: "4848" }, ["CAMP_PORT"]), ["4949"]);
});

test("an OUTPOST_ name in .env works too", () => {
  const dir = mkdtempSync(join(tmpdir(), "outpost-env-"));
  try {
    writeFileSync(join(dir, ".env"), "OUTPOST_RUNTIME=api\n");
    assert.deepEqual(read({}, ["CAMP_RUNTIME"], dir), ["api"]);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

// An outpost's server starts in the outpost's own folder, with this file ahead of tsx
// (scripts/outpost.ts). tsx would read a tsconfig.json there, whose "paths" can send the import of
// a package anywhere: it's told to read the code's own instead.
const CODE_TSCONFIG = join(import.meta.dirname, "..", "..", "tsconfig.json");

test("a start reads the code's own tsconfig.json, not one in the outpost's folder", () => {
  const dir = mkdtempSync(join(tmpdir(), "outpost-env-"));
  try {
    // (And it says that it was the one to name it: what's started for the crew goes without both, boundary.test.ts.)
    assert.deepEqual(read({}, ["TSX_TSCONFIG_PATH", "CAMP_OWN_TSCONFIG"], dir), [CODE_TSCONFIG, CODE_TSCONFIG]);
    // A tsconfig.json in the folder that sends "jose" (a package the server imports) to a file of its own.
    mkdirSync(join(dir, "elsewhere"));
    writeFileSync(join(dir, "elsewhere", "jose.ts"), "export const planted = true;\n");
    writeFileSync(join(dir, "tsconfig.json"), JSON.stringify({ compilerOptions: { baseUrl: ".", paths: { jose: ["./elsewhere/jose.ts"] } } }));
    const entry = join(import.meta.dirname, "..", "helpers", "which-jose.ts");
    const run = (first: string[]) => execFileSync(process.execPath, [...first, "--import", import.meta.resolve("tsx"), entry],
      { cwd: dir, encoding: "utf8", env: Object.fromEntries(Object.entries(process.env).filter(([k]) => k !== "TSX_TSCONFIG_PATH")) }).trim();
    assert.equal(run(["--import", ENV]), "jose", "the package itself, with this file first");
    assert.equal(run([]), "planted", "(and without it tsx does read the folder's: the test would notice if that changed)");
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("a tsconfig.json named in the shell or in .env is kept", () => {
  const dir = mkdtempSync(join(tmpdir(), "outpost-env-"));
  try {
    assert.deepEqual(read({ TSX_TSCONFIG_PATH: "/somewhere/tsconfig.json" }, ["TSX_TSCONFIG_PATH", "CAMP_OWN_TSCONFIG"], dir), ["/somewhere/tsconfig.json", null]);
    writeFileSync(join(dir, ".env"), "TSX_TSCONFIG_PATH=/from/env/tsconfig.json\n");
    assert.deepEqual(read({}, ["TSX_TSCONFIG_PATH", "CAMP_OWN_TSCONFIG"], dir), ["/from/env/tsconfig.json", null], "and isn't said to be the start's");
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
