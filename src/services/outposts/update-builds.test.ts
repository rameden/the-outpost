// What an update does about the page and the server Outpost runs (update.service.ts with
// builds.service.ts): real git, and builds that only write a few files. The rest of updating is
// in update.service.test.ts; the real builds are in tests/integration/builds.test.ts.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { build, isLive, putInPlace, type Part } from "./builds.service.ts";
import { processStart } from "../../utils/procstart.ts";
import { WorkGoing, buildsSay, headNow, runIn, updater, type Run } from "./update.service.ts";

const git = (cwd: string, ...args: string[]) => execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
const SOURCE: Record<Part, string> = { page: "ui/src/main.tsx", server: "src/server.ts" };
const NEXT: Record<Part, string> = { page: "scripts/ui-build.ts --next --if-stale", server: "scripts/server-build.ts --next --if-stale" };

// A checkout with a page and a server built from it, as one an outpost has been started in has.
async function world() {
  const top = mkdtempSync(join(tmpdir(), "outpost-update-builds-"));
  const origin = join(top, "origin.git"), merger = join(top, "merger"), checkout = join(top, "checkout");
  git(top, "init", "--quiet", "--bare", "-b", "main", origin);
  git(top, "clone", "--quiet", origin, merger);
  const commit = (files: Record<string, string>) => {
    for (const [file, text] of Object.entries(files)) { mkdirSync(dirname(join(merger, file)), { recursive: true }); writeFileSync(join(merger, file), text); }
    git(merger, "add", "-A");
    git(merger, "-c", "user.name=T", "-c", "user.email=t@example.invalid", "commit", "--quiet", "-m", "A change");
    git(merger, "push", "--quiet", "origin", "HEAD:main");
  };
  commit({ "README.md": "one", "package.json": "{}", [SOURCE.page]: "page one", [SOURCE.server]: "server one" });
  git(top, "clone", "--quiet", origin, checkout);
  const make = (part: Part, next: boolean) => build(checkout, part, {
    next, ifStale: true, commit: headNow(checkout),
    make: async (out) => {
      const text = readFileSync(join(checkout, SOURCE[part]), "utf8");
      for (const f of part === "page" ? ["index.html", "hub.html"] : ["server.js"]) writeFileSync(join(out, f), text);
      return [SOURCE[part]];
    },
  });
  await make("page", false); await make("server", false);
  const ran: string[] = [], broken = new Set<string>();
  const real = runIn(checkout);
  const run: Run = async (cmd, args, ms) => {
    if (cmd === "git") { if (args[0] === "merge") ran.push("git merge"); return real(cmd, args, ms); }
    const line = args.filter((a) => a !== "--import" && a !== "tsx").join(" ");
    ran.push(cmd === process.execPath ? line : `${cmd} ${line}`);
    for (const b of broken) if (`${cmd} ${line}`.includes(b)) return { ok: false, out: `${b} is broken` };
    for (const part of ["page", "server"] as const) if (line === NEXT[part]) await make(part, true);
    return { ok: true, out: "" };
  };
  const start = (o: Partial<Parameters<typeof updater>[0]> = {}) =>
    updater({ root: checkout, running: headNow(checkout), canRestart: true, work: () => [], builds: ["page", "server"], run, ...o });
  const live = () => [readFileSync(join(checkout, "ui/dist/index.html"), "utf8"), readFileSync(join(checkout, "dist/server.js"), "utf8")];
  return { checkout, commit, ran, broken, start, live, make };
}

test("an update builds what changed as its last step, beside what's running, for the next start", async () => {
  const w = await world();
  const u = w.start();
  assert.equal((await u.status()).builds, undefined);
  w.commit({ [SOURCE.page]: "page two", [SOURCE.server]: "server two", "package.json": `{"a":1}` });
  const r = await u.apply();
  assert.deepEqual(w.ran, ["git merge", "npm install --no-audit --no-fund", NEXT.page, NEXT.server]);
  assert.equal(r.did.at(-1), "Built the new page and server, for when Outpost starts again.");
  assert.deepEqual(w.live(), ["page one", "server one"], "what's served is as it was");
  assert.equal(r.status.restart, true);
  assert.deepEqual(r.status.builds?.needed, []);
  assert.equal(r.status.builds?.says, "The new page and server are built and go in place as Outpost starts.");
  assert.equal(await u.unfinished(), undefined);

  putInPlace(w.checkout, "page"); putInPlace(w.checkout, "server"); // the start
  assert.deepEqual(w.live(), ["page two", "server two"]);
  const s = await w.start().status();
  assert.equal(s.builds, undefined);
  assert.equal(s.restart, false);
});

test("an update that changes nothing they're built from builds nothing", async () => {
  const w = await world();
  w.commit({ "README.md": "two" });
  const r = await w.start().apply();
  assert.deepEqual(w.ran, ["git merge"]);
  assert.equal(r.status.builds, undefined);
  assert.equal(r.status.restart, true);
});

test("on source code only the page is built, and on --dev nothing is", async () => {
  for (const [builds, ran] of [[["page"], [NEXT.page]], [[], []]] as [Part[], string[]][]) {
    const w = await world();
    w.commit({ [SOURCE.page]: "page two", [SOURCE.server]: "server two" });
    await w.start({ builds }).apply();
    assert.deepEqual(w.ran, ["git merge", ...ran]);
  }
});

