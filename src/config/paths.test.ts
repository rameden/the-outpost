import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join, relative, resolve, sep } from "node:path";
import { CAMP_FILES, CODE_ROOT, agentDir, campDir, campFile, campOf, outpostDir, outpostPath, outputsDir, projectsDir, sessionsDir, skillsDir } from "./paths.ts";

test("camp paths are relative to the outpost's folder, with forward slashes", () => {
  assert.equal(campDir(), "camp");
  assert.equal(campDir("runs", "abc"), "camp/runs/abc");
  assert.equal(campFile("settings.json"), "camp/settings.json");
  assert.equal(agentDir("scout"), "camp/agents/scout");
  assert.equal(outputsDir("scout"), "camp/agents/scout/outputs");
  assert.equal(sessionsDir("scout"), "camp/agents/scout/sessions");
  assert.equal(projectsDir(), "camp/projects");
  assert.equal(projectsDir("p1"), "camp/projects/p1");
  assert.equal(skillsDir("shared", "x"), "skills/shared/x");
});

test("the outpost's folder is the working folder, read when asked", () => {
  assert.equal(outpostDir(), process.cwd());
  assert.equal(outpostPath(campFile("feed.jsonl")), resolve("camp", "feed.jsonl"));
  assert.equal(campOf("/elsewhere", "crew.json"), join("/elsewhere", "camp", "crew.json"));
});

test("each record file is listed once", () => {
  assert.equal(new Set(CAMP_FILES).size, CAMP_FILES.length);
});

// A camp path written out by hand ("camp/…", join("camp", …)) would be one more place that decides
// where a file lives. They're built in paths.ts instead, so a file's home can change in one place.
// Lines that only mention camp/ (comments, the crew's prose) are fine; so are these:
const ALLOWED: Record<string, string> = {
  "src/config/paths.ts": "where they're built",
  "src/services/projects/repos.service.ts": "camp/<task> is a git branch name, not a path",
  "src/services/jobs/trigger-work.service.ts": "camp/<ticket> is a git branch name, not a path",
};
const HAND_BUILT = [/["'`]camp\//, /\b(?:join|resolve)\([^)]*["']camp["']/, /mkdirSync\(\s*["']camp["']/];

test("nothing in src/ builds a camp path by hand", () => {
  const src = join(CODE_ROOT, "src");
  const files: string[] = [];
  const walk = (dir: string) => {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      const p = join(dir, e.name);
      if (e.isDirectory()) walk(p);
      else if (/\.tsx?$/.test(e.name) && !/\.test\.tsx?$/.test(e.name)) files.push(p);
    }
  };
  walk(src);
  const found: string[] = [];
  for (const file of files) {
    const rel = relative(CODE_ROOT, file).split(sep).join("/");
    if (ALLOWED[rel]) continue;
    readFileSync(file, "utf8").split("\n").forEach((line, i) => {
      if (/^\s*(\/\/|\*)/.test(line)) return;
      if (HAND_BUILT.some((re) => re.test(line))) found.push(`${rel}:${i + 1}: ${line.trim().slice(0, 120)}`);
    });
  }
  assert.deepEqual(found, [], "build these with src/config/paths.ts (campDir, campFile, outputsDir…)");
});
