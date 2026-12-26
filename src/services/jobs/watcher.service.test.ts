// The background watcher, one per outpost (src/services/jobs/watcher.service.ts, scripts/watch-agent.ts): its label,
// log, command and plist, whether one is installed for an outpost, and that each outpost's
// scheduler lock is its own. Nothing here runs launchctl or looks in ~/Library/LaunchAgents.
// And the sign-in rule (src/services/outposts/signin-print.service.ts): a code only for a terminal or the star chart.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { closeSync, existsSync, mkdirSync, mkdtempSync, openSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
import { enterSandbox, REPO } from "../../../tests/helpers/sandbox.ts";

enterSandbox("watcher");
const { MAE_WATCH_LABEL, OLD_MAE_LABELS, installCommand, logSaysLast, plistPath, rotateWatchLog, sh, watchAgent, watchCommand, watchLabel, watchLabels, watchLog, watchPlist, watcherInstalled, watcherStatus } = await import("./watcher.service.ts");
const { claimScheduler, releaseScheduler, SCHEDULER_LOCK } = await import("./scheduler.service.ts");
const { processStart } = await import("../../utils/procstart.ts");
const { printsSignInLink, SIGN_IN_LINK_ENV } = await import("../outposts/signin-print.service.ts");
const { signInLinkIn } = await import("../outposts/hub.service.ts");
const { rl } = await import("../../tools/tools.tool.ts");
after(() => rl.close());

const scratch = (name: string) => mkdtempSync(join(tmpdir(), `outpost-watcher-${name}-`));
const home = scratch("outposts");
const work = join(home, "work");
const lab = join(home, "home lab");
for (const d of [work, lab]) mkdirSync(join(d, "camp"), { recursive: true });
const TSX = "file:///opt/tsx/dist/esm/index.mjs";

test("each outpost has a label of its own: Tosche Station's from the checkout, the others' from their folder", () => {
  assert.equal(watchLabel(REPO, REPO), MAE_WATCH_LABEL);
  assert.equal(watchLabel(REPO + "/", REPO), MAE_WATCH_LABEL, "the same folder, however it's written");
  assert.equal(watchLabel(work, REPO), "app.outpostmae.work.watch");
  assert.equal(watchLabel(lab, REPO), "app.outpostmae.home-lab.watch", "a label has no spaces");
  assert.notEqual(watchLabel(work, REPO), watchLabel(lab, REPO));
  // Mae's earlier labels still count as Mae's, and only Mae's.
  assert.deepEqual(watchLabels(REPO, REPO), [MAE_WATCH_LABEL, ...OLD_MAE_LABELS]);
  assert.ok(OLD_MAE_LABELS.includes("app.mae.watch"));
  assert.deepEqual(watchLabels(work, REPO), ["app.outpostmae.work.watch"]);
});

test("the watch runs once in the outpost's own folder, with the checkout's code, and logs into that outpost", () => {
  const cmd = watchCommand(lab, TSX, REPO);
  assert.ok(cmd.startsWith(`cd '${lab}' && exec node `), cmd);
  assert.ok(cmd.includes(`--import ${TSX}`));
  // Paths are written the way the shell line holds them (sh quotes one with a space or a backslash
  // in it), so this reads the same wherever the checkout is.
  assert.ok(cmd.includes(`--import ${sh(pathToFileURL(join(REPO, "scripts", "env.mjs")).href)}`), "the env loader, which reads the outpost's own .env");
  assert.ok(cmd.endsWith(`${sh(join(REPO, "src", "watch.ts"))} --once`));
  assert.equal(watchLog(work), join(work, "camp", "watch.log"));
  // A quote in a folder's name can't break out of the shell line.
  assert.match(watchCommand("/tmp/it's", TSX, REPO), /^cd '[^']*it'\\''s' && /);
});

test("the plist: its label, the login shell, every minute, its own log, and OUTPOSTS_DIR when it's set", () => {
  const plain = watchAgent(work, TSX, REPO, {});
  assert.equal(plain.env, undefined);
  const agent = watchAgent(work, TSX, REPO, { OUTPOSTS_DIR: home });
  const xml = watchPlist(agent);
  assert.match(xml, /<key>Label<\/key><string>app\.outpostmae\.work\.watch<\/string>/);
  assert.match(xml, /<string>\/bin\/zsh<\/string><string>-lc<\/string>/);
  assert.match(xml, /<key>StartInterval<\/key><integer>60<\/integer>/);
  assert.ok(xml.includes(`<key>StandardOutPath</key><string>${join(work, "camp", "watch.log")}</string>`));
  assert.ok(xml.includes(`<key>OUTPOSTS_DIR</key><string>${home}</string>`));
  assert.doesNotMatch(watchPlist(plain), /EnvironmentVariables/);
  // & and < in a path are escaped, so the file stays a plist.
  const odd = watchPlist(watchAgent("/tmp/a&b<c", TSX, REPO, {}));
  assert.ok(odd.includes("a&amp;b&lt;c") && !odd.includes("a&b<c"));
  if (process.platform === "darwin") {
    const file = join(scratch("lint"), "x.plist");
    writeFileSync(file, xml);
    execFileSync("plutil", ["-lint", file], { stdio: "pipe" }); // throws if it isn't a valid plist
  }
});

