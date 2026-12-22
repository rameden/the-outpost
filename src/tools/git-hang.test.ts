// The crew's own reads of a repository when git hangs: the git tool ends at its limit or on Stop and
// takes git's children with it, and the Warden's changed files aren't "nothing has changed".
import { test, after, afterEach } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { enterSandbox } from "../../tests/helpers/sandbox.ts";
import { hangingGit } from "../../tests/helpers/hanging-git.ts";

enterSandbox("git-hang");
const hung = hangingGit();
const base = realpathSync.native(mkdtempSync(join(tmpdir(), "outpost-githang-"))), repo = join(base, "site");
mkdirSync(repo);
const git = (...a: string[]) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...a], { cwd: repo, encoding: "utf8" }).trim();
git("init", "-q", "-b", "main");
writeFileSync(join(repo, "a.ts"), "export const a = 1;\n");
git("add", "-A"); git("commit", "-qm", "start");
writeFileSync(join(repo, "a.ts"), "export const a = 2;\n");
const { addLink } = await import("../services/projects/links.service.ts");
const { gitFor } = await import("./git.tool.ts");
const { changedUnder, forkPoint } = await import("./codetools.tool.ts");
const { withExpedition } = await import("../services/run/context.service.ts");
const { rl } = await import("./tools.tool.ts");
after(() => { rl.close(); rmSync(base, { recursive: true, force: true }); });
afterEach(() => hung.off());
const L = `links/${addLink(repo, "write").name}`;
const run = (input: object) => Promise.resolve(gitFor("scribe").run!(input as never)).then(String);

test("the git tool: Stop ends a git that hangs, with what it started, and says so", async () => {
  hung.at("diff");
  const stop = new AbortController();
  const said = withExpedition({ id: "exp-1", signal: stop.signal }, () => run({ subcommand: "diff", in: L }));
  await hung.reached();
  const from = Date.now();
  stop.abort();
  assert.match(await said, /^Not run: .* was stopped\.$/);
  assert.ok(Date.now() - from < 5000);
  assert.deepEqual(hung.alive(), []);
});

test("the git tool: at its time limit it says so, not that there's no output", { timeout: 60_000 }, async () => {
  hung.at("diff");
  assert.match(await run({ subcommand: "diff", in: L }), /^git took longer than 30s and was stopped/);
  assert.deepEqual(hung.alive(), []);
});

test("changed files, and where a branch left its base: a hang throws, it isn't 'nothing' or 'no such branch'", { timeout: 60_000 }, async () => {
  assert.equal((await changedUnder(repo)).length, 1);
  hung.at("diff");
  await assert.rejects(changedUnder(repo), /longer than/);
  hung.at("rev-parse");
  assert.throws(() => forkPoint(repo, "main"), /longer than/);
});
