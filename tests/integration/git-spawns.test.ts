// Every git the camp starts takes its environment from utils/gitsafe.ts (by way of gitSafeEnv and
// the like), so nothing a repository's own config names runs outside the sandbox. This reads the
// source to hold the code to it: a new place that starts git with no environment of its own, or
// in a file that never asks for the safe one, fails here. So does one that could wait for ever: each
// goes through utils/gitrun.ts, which ends one that hangs, or says its own time limit.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { REPO } from "../helpers/sandbox.ts";

const SAFE = /\b(gitSafe|gitSafeFor|gitSafeEnv|gitEnvFor|campGitEnv|campGitEnvFor)\(/;
const STARTS = /\b(execFile|execFileSync|spawn|spawnSync|run)\(\s*"git"/g;
// (repomap streams blobs out of one git for as long as it says something: BLOBS_QUIET_MS is its limit.)
// The camp's runner (utils/gitrun.ts), which has a time limit for every call.
const RUNNER = /(?<!function )\b(runGit|runGitSync)\(/g;
// These take the environment from whoever calls them, checked below.
const HANDED = new Set(["src/utils/gitrun.ts", "src/utils/gitsafe.ts"]);
// These start every command through a `run` of their own, which gives git the safe environment.
const OWN_RUN = new Set(["src/services/outposts/update.service.ts", "desktop/panel/main.ts"]);

function sources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = join(dir, e.name);
    if (e.isDirectory()) return e.name === "node_modules" || e.name === "dist" ? [] : sources(p);
    return /\.(ts|mjs)$/.test(e.name) && !/\.test\.ts$/.test(e.name) ? [p] : [];
  });
}
// The call that starts at `from` (the name before its opening bracket), to its closing bracket.
function callAt(text: string, from: number): string {
  let depth = 0, quote = "";
  for (let i = text.indexOf("(", from); i < text.length; i++) {
    const c = text[i];
    if (quote) { if (c === "\\") i++; else if (c === quote) quote = ""; continue; }
    if (c === '"' || c === "'" || c === "`") quote = c;
    else if (c === "(") depth++;
    else if (c === ")" && --depth === 0) return text.slice(from, i + 1);
  }
  return text.slice(from);
}

test("every git the camp starts is given the safe environment", () => {
  const found: string[] = [];
  for (const file of ["src", "scripts", "desktop"].flatMap((d) => sources(join(REPO, d)))) {
    const text = readFileSync(file, "utf8"), name = relative(REPO, file);
    for (const m of text.matchAll(STARTS)) {
      const call = callAt(text, m.index!);
      const line = text.slice(0, m.index!).split("\n").length;
      found.push(name);
      if (OWN_RUN.has(name) && m[1] === "run") assert.match(text, /if \(cmd === "git"\) \{\s*(void|const r = await) runGit\(/, `${name}: its run() hands git to the runner`);
      else assert.match(call, /\benv\b/, `${name}:${line} starts git with no environment of its own`);
      if (!OWN_RUN.has(name) && !HANDED.has(name) && !/\bBLOBS_QUIET_MS\b/.test(text)) assert.match(call, /\btimeout\b/, `${name}:${line} starts git with no time limit`);
      if (!HANDED.has(name)) assert.match(text, SAFE, `${name}:${line} starts git, and nothing in the file asks for the safe environment (utils/gitsafe.ts)`);
    }
  }
  const ran: string[] = [];
  for (const file of ["src", "scripts", "desktop"].flatMap((d) => sources(join(REPO, d)))) {
    const text = readFileSync(file, "utf8"), name = relative(REPO, file);
    if (HANDED.has(name)) continue;
    for (const m of text.matchAll(RUNNER)) {
      const line = text.slice(0, m.index!).split("\n").length;
      ran.push(name);
      assert.match(callAt(text, m.index!), /\benv\b|, ask\)/, `${name}:${line} starts git with no environment of its own`);
      assert.match(text, SAFE, `${name}:${line} starts git, and nothing in the file asks for the safe environment (utils/gitsafe.ts)`);
    }
  }
  assert.ok(found.length > 8 && ran.includes("src/tools/git.tool.ts") && ran.includes("src/services/run/checkpoints.service.ts"), "the search still finds them");
  // gitRunner's callers say which environment: the camp's safe one.
  for (const file of sources(join(REPO, "src"))) {
    const text = readFileSync(file, "utf8");
    for (const m of text.matchAll(/\bgitRunner\(\{/g)) assert.match(callAt(text, m.index!), /campGitEnv(For)?\(/, relative(REPO, file));
  }
});
