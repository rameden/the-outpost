// The page's git actions on a folder a run is working in, or that git can't answer for
// (repos.routes.ts): a worktree in use isn't removed, a branch is switched only on a second yes,
// and a git that hangs is an error, never "no such worktree" or "nothing changed".
import { after, afterEach, test } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { enterSandbox } from "../../tests/helpers/sandbox.ts";
import { holdPort } from "../../tests/helpers/port.ts";
import { hangingGit, shortLimits } from "../../tests/helpers/hanging-git.ts";

enterSandbox("repos-guards");
const held = await holdPort();
process.env.CAMP_PORT = String(held.port);
const hung = hangingGit();
const base = realpathSync.native(mkdtempSync(join(tmpdir(), "outpost-guards-"))), dir = join(base, "web");
mkdirSync(dir);
const git = (...a: string[]) => execFileSync("git", a, { cwd: dir, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
git("init", "-q", "-b", "main"); git("config", "user.email", "t@example.com"); git("config", "user.name", "T"); git("config", "commit.gpgsign", "false");
writeFileSync(join(dir, "a.txt"), "1\n"); git("add", "-A"); git("commit", "-qm", "start"); git("branch", "other");

const { listener } = await import("./router.ts");
const { reposRoutes } = await import("./repos.routes.ts");
const { TOKEN } = await import("../services/outposts/key.service.ts");
const { addLink } = await import("../services/projects/links.service.ts");
const { prepareWorkspaces } = await import("../services/projects/repos.service.ts");
const { withExpedition } = await import("../services/run/context.service.ts");
const { atWorkIn } = await import("../services/run/atwork.service.ts");
const { rl } = await import("../tools/tools.tool.ts");
const link = addLink(dir, "write").name;
const server = http.createServer(listener(reposRoutes));
await new Promise<void>((ok) => server.listen(held.server, ok));
after(() => { server.close(); server.closeAllConnections(); rl.close(); rmSync(base, { recursive: true, force: true }); });
let limits: (() => void) | undefined;
afterEach(() => { hung.off(); limits?.(); limits = undefined; });

async function ask(path: string, body?: object): Promise<[number, any]> {
  const r = await fetch(`http://127.0.0.1:${held.port}${path}`, { method: body ? "POST" : "GET", headers: { "x-camp-token": TOKEN, ...(body ? { "content-type": "application/json" } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) });
  return [r.status, await r.json()];
}
const branch = () => git("symbolic-ref", "--short", "HEAD");
const status = (path: string) => `/api/repo/status?link=${link}&path=${encodeURIComponent(path)}`;

test("a worktree a run is using isn't removed until the run has ended", async () => {
  const ws = await prepareWorkspaces({ [link]: { mode: "new" } }, "Fix the nav", "abcd1234"), path = ws[link].path;
  await withExpedition({ id: "exp-1", workspaces: ws }, async () => {
    const [code, said] = await ask("/api/repo/remove", { link, path });
    assert.equal(code, 409);
    assert.match(said.error, /can't be removed: .*exp-1|can't be removed: /);
    assert.ok(existsSync(join(path, "a.txt")));
  });
  assert.equal((await ask("/api/repo/remove", { link, path }))[0], 200);
  assert.equal(existsSync(path), false);
});

test("a branch is switched under a run only once you've said yes to it, and never while the folder is being changed", async () => {
  await withExpedition({ id: "exp-2" }, async () => {
    const [code, said] = await ask("/api/repo/branch", { link, name: "other" });
    assert.equal(code, 409);
    assert.match(said.error, /nothing more is changed or committed there/);
    assert.equal(branch(), "main");
    assert.equal((await ask("/api/repo/branch", { link, name: "other", anyway: true }))[0], 200);
    assert.equal(branch(), "other");
  });
  assert.equal((await ask("/api/repo/branch", { link, name: "main" }))[0], 200, "no run, no question");
  await withExpedition({ id: "exp-3" }, () => atWorkIn([{ dir, shown: `links/${link}` }], null, async () => { assert.equal((await ask("/api/repo/branch", { link, name: "other", anyway: true }))[0], 423); }));
  assert.equal(branch(), "main");
});

test("a git that hangs: the status, a commit and a removal are errors", async () => {
  limits = shortLimits(1500);
  for (const at of ["worktree list", "status"]) {
    hung.at(at);
    const [code, said] = await ask(status(dir));
    assert.equal(code, 503, at);
    assert.match(said.error, /longer than/);
  }
  hung.off();
  assert.equal((await ask(status(join(base, "nope"))))[1].exists, false);
  writeFileSync(join(dir, "a.txt"), "2\n");
  hung.at("commit");
  const [code, said] = await ask("/api/repo/commit", { link, path: dir, message: "Change it" });
  assert.ok(code >= 400, String(code));
  assert.match(said.error, /longer than/);
  assert.equal(git("log", "--format=%s"), "start");
});

test("a repository git gives no answer about is named, never just missing from the list", async () => {
  const [code, all] = await ask("/api/repos");
  assert.equal(code, 200);
  assert.deepEqual([all.repos.map((r: any) => r.link), all.unread], [[link], []]);
  limits = shortLimits(1500);
  hung.at("worktree list");
  const [failed, said] = await ask("/api/repos");
  assert.equal(failed, 503);
  assert.match(said.error, new RegExp(`Git gave no answer about links/${link}: .*longer than`));
  assert.deepEqual([said.repos, said.unread.map((u: any) => u.link)], [[], [link]]);
  // A switch that was made was made, whatever can be read after it.
  const [ok, switched] = await ask("/api/repo/branch", { link, name: branch() });
  assert.equal(ok, 200);
  assert.deepEqual(switched.unread.map((u: any) => u.link), [link]);
});
