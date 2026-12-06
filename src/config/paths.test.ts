// Finding the code's own folder: the nearest folder with package.json, however deep the file
// that asks sits (src/, src/config/, a later src/services/…, or dist/ once the server is bundled).
// And the outpost's side: camp paths, and that src/ builds none by hand.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { CAMP_FILES, CODE_ROOT, agentDir, campDir, campFile, campOf, findCodeRoot, outpostDir, outpostPath, outputsDir, projectsDir, sessionsDir, skillsDir } from "./paths.ts";
import { SPLASH_FILE, UI_DIST } from "../services/outposts/ui-files.service.ts";

// A stand-in checkout: package.json at the top, with src/services/x and dist/ below it.
function checkout(): string {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "outpost-paths-")));
  writeFileSync(join(root, "package.json"), "{}");
  mkdirSync(join(root, "src", "services", "x"), { recursive: true });
  mkdirSync(join(root, "dist"));
  return root;
}

test("the code root is found from the bundle's depth (dist/) and from a nested source folder", () => {
  const root = checkout();
  assert.equal(findCodeRoot(join(root, "dist")), root);
  assert.equal(findCodeRoot(join(root, "src", "services", "x")), root);
  assert.equal(findCodeRoot(join(root, "src", "services")), root);
  assert.equal(findCodeRoot(join(root, "src")), root);
  assert.equal(findCodeRoot(root), root);
});

test("the nearest package.json wins", () => {
  const root = checkout();
  writeFileSync(join(root, "src", "services", "package.json"), "{}");
  assert.equal(findCodeRoot(join(root, "src", "services", "x")), join(root, "src", "services"));
  assert.equal(findCodeRoot(join(root, "dist")), root);
});

test("this checkout's code root is the repo the code is in, and ui/dist and the tour hang off it", () => {
  const repo = resolve(fileURLToPath(new URL("../..", import.meta.url)));
  assert.equal(CODE_ROOT, repo);
  assert.equal(UI_DIST, join(repo, "ui", "dist"));
  assert.equal(SPLASH_FILE, join(repo, "docs", "index.html"));
});

// ---------- The outpost's side ----------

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