test("nothing is built before the go-ahead", async () => {
  const w = await world();
  w.commit({ [SOURCE.page]: "page two" });
  const u = w.start({ work: () => [{ name: "Mae", running: 1, queued: 0 }] });
  await assert.rejects(u.apply(), WorkGoing);
  assert.deepEqual(w.ran, []);
  await u.apply({ anyway: true });
  assert.deepEqual(w.ran, ["git merge", NEXT.page]);
});

test("a build that fails is what's left of the update: said, kept over a restart, and tried again", async () => {
  const w = await world();
  w.commit({ [SOURCE.page]: "page two", [SOURCE.server]: "server two" });
  w.broken.add("server-build");
  const u = w.start();
  await assert.rejects(u.apply(), /the new server didn't build, so restart only once it has\. What's running keeps the one it has\.[\s\S]*server-build is broken/i);
  assert.deepEqual(w.live(), ["page one", "server one"]);
  for (const chart of [u, w.start()]) {
    assert.match((await chart.unfinished())!, /the new server didn't build\. Update again to finish it/);
    assert.deepEqual((await chart.status()).builds?.needed, ["server"]);
  }
  w.broken.clear(); w.ran.length = 0;
  const r = await w.start().apply();
  assert.deepEqual(w.ran, [NEXT.server], "the page is waiting already");
  assert.deepEqual(r.did, ["Built the new server, for when Outpost starts again."]);
  assert.equal(await u.unfinished(), undefined);
});

test("a build left undone is no longer once a start has made it", async () => {
  const w = await world();
  w.commit({ [SOURCE.page]: "page two" });
  w.broken.add("ui-build");
  await assert.rejects(w.start().apply());
  await w.make("page", false);
  const chart = w.start();
  assert.equal(await chart.unfinished(), undefined);
  assert.equal((await chart.status()).restart, false);
  assert.deepEqual((await chart.apply()).did, ["Nothing was left to do from the last update."]);
  assert.equal(existsSync(join(w.checkout, "camp/.update-unfinished.json")), false);
});

test("a build left undone isn't said over by an update that's at it", async () => {
  const w = await world();
  mkdirSync(join(w.checkout, "camp"), { recursive: true });
  writeFileSync(join(w.checkout, "camp/.update-unfinished.json"), JSON.stringify({ from: "", electron: "", why: "", builds: "left", by: { pid: process.ppid, start: processStart(process.ppid), token: "x" } }));
  assert.equal(await w.start().unfinished(), "An update is under way.");
});

test("a chart that can't start itself again still builds for the next start, and says one is due", async () => {
  const w = await world();
  w.commit({ [SOURCE.server]: "server two" });
  const { status } = await w.start({ canRestart: false }).apply();
  assert.deepEqual(w.ran, ["git merge", NEXT.server]);
  assert.equal(status.canRestart, false);
  assert.equal(status.restart, true);
});

test("a checkout moved by hand says what isn't built from it, though the commit is the one running", async () => {
  const w = await world();
  const from = headNow(w.checkout).slice(0, 7);
  w.commit({ [SOURCE.page]: "page two", [SOURCE.server]: "server two" });
  git(w.checkout, "pull", "--quiet", "--ff-only");
  const s = await w.start().status(); // a chart started since, on the new code: head is running
  assert.equal(s.head, s.running);
  assert.equal(s.restart, true);
  assert.deepEqual(s.builds?.needed, ["page", "server"]);
  assert.equal(s.builds?.says, `The page and server aren't built from the code here now (what's in place is from ${from}): they're built as Outpost starts.`);
});

test("a server put in place since the chart started is one its outposts aren't running", async () => {
  const w = await world();
  const u = w.start();
  writeFileSync(join(w.checkout, SOURCE.server), "server, edited");
  await w.make("server", false);
  assert.equal(isLive(w.checkout, "server"), true);
  const s = await u.status();
  assert.equal(s.restart, true);
  assert.equal(s.builds?.says, "The server has been built again since what's running started.");
});

test("what the builds say", () => {
  const say = (o: Partial<Parameters<typeof buildsSay>[0]>) => buildsSay({ stale: [], needed: [], at: "", head: "aaaaaaaaaaaa", failed: false, again: false, ...o })?.says;
  assert.equal(say({}), undefined);
  assert.equal(say({ stale: ["page"] }), "The new page is built and goes in place as Outpost starts.");
  assert.equal(say({ stale: ["page"], needed: ["page"], at: "aaaaaaaaaaaa" }), "The page isn't built from the code here now: it's built as Outpost starts.");
  assert.match(say({ stale: ["server"], needed: ["server"], at: "aaaaaaaaaaaa", mixed: true }) ?? "", /Until then the page and the server aren't of the same code, so parts of the page may not work\.$/);
  assert.equal(say({ stale: ["server"], needed: ["server"], at: "bbbbbbbbbbbb", failed: true }), "The server couldn't be built when Outpost started, so it's running the build from before (what's in place is from bbbbbbb). Its log says why, and a restart tries again.");
});
