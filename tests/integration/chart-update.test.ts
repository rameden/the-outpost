// Updating from the star chart (POST /api/update in scripts/launch.ts), against real git in a temp
// folder: with work going it's refused with what's going and nothing moves, and only the go-ahead
// itself (anyway: true) moves it. It's the same on a chart whose desktop app has gone, which says
// each time that it can't restart. The updater's own rules are in update.service.test.ts.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { startHub } from "../../scripts/launch.ts";
import { restartRefusal } from "../../desktop/keeping.ts";

const git = (cwd: string, ...args: string[]) =>
  execFileSync("git", ["-c", "user.name=T", "-c", "user.email=t@example.invalid", ...args], { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();

// A checkout one commit behind its main, and an outpost, Lab, whose background watcher is on a job.
function chartWithWork() {
  const home = mkdtempSync(join(tmpdir(), "outpost-chart-update-"));
  const origin = join(home, "origin.git"), merger = join(home, "merger"), root = join(home, "chart"), lab = join(home, "outposts", "lab");
  git(home, "init", "--quiet", "--bare", "-b", "main", origin);
  git(home, "clone", "--quiet", origin, merger);
  const merge = (text: string) => { writeFileSync(join(merger, "notes.txt"), text); git(merger, "add", "."); git(merger, "commit", "--quiet", "-m", text); git(merger, "push", "--quiet", "origin", "HEAD:main"); };
  merge("One");
  git(home, "clone", "--quiet", origin, root);
  merge("Two");
  // Every outpost the chart lists has a port nobody uses: the checkout's own would be 4747 otherwise.
  for (const [dir, name, port] of [[root, "Chart", 47_950], [lab, "Lab", 47_951]] as const) {
    mkdirSync(join(dir, "camp"), { recursive: true });
    writeFileSync(join(dir, "camp", "outpost.json"), JSON.stringify({ name, port }));
  }
  const slot = join(lab, "camp", "watch-slot.json");
  writeFileSync(slot, JSON.stringify({ pid: process.pid })); // Lab's background watcher is on a job
  return { home, root, outposts: join(home, "outposts") };
}
type Answer = { error?: string; going?: unknown; status: { behind: number; restart: boolean; canRestart: boolean; cantRestart?: string }; did?: string[] };

test("an update with work going is refused with what's going, and goes only with the go-ahead", async () => {
  const { home, root, outposts } = chartWithWork();
  const before = process.env.OUTPOSTS_DIR;
  process.env.OUTPOSTS_DIR = outposts;
  const hub = startHub({ port: 0, root, log: () => {}, lan: {}, againFile: join(root, "camp", ".chart-again.json"), probe: async () => false });
  try {
    const url = await hub.listen();
    const update = async (body: object) => {
      const r = await fetch(`${url}api/update`, { method: "POST", headers: { "x-hub-token": hub.key(), "content-type": "application/json" }, body: JSON.stringify(body) });
      return { status: r.status, body: (await r.json()) as Answer };
    };
    const was = git(root, "rev-parse", "HEAD");
    for (const body of [{}, { anyway: "yes" }]) {
      const r = await update(body);
      assert.equal(r.status, 409);
      assert.deepEqual(r.body.going, [{ name: "Lab", running: 1, queued: 0 }]);
      assert.equal(r.body.error, "A run is going in Lab. Nothing was updated.");
      assert.equal(r.body.status.behind, 1);
      assert.equal(git(root, "rev-parse", "HEAD"), was, "nothing moved");
    }
    const went = await update({ anyway: true });
    assert.equal(went.status, 200, went.body.error ?? "");
    assert.equal(went.body.status.behind, 0);
    assert.notEqual(git(root, "rev-parse", "HEAD"), was);
  } finally {
    await hub.close();
    if (before === undefined) delete process.env.OUTPOSTS_DIR; else process.env.OUTPOSTS_DIR = before;
    rmSync(home, { recursive: true, force: true });
  }
});

test("a chart whose app has gone asks and updates the same, and says with each answer that it can't restart", async () => {
  const { home, root, outposts } = chartWithWork();
  const orphan = restartRefusal({ keeper: "app", held: false })!;
  let restarts = 0;
  const before = process.env.OUTPOSTS_DIR;
  process.env.OUTPOSTS_DIR = outposts;
  const hub = startHub({ port: 0, root, log: () => {}, lan: {}, againFile: join(root, "camp", ".chart-again.json"), probe: async () => false, keeper: "app", restart: () => { restarts++; } });
  try {
    const url = await hub.listen();
    const post = async (path: string, body: object) => {
      const r = await fetch(`${url}${path}`, { method: "POST", headers: { "x-hub-token": hub.key(), "content-type": "application/json" }, body: JSON.stringify(body) });
      return { status: r.status, body: (await r.json()) as Answer };
    };
    hub.appWent();
    const was = git(root, "rev-parse", "HEAD");
    const asked = await post("api/update", {});
    assert.equal(asked.status, 409);
    assert.deepEqual(asked.body.going, [{ name: "Lab", running: 1, queued: 0 }]);
    assert.deepEqual([asked.body.status.canRestart, asked.body.status.cantRestart], [false, orphan]);
    assert.equal(git(root, "rev-parse", "HEAD"), was, "nothing moved");

    const went = await post("api/update", { anyway: true });
    assert.equal(went.status, 200, went.body.error ?? "");
    assert.notEqual(git(root, "rev-parse", "HEAD"), was);
    const s = went.body.status;
    assert.deepEqual([s.behind, s.restart, s.canRestart, s.cantRestart], [0, true, false, orphan]);
    // And it does refuse one, the go-ahead for an update being no go-ahead for that.
    const restart = await post("api/restart", { anyway: true });
    assert.deepEqual([restart.status, restart.body.error, restarts], [409, orphan, 0]);
  } finally {
    await hub.close();
    if (before === undefined) delete process.env.OUTPOSTS_DIR; else process.env.OUTPOSTS_DIR = before;
    rmSync(home, { recursive: true, force: true });
  }
});
