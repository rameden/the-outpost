// Catching main up (catchup.service.ts), with git stood in for: each place main can be, and each
// reason it isn't moved. (Against real git: tests/integration/catch-up.test.ts.)
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { catchUp, mayBeOurs, workHere, worktreeOf } from "./catchup.service.ts";
import { QUEUE_PATH } from "../../stores/queuefile.store.ts";
import type { Run } from "./update.service.ts";
import type { Going } from "../../shared/going.ts";

const OTHER = mkdtempSync(join(tmpdir(), "outpost-catchup-main-"));
mkdirSync(join(OTHER, "camp"));
type World = {
  branch: string;            // what the checkout is on, "" for none
  behind: number; ahead: number;
  elsewhere?: boolean;       // main is checked out in OTHER
  dirty?: ("here" | "other")[]; // the folders with an uncommitted edit
  noUpstream?: boolean; fetchFails?: boolean;
  offlineOnceSwitched?: boolean; // the fetch fails from the checkout of main on
  npmFails?: boolean;
  noStatus?: ("here" | "other")[]; // the folders git status can't run in
  prunable?: boolean;        // OTHER's folder is gone, and git still lists it
  tracks?: string;           // the branch's own upstream, when it was pushed
  gone?: boolean;            // and that's no longer on the remote
  inMain?: boolean;          // HEAD is in origin/main
  changed?: string[];        // what differs between where the files were and main
  going?: Going[];
};

function world(w: World) {
  const root = mkdtempSync(join(tmpdir(), "outpost-catchup-"));
  mkdirSync(join(root, "camp"), { recursive: true });
  const ran: string[] = [];
  let main = "old";
  const yes = (out = "") => Promise.resolve({ ok: true, out }), no = (out = "") => Promise.resolve({ ok: false, out });
  const forward = () => { main = "new"; w.behind = 0; return yes(); };
  const runIn = (dir: string): Run => (cmd, args) => {
    const a = args.join(" "), on = dir === root ? w.branch : "main";
    if (cmd !== "git") { ran.push(`${dir === root ? "" : "(other) "}${cmd === process.execPath ? "node" : cmd} ${a}`); return cmd === "npm" && w.npmFails ? no("npm ERR! network") : yes(); }
    if (/^(merge |fetch .*:|checkout|update-ref)/.test(a)) ran.push(`${dir === root ? "" : "(other) "}git ${a}`);
    if (a.startsWith("symbolic-ref")) return on ? yes(on) : no();
    if (a === "rev-parse refs/heads/main") return yes(main);
    if (a === "rev-parse origin/main") return yes("new");
    if (a.startsWith("update-ref ")) return forward();
    if (a === "rev-parse --short=12 HEAD" || a === "rev-parse HEAD") return yes(on === "main" ? main : "feature");
    if (a.endsWith("main@{upstream}")) return w.noUpstream ? no("fatal: no upstream configured for branch 'main'") : yes("origin/main");
    if (a === "fetch --quiet --no-tags origin main") return w.fetchFails ? no("fatal: unable to access 'origin': Could not resolve host") : yes();
    if (a.startsWith("rev-list")) return yes(`${w.ahead}\t${w.behind}`);
    if (a.startsWith("log ")) return yes();
    if (a === "worktree list --porcelain") return yes(`worktree ${root}\nHEAD 1\n${w.branch ? `branch refs/heads/${w.branch}` : "detached"}\n${w.elsewhere ? `\nworktree ${OTHER}\nHEAD 2\nbranch refs/heads/main\n${w.prunable ? "prunable gitdir file points to non-existent location\n" : ""}` : ""}`);
    if (a.startsWith("status --porcelain") && w.noStatus?.includes(dir === root ? "here" : "other")) return no("fatal: cannot change to the folder: No such file or directory");
    if (a.startsWith("status --porcelain")) return yes(w.dirty?.includes(dir === root ? "here" : "other") ? " M src/a.ts" : "");
    if (a === "merge --ff-only --quiet origin/main" || a === "fetch --quiet --no-tags origin main:main") return forward();
    if (a === "checkout --quiet main") { w.branch = "main"; if (w.offlineOnceSwitched) w.fetchFails = true; return yes(); }
    if (a.startsWith("diff --name-only")) return yes((w.changed ?? []).join("\0"));
    if (a.startsWith("config --get branch.") && a.endsWith(".remote")) return w.tracks ? yes("origin") : no();
    if (a.startsWith("config --get branch.") && a.endsWith(".merge")) return w.tracks ? yes(`refs/heads/${w.tracks}`) : no();
    if (a.startsWith("ls-remote")) return yes(w.gone ? "" : "abc\trefs/heads/feature");
    if (a.startsWith("merge-base --is-ancestor")) return w.inMain ? yes() : no();
    throw new Error(`git ${a}: not stood in for`);
  };
  const asked: string[] = [];
  const work = (dir: string) => { asked.push(dir); return w.going ?? []; };
  const go = (o: { switch?: boolean; dryRun?: boolean; anyway?: boolean } = {}) => catchUp({ root, runIn, work, ...o });
  return { root, ran, asked, go, set: (more: Partial<World>) => Object.assign(w, more) };
}