test("installed or not is per outpost: one outpost's plist says nothing about another", () => {
  const agents = scratch("agents");
  assert.equal(watcherInstalled(work, REPO, agents), false);
  writeFileSync(plistPath(watchLabel(work, REPO), agents), watchPlist(watchAgent(work, TSX, REPO, {})));
  assert.equal(watcherInstalled(work, REPO, agents), true);
  assert.equal(watcherInstalled(lab, REPO, agents), false);
  assert.equal(watcherInstalled(REPO, REPO, agents), false);
  // A plist under the label that runs somewhere else (another folder called work) isn't this one's.
  const elsewhere = join(scratch("other"), "work");
  assert.equal(watcherInstalled(elsewhere, REPO, agents), false);
  // Mae's watcher from before the labels changed still counts as on.
  writeFileSync(plistPath("app.mae.watch", agents), "<plist/>");
  assert.equal(watcherInstalled(REPO, REPO, agents), true);
  assert.equal(watcherInstalled(lab, REPO, agents), false);
});

test("what the Scheduled jobs page is told: on, or the command to turn it on (macOS), or neither", () => {
  const agents = scratch("status");
  assert.deepEqual(watcherStatus("Work", work, REPO, "linux", agents), { on: false, command: null });
  assert.deepEqual(watcherStatus("Home lab", lab, REPO, "darwin", agents), { on: false, command: `cd ${sh(REPO)} && npm run watch:install -- 'Home lab'` });
  assert.equal(watcherStatus("Mae", REPO, REPO, "darwin", agents).command, `cd ${sh(REPO)} && npm run watch:install`);
  assert.equal(installCommand("Work", work, REPO), `cd ${sh(REPO)} && npm run watch:install -- Work`);
  writeFileSync(plistPath(watchLabel(lab, REPO), agents), watchPlist(watchAgent(lab, TSX, REPO, {})));
  assert.deepEqual(watcherStatus("Home lab", lab, REPO, "darwin", agents), { on: true, command: null });
});

test("the scheduler lock is the outpost's own: one held in one folder doesn't hold up another", () => {
  const was = process.cwd();
  try {
    // Work's lock is held by another live process (this one's parent stands in for an open server).
    process.chdir(work);
    writeFileSync(SCHEDULER_LOCK, JSON.stringify({ pid: process.ppid, owner: "ui", started: processStart(process.ppid) }) + "\n");
    assert.equal(claimScheduler("watch"), false, "Work's watcher stands by while Work is open");
    process.chdir(lab);
    assert.equal(claimScheduler("watch"), true, "Home lab's watcher runs its jobs all the same");
    releaseScheduler();
  } finally { process.chdir(was); }
});

test("a sign-in code is printed for a terminal or for what says it reads the line (the star chart), else not", () => {
  assert.equal(SIGN_IN_LINK_ENV, "CAMP_SIGN_IN_LINK");
  assert.equal(printsSignInLink({}, true), true, "a terminal");
  assert.equal(printsSignInLink({}, false), false, "a pipe or a log file");
  assert.equal(printsSignInLink({}, undefined), false, "launchd: stdout is a file");
  assert.equal(printsSignInLink({ CAMP_SIGN_IN_LINK: "1" }, undefined), true, "started by the star chart or npm run ui");
  assert.equal(printsSignInLink({ CAMP_SIGN_IN_LINK: "0" }, false), false);
  // The line without a code: the star chart finds no link in it (and sends the plain address instead).
  assert.equal(signInLinkIn("🏕️  Outpost Work is up: http://localhost:4748/"), null);
});

test("the watch's log is moved aside once it's big, and only the last one is kept", () => {
  const log = join(scratch("log"), "watch.log");
  // As a run whose output is that file (launchd's), or this one, whose output isn't.
  const rotate = (path: string) => { const fd = openSync(path, "a"); try { return rotateWatchLog(path, 100, fd); } finally { closeSync(fd); } };
  assert.equal(rotateWatchLog(log, 100), false, "none yet");
  writeFileSync(log, "a".repeat(100));
  assert.equal(rotate(log), false, "not over the limit");
  writeFileSync(log, "b".repeat(101));
  assert.equal(rotateWatchLog(log, 100), false, "a run in a terminal leaves it");
  assert.equal(rotate(log), true);
  assert.ok(!existsSync(log), "the next run starts a new one");
  assert.equal(readFileSync(`${log}.1`, "utf8"), "b".repeat(101));
  writeFileSync(log, "c".repeat(101));
  assert.equal(rotate(log), true);
  assert.equal(readFileSync(`${log}.1`, "utf8"), "c".repeat(101), "the one before is let go");
  assert.deepEqual(readdirSync(dirname(log)), ["watch.log.1"]);
  // One that can't be moved never stops the watch.
  const stuck = join(scratch("stuck"), "watch.log");
  writeFileSync(stuck, "d".repeat(101));
  mkdirSync(join(`${stuck}.1`, "in the way"), { recursive: true });
  assert.equal(rotate(stuck), false);
  assert.equal(readFileSync(stuck, "utf8"), "d".repeat(101));
});

test("a line is only left out when this run writes to the log and it's the last thing there", () => {
  const log = join(scratch("last"), "watch.log");
  const fd = openSync(log, "a"), other = openSync(join(dirname(log), "elsewhere"), "a");
  const says = (text: string) => { writeFileSync(log, text); return logSaysLast("⏸  standing by.", log, fd); };
  try {
    assert.equal(says(""), false);
    assert.equal(says("⏸  standing by.\n"), true);
    assert.equal(says("ran a job\n⏸  standing by.\n"), true);
    assert.equal(says("⏸  standing by.\nran a job\n"), false, "something was said since");
    assert.equal(says("not ⏸  standing by.\n"), false, "the whole line, not its end");
    says("⏸  standing by.\n");
    assert.equal(logSaysLast("⏸  standing by.", log, other), false, "a terminal, or cron's mail, hasn't been told");
    assert.equal(logSaysLast("⏸  standing by.", join(dirname(log), "none"), fd), false);
  } finally { closeSync(fd); closeSync(other); }
});
