// Your teammates' pull requests (camp/team-pulls.json): read every minute while nobody watches, so
// a failing GitHub is left alone for a while, and a read that changes nothing writes nothing.
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { enterSandbox } from "../../../tests/helpers/sandbox.ts";
import type { Fetcher } from "./pulls.service.ts";

enterSandbox("teampulls");
const T = await import("./teampulls.service.ts");
const { addLink } = await import("./links.service.ts");
const { rl } = await import("../../tools/tools.tool.ts");
after(() => rl.close());

const repo = realpathSync.native(mkdtempSync(join(tmpdir(), "outpost-teampulls-")));
execFileSync("git", ["init", "-q"], { cwd: repo });
execFileSync("git", ["remote", "add", "origin", "git@github.com:acme/web.git"], { cwd: repo });
addLink(repo, "write");

const answer = () => ({ data: { viewer: { login: "me" }, search: { nodes: [{
  number: 9, title: "Fix the login page", url: "https://github.com/acme/web/pull/9", isDraft: false, createdAt: "2026-12-01T10:00:00Z", updatedAt: "2026-12-02T10:00:00Z",
  headRefName: "login-fix", reviewDecision: null, mergeable: "MERGEABLE", author: { login: "sam", __typename: "User" }, repository: { nameWithOwner: "acme/web" },
}] } } });
const MIN = 60_000;

test("while GitHub fails, the team's list waits before asking again, honours a rate limit's reset, and asks at once after an answer", async () => {
  const t0 = Date.parse("2026-12-16T10:00:00Z");
  let asked = 0;
  const down: Fetcher = async () => { asked++; throw new Error("gh: connection refused"); };
  await Promise.all([T.checkTeamPulls(down, new Date(t0)), T.checkTeamPulls(down, new Date(t0))]);
  assert.equal(asked, 1, "one question for callers at once");
  assert.equal((await T.checkTeamPulls(down, new Date(t0 + MIN))).error, "gh: connection refused", "told what was known");
  assert.equal(asked, 1, "not asked during the wait");
  const limited: Fetcher = async () => { asked++; throw Object.assign(new Error("API rate limit exceeded"), { retryAt: t0 + 50 * MIN }); };
  await T.checkTeamPulls(limited, new Date(t0 + 2 * MIN));
  assert.equal(asked, 2);
  await T.checkTeamPulls(limited, new Date(t0 + 49 * MIN));
  assert.equal(asked, 2, "not before GitHub's reset");
  const up = await T.checkTeamPulls(async () => answer(), new Date(t0 + 50 * MIN));
  assert.equal(up.error, undefined);
  assert.equal(up.pulls.length, 1);
  assert.equal(T.teamBackoff.waiting(t0 + 50 * MIN), 0, "an answer ends the wait");
});

test("a read of the team's list that changes nothing writes nothing", async () => {
  T.teamBackoff.succeeded();
  await T.checkTeamPulls(async () => answer(), new Date("2026-12-16T13:00:00Z"));
  const file = readFileSync(T.TEAM_PULLS_PATH, "utf8");
  const read = await T.checkTeamPulls(async () => answer(), new Date("2026-12-16T13:01:00Z"));
  assert.equal(readFileSync(T.TEAM_PULLS_PATH, "utf8"), file);
  assert.equal(read.fetched, "2026-12-16T13:01:00.000Z");
  assert.equal(T.teamPulls().fetched, "2026-12-16T13:01:00.000Z");
});