test("on main and behind, it's an update: main moves forward and packages are installed when they changed", async () => {
  const w = world({ branch: "main", behind: 3, ahead: 0, changed: ["package-lock.json", "src/a.ts"] });
  const r = await w.go();
  assert.equal(r.ok, true);
  assert.deepEqual([r.behind, r.moved, r.changed, r.switched], [3, 3, "files", false]);
  assert.deepEqual(r.did.slice(0, 2), ["Moved main forward 3 commits, to origin/main.", "Installed packages: package.json changed."]);
  assert.deepEqual(w.ran, ["git merge --ff-only --quiet origin/main", "npm install --no-audit --no-fund"]);
});

test("on main and up to date, nothing is moved and nobody is asked", async () => {
  const w = world({ branch: "main", behind: 0, ahead: 0, going: [{ name: "Lab", running: 1, queued: 0 }] });
  const r = await w.go();
  assert.deepEqual([r.ok, r.moved, r.changed], [true, 0, "nothing"]);
  assert.deepEqual(r.did, ["main is up to date with origin/main."]);
  assert.deepEqual(w.ran, []);
  assert.deepEqual(w.asked, []);
});

test("main with commits of its own that is also behind is left alone, and says why", async () => {
  const w = world({ branch: "main", behind: 4, ahead: 2 });
  const r = await w.go();
  assert.equal(r.ok, false);
  assert.equal(r.refused?.reason, "diverged");
  assert.match(r.refused!.why, /2 commits that origin\/main doesn't/);
  assert.deepEqual(w.ran, []);
});

test("on main with work going, it's refused naming what's going, and goes with the go-ahead", async () => {
  const going = [{ name: "Lab", running: 1, queued: 0 }];
  const w = world({ branch: "main", behind: 1, ahead: 0, going });
  const r = await w.go();
  assert.equal(r.refused?.reason, "work-going");
  assert.deepEqual(r.refused?.going, going);
  assert.match(r.refused!.why, /A run is going in Lab/);
  assert.deepEqual(w.ran, []);
  const again = await w.go({ anyway: true });
  assert.deepEqual([again.ok, again.moved], [true, 1]);
});

test("on another branch, only main's ref moves, and nobody is asked about work", async () => {
  const w = world({ branch: "feature", behind: 5, ahead: 0, going: [{ name: "Lab", running: 1, queued: 0 }] });
  const r = await w.go();
  assert.deepEqual([r.ok, r.branch, r.behind, r.moved, r.changed, r.merged], [true, "feature", 5, 5, "ref", false]);
  assert.match(r.did[0], /^Moved main forward 5 commits, to origin\/main\. Only the ref moved/);
  assert.deepEqual(w.ran, ["git fetch --quiet --no-tags origin main:main"]);
  assert.deepEqual(w.asked, []);
});

test("on no branch, the ref moves the same way", async () => {
  const w = world({ branch: "", behind: 1, ahead: 0 });
  const r = await w.go();
  assert.deepEqual([r.ok, r.branch, r.moved, r.changed], [true, "", 1, "ref"]);
  assert.match(r.did[0], /this checkout is on no branch/);
});

test("a branch gone from its remote, with nothing uncommitted, is said to be merged, with how to switch", async () => {
  const w = world({ branch: "feature", behind: 2, ahead: 0, tracks: "feature", gone: true });
  const r = await w.go();
  assert.deepEqual([r.ok, r.merged, r.switched, r.moved], [true, true, false, 2]);
  assert.match(r.did[1], /^The branch feature is gone from origin.*--switch puts this checkout on main/);
  assert.deepEqual(w.ran, ["git fetch --quiet --no-tags origin main:main"], "never switched without the flag");
});

test("a branch that is all in main is merged; one with edits, or never pushed, isn't said to be", async () => {
  const merged = await world({ branch: "feature", behind: 0, ahead: 0, tracks: "feature", inMain: true }).go();
  assert.equal(merged.merged, true);
  assert.match(merged.did[1], /is merged into main/);
  const edited = await world({ branch: "feature", behind: 0, ahead: 0, tracks: "feature", gone: true, dirty: ["here"] }).go();
  assert.equal(edited.merged, false);
  const unpushed = await world({ branch: "feature", behind: 0, ahead: 0, inMain: true }).go();
  assert.equal(unpushed.merged, false);
  const ownMain = await world({ branch: "feature", behind: 0, ahead: 0, tracks: "main", inMain: true }).go();
  assert.equal(ownMain.merged, false, "a worktree's branch that follows origin/main itself");
});

test("main in another worktree is updated there, when nothing there is uncommitted", async () => {
  const w = world({ branch: "feature", behind: 2, ahead: 0, elsewhere: true });
  const r = await w.go();
  assert.deepEqual([r.ok, r.moved, r.changed, r.worktree], [true, 2, "files", OTHER]);
  assert.equal(r.did[0], `Moved main forward 2 commits, to origin/main in ${OTHER}.`);
  assert.deepEqual(w.ran, ["(other) git merge --ff-only --quiet origin/main"]);
  assert.deepEqual([...new Set(w.asked)], [OTHER], "its files change, so its work is asked about");
});

test("main in another worktree with uncommitted edits isn't moved", async () => {
  const w = world({ branch: "feature", behind: 2, ahead: 0, elsewhere: true, dirty: ["other"] });
  const r = await w.go();
  assert.equal(r.refused?.reason, "not-clean");
  assert.match(r.refused!.why, new RegExp(OTHER));
  assert.deepEqual(w.ran, []);
});

test("an update under way is left to whoever is at it", async () => {
  const w = world({ branch: "feature", behind: 2, ahead: 0 });
  // This process is alive, and isn't at an update of its own.
  writeFileSync(join(w.root, "camp", ".update-unfinished.json"), JSON.stringify({ from: "old", electron: "", why: "", child: { pid: process.pid, start: null } }));
  const r = await w.go();
  assert.equal(r.refused?.reason, "update-under-way");
  assert.deepEqual(w.ran, []);
});

test("main with no upstream, and a fetch that fails, each say so", async () => {
  const none = await world({ branch: "feature", behind: 0, ahead: 0, noUpstream: true }).go();
  assert.deepEqual([none.ok, none.refused?.reason], [false, "no-upstream"]);
  const w = world({ branch: "feature", behind: 3, ahead: 0, fetchFails: true });
  const offline = await w.go();
  assert.deepEqual([offline.ok, offline.refused?.reason], [false, "fetch-failed"]);
  assert.match(offline.refused!.why, /Couldn't reach origin\/main: .*Could not resolve host/);
  assert.deepEqual(w.ran, []);
});

test("--dry-run says what it would do and moves nothing", async () => {
  const w = world({ branch: "feature", behind: 5, ahead: 0 });
  const r = await w.go({ dryRun: true });
  assert.deepEqual([r.ok, r.dryRun, r.moved, r.changed], [true, true, 5, "ref"]);
  assert.match(r.did[0], /^Would move main forward 5 commits/);
  const onMain = world({ branch: "main", behind: 2, ahead: 0 });
  assert.match((await onMain.go({ dryRun: true })).did[0], /^Would move main forward 2 commits, to origin\/main, then install/);
  assert.deepEqual([...w.ran, ...onMain.ran], []);
});

test("--switch moves the ref, checks main out and finishes as an update would", async () => {
  const w = world({ branch: "feature", behind: 2, ahead: 0, tracks: "feature", gone: true, changed: ["package.json", "desktop/main.ts"] });
  mkdirSync(join(w.root, "desktop", "dist"), { recursive: true });
  writeFileSync(join(w.root, "desktop", "dist", "main.cjs"), "");
  const r = await w.go({ switch: true });
  assert.deepEqual([r.ok, r.switched, r.moved, r.changed, r.merged], [true, true, 2, "files", true]);
  assert.deepEqual(w.ran, ["git fetch --quiet --no-tags origin main:main", "git checkout --quiet main", "npm install --no-audit --no-fund", "node --import tsx scripts/desktop-build.ts"]);
  assert.ok(r.did.includes("Switched this checkout from the branch feature to main."));
  assert.ok(r.did.includes("Built the desktop app's shell again."));
  assert.deepEqual(w.asked, [w.root]);
});

test("--switch is refused with uncommitted edits, with work going, or with main in another worktree, and moves nothing", async () => {
  const dirty = world({ branch: "feature", behind: 2, ahead: 0, dirty: ["here"] });
  assert.equal((await dirty.go({ switch: true })).refused?.reason, "not-clean");
  const busy = world({ branch: "feature", behind: 2, ahead: 0, going: [{ name: "Lab", running: 0, queued: 1 }] });
  assert.equal((await busy.go({ switch: true })).refused?.reason, "work-going");
  const twice = world({ branch: "feature", behind: 2, ahead: 0, elsewhere: true });
  assert.equal((await twice.go({ switch: true })).refused?.reason, "main-elsewhere");
  const adrift = world({ branch: "", behind: 2, ahead: 0, inMain: false });
  assert.equal((await adrift.go({ switch: true })).refused?.reason, "detached");
  assert.deepEqual([...busy.ran, ...twice.ran, ...adrift.ran, ...dirty.ran], []);
});

test("--switch with no network once main is checked out still installs what changed", async () => {
  const w = world({ branch: "feature", behind: 1, ahead: 0, offlineOnceSwitched: true, changed: ["package-lock.json"] });
  const r = await w.go({ switch: true });
  assert.deepEqual([r.ok, r.switched], [true, true]);
  assert.deepEqual(w.ran.slice(-2), ["git checkout --quiet main", "npm install --no-audit --no-fund"]);
  assert.equal(existsSync(join(w.root, "camp", ".update-unfinished.json")), false);
});

test("a --switch whose install fails is finished by the next catch-up, with no network too", async () => {
  const w = world({ branch: "feature", behind: 1, ahead: 0, offlineOnceSwitched: true, npmFails: true, changed: ["package-lock.json"] });
  const r = await w.go({ switch: true });
  assert.deepEqual([r.ok, r.switched, r.refused?.reason], [false, true, "failed"]);
  assert.match(r.refused!.why, /npm install failed/);
  assert.equal(existsSync(join(w.root, "camp", ".update-unfinished.json")), true, "what's left is on record");

  w.set({ npmFails: false });
  w.ran.length = 0;
  const again = await w.go();
  assert.equal(again.ok, true);
  assert.deepEqual(w.ran, ["npm install --no-audit --no-fund"]);
  assert.equal(existsSync(join(w.root, "camp", ".update-unfinished.json")), false);
});

test("a --switch that changes nothing to install says so and leaves no note", async () => {
  const same = world({ branch: "feature", behind: 0, ahead: 0 });
  const r = await same.go({ switch: true });
  assert.deepEqual([r.ok, r.switched], [true, true]);
  assert.ok(r.did.includes("Nothing to install or build."));
  assert.equal(existsSync(join(same.root, "camp", ".update-unfinished.json")), false);
});

test("a worktree whose folder is gone isn't where main is: only the ref moves", async () => {
  const w = world({ branch: "feature", behind: 2, ahead: 0, elsewhere: true, prunable: true, noStatus: ["other"] });
  const r = await w.go();
  assert.deepEqual([r.ok, r.moved, r.changed, r.worktree], [true, 2, "ref", undefined]);
  assert.deepEqual(w.ran, ["git update-ref -m catch-up: fast-forward to origin/main refs/heads/main new old"]);
});

test("a git status that fails isn't read as uncommitted edits", async () => {
  const w = world({ branch: "feature", behind: 2, ahead: 0, elsewhere: true, noStatus: ["other"] });
  const r = await w.go();
  assert.deepEqual([r.ok, r.refused?.reason], [false, "failed"]);
  assert.match(r.refused!.why, /git couldn't say whether anything is uncommitted.*No such file/);
  const here = await world({ branch: "feature", behind: 2, ahead: 0, noStatus: ["here"] }).go({ switch: true });
  assert.deepEqual([here.ok, here.refused?.reason], [false, "failed"]);
});

test("a port another program answers on isn't an outpost with work going", async () => {
  // An outpost that was killed with a run in its queue: no claim, and in remote mode a tunnel on its port.
  const dir = mkdtempSync(join(tmpdir(), "outpost-catchup-queue-"));
  mkdirSync(join(dir, "camp"), { recursive: true });
  writeFileSync(join(dir, QUEUE_PATH), JSON.stringify({ running: [{ id: "r1" }], queued: [] }));
  const places = [{ name: "Lab", dir, port: 4750 }];
  const up = () => Promise.resolve(true);
  const tunnel = { processes: new Map([[900, "ssh -N -L 4750:127.0.0.1:4750 op-nuc"]]), listeners: new Map([[4750, [900]]]) };
  assert.deepEqual(await workHere(places, up, () => tunnel), []);
  const server = { processes: new Map([[901, "node --import tsx src/server.ts"]]), listeners: new Map([[4750, [901]]]) };
  assert.deepEqual(await workHere(places, up, () => server), [{ name: "Lab", running: 0, queued: 0, unsure: true }]);
  assert.deepEqual(await workHere(places, up, () => ({ processes: new Map(), listeners: null })), [{ name: "Lab", running: 0, queued: 0, unsure: true }], "nothing here can say who listens");
  assert.deepEqual(await workHere(places, () => Promise.resolve(false), () => { throw new Error("not looked at"); }), []);
});

test("mayBeOurs goes by who listens on the port", () => {
  const processes = new Map([[1, "ssh -N -L 4750:127.0.0.1:4750 nuc"], [2, "/usr/local/bin/node dist/server.js"]]);
  assert.equal(mayBeOurs(4750, { processes, listeners: new Map([[4750, [1]]]) }), false);
  assert.equal(mayBeOurs(4750, { processes, listeners: new Map([[4750, [1, 2]]]) }), true);
  assert.equal(mayBeOurs(4750, { processes, listeners: new Map([[4750, [3]]]) }), true, "a listener whose command isn't known");
  assert.equal(mayBeOurs(4750, { processes, listeners: new Map() }), true, "it answers, and no listener of this user's is seen");
  assert.equal(mayBeOurs(4750, { processes, listeners: null }), true);
});

test("worktreeOf finds where a branch is checked out", () => {
  const list = "worktree /a\nHEAD 1\nbranch refs/heads/feature\n\nworktree /b c\nHEAD 2\nbranch refs/heads/main\n\nworktree /d\nHEAD 3\ndetached\n";
  assert.equal(worktreeOf(list, "main"), "/b c");
  assert.equal(worktreeOf(list, "mai"), "");
  assert.equal(worktreeOf(list, "other"), "");
  const gone = "worktree /gone\nHEAD 2\nbranch refs/heads/main\nprunable gitdir file points to non-existent location\n";
  assert.equal(worktreeOf(gone, "main"), "");
  assert.equal(worktreeOf(gone, "main", true), "/gone");
  assert.equal(worktreeOf(list, "main", true), "");
});
