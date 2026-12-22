#!/usr/bin/env node
// A stand-in for the GitHub CLI, for the smoke run's unattended steps (unattended.ts). The outpost
// is pointed at it with CAMP_GH (src/services/integrations/github.service.ts). It keeps nothing of
// its own: what it answers comes from files in $GH_STANDIN, which the steps write, and every call
// is added to $GH_STANDIN/calls.jsonl so a step can count them.
//   mode         ok (the default) | 500 | 403 | dns | hang: how "GitHub" answers just now
//   issues.json  the issues GitHub's API lists (a trigger's look)
//   prs.json     the pull requests `gh api graphql` finds for you (pulls.service.ts)
import fs from "node:fs";
import path from "node:path";

const dir = process.env.GH_STANDIN;
const args = process.argv.slice(2);
const read = (f, d) => { try { return JSON.parse(fs.readFileSync(path.join(dir, f), "utf8")); } catch { return d; } };
const mode = (() => { try { return fs.readFileSync(path.join(dir, "mode"), "utf8").trim(); } catch { return "ok"; } })();
const query = args.find((a) => a.startsWith("query=")) ?? "";
const kind = args[0] === "api" && args[1]?.includes("/issues?") ? "issue-list" : args[0] === "api" ? (query.includes("reviewRequests") ? "graphql:team" : "graphql") : args[0] === "issue" ? "issue-list" : args[0] === "pr" ? `pr-${args[1]}` : args.slice(0, 2).join("-");
fs.appendFileSync(path.join(dir, "calls.jsonl"), JSON.stringify({ at: Date.now(), kind, mode }) + "\n");

const net = kind.startsWith("graphql") || kind === "issue-list" || kind.startsWith("pr-");
const fail = (text) => { process.stderr.write(text + "\n"); process.exit(1); };
const out = (o) => process.stdout.write(JSON.stringify(o), () => process.exit(0));
if (net && mode === "500") fail("HTTP 500: Internal Server Error (https://api.github.com/graphql)");
else if (net && mode === "403") fail("GraphQL: API rate limit exceeded for user ID 1. (RATE_LIMITED)\nHTTP 403: API rate limit exceeded");
else if (net && mode === "dns") fail("error connecting to api.github.com\ncheck your internet connection or https://githubstatus.com");
else if (net && mode === "hang") setInterval(() => {}, 1e6);
else if (kind === "issue-list") out(read("issues.json", []));
else if (kind === "pr-view") fail('no pull requests found for branch "smoke"');
else if (kind.startsWith("graphql")) out({ data: { viewer: { login: "smoke" }, search: { issueCount: 0, nodes: kind === "graphql" ? read("prs.json", []) : [] } } });
else process.exit(0);
