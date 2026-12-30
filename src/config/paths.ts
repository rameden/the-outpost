// Where the code lives: the checkout (Tosche Station's folder) holding package.json, src/, ui/ and docs/.
//
// It's found by walking up from this file to the nearest folder with package.json in it, so it
// doesn't matter how deep a file sits: src/config/ when run from source, dist/ once
// scripts/server-build.ts has bundled the server into dist/server.js.
//
// The code root is not the working folder. Every outpost runs this same code, but each runs in its
// own folder (src/config/outpost.ts), and that folder is process.cwd(): never use one for the other.

import { existsSync } from "node:fs";
import { dirname, join, posix, resolve } from "node:path";
import { fileURLToPath } from "node:url";

// The nearest folder at or above startDir that holds a package.json, or null when there's none.
export function findCodeRoot(startDir: string): string | null {
  let dir = resolve(startDir);
  for (;;) {
    if (existsSync(join(dir, "package.json"))) return dir;
    const up = dirname(dir);
    if (up === dir) return null;
    dir = up;
  }
}

const HERE = dirname(fileURLToPath(import.meta.url));

export const CODE_ROOT: string = findCodeRoot(HERE) ?? (() => {
  throw new Error(`Can't find the code's own folder: no package.json in ${HERE} or any folder above it.`);
})();

// ---------- The outpost's side ----------
//
// Where an outpost keeps what it makes: its folder (the working folder, process.cwd()), and in it
// camp/ (the crew's memory and outputs, settings, keys, logs and run records) and skills/. This is
// the one place those paths are built, so a file's home can be changed here and nowhere else.
//
// The paths below are relative to the outpost's folder ("camp/feed.jsonl"), as the camp has always
// kept them: that is how the crew and the page are shown them, and how records already on disk name
// each other. They're written with forward slashes. The file functions resolve them against the working folder when used.
// For a path that must be absolute, outpostPath() resolves one against the outpost's folder.
//
// The folder is read when asked, not once at start: a running outpost never changes folder, but
// tests move between outposts with process.chdir and expect each to see only its own.

export const CAMP = "camp";
export const SKILLS = "skills";

// The outpost's folder: where its server runs (never the code's own folder, unless it's Tosche Station's).
export const outpostDir = (): string => process.cwd();
// An absolute path inside the outpost's folder.
export const outpostPath = (...parts: string[]): string => resolve(outpostDir(), ...parts);

// camp/…, from the outpost's folder: campDir() is the folder itself, campDir("runs", id) one run's.
export const campDir = (...parts: string[]): string => posix.join(CAMP, ...parts);
// The same place in another outpost's camp/ (or this one's, from an absolute folder).
export const campOf = (outpost: string, ...parts: string[]): string => join(outpost, CAMP, ...parts);

// The camp's own record files, each kept at the top of camp/. A name not listed here is a typo
// until it's added, so every record the camp keeps is listed in one place.
export const CAMP_FILES = [
  // the outpost and you
  "outpost.json", "settings.json", "about-you.md", "about-you.archive.md", ".token", ".chart-key", ".chart-again.json", ".server.json", ".update-unfinished.json", ".env.secrets.json", "PAUSE", "tidy-said.json",
  // the conversation and its runs
  "feed.jsonl", "threads.jsonl", "sides.jsonl", "sides.lock", "quest-log.jsonl", "conversations.json", "queue.json", "goals.json", "errors.jsonl",
  "limits.json", "adhd-versions.json", "notes.json", "notes-restored.json", "tickets.json", "ideas-passed.json",
  // memory, recall and rules
  "memory-log.jsonl", "memory-near.jsonl", "memory-auto.json", "memory-proposals.json", "memory-clock.json", "memory-dismissed.json",
  "ledger.md", "index.db", "vectors.bin", "recall-log.jsonl", "recall-misses.jsonl", "review-log.jsonl", "review-log.lock",
  "rules.json", "rule-engine.json", "rule-evidence.jsonl", "rule-health.jsonl", "signals.jsonl", "feedback.jsonl", "rate-skipped.jsonl", "rate-skipped.lock",
  // the crew, skills and models
  "crew.json", "crew-badges.json", "packs.json", "providers.json", "skill-usage.json", "skills-passed.json", "routing.jsonl", "routing-evidence.json",
  // jobs and triggers
  "jobs.json", "jobs.lock", "job-scripts.json", "job-problems.json", "job-waits.json", "triggers.json", "scheduler.lock", "watch-slot.json", "inbox.md", "inbox.lock", "inbox-seen.json", "watch.log", "watch.log.1",
  // projects and pull requests
  "links.json", "pulls.json", "prwatch.json", "checkwatch.json", "team-pulls.json", "pr-study.json",
  // connectors
  "mcp.json", "mcp-auth.json", "mcp-pins.json", "page-writes.jsonl", "gateway.json", "gateway-runs.json", "jira.json", "jira-moments.json", "linear.json", "slack.json", "gcal.json", "figma.json", "voice.json", "listen.json",
  // Velocity: whether it's on, and how it's set (velocity.store.ts)
  "velocity.json",
  // the app itself (only the code's own camp/ keeps this one: releases.service.ts)
  "releases.json",
] as const;
export type CampFile = (typeof CAMP_FILES)[number];
export const campFile = (name: CampFile): string => campDir(name);

// A crew member's workspace: camp/agents/<id>/, with its sessions/ and the outputs/ it works in.
export const agentsDir = (): string => campDir("agents");
export const agentDir = (id: string): string => campDir("agents", id);
export const outputsDir = (id: string): string => campDir("agents", id, "outputs");
export const sessionsDir = (id: string): string => campDir("agents", id, "sessions");

// A project's notes: camp/projects/<id>/ (projectsDir() for the folder they're all in).
export const projectsDir = (...parts: string[]): string => campDir("projects", ...parts);

// The skills: skills/<owner>/<name>/SKILL.md, with skills/_pending/ and skills/_archive/ beside them.
export const skillsDir = (...parts: string[]): string => posix.join(SKILLS, ...parts);
