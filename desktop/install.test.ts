import { test } from "node:test";
import assert from "node:assert/strict";
import { APPLICATIONS, BUNDLE_ID, askedAbout, askedNote, cantWrite, checkoutOf, folderFrom, fromWorktree, isApplications, mainCheckoutFrom, planFor, runningFrom } from "./install.ts";

const HOME = "/Users/someone";
const AT = `${HOME}/code/outpost`;
const record = (over: Record<string, unknown> = {}) => `${JSON.stringify({ electron: "45.5.0", icon: "1 2", loader: "abc", checkout: AT, version: "1.0.0", id: BUNDLE_ID, ...over }, null, 2)}\n`;

test("folderFrom: /Applications unless told, and a folder given is taken as typed", () => {
  assert.deepEqual(folderFrom([], HOME, AT), { folder: APPLICATIONS });
  assert.deepEqual(folderFrom(["--to", "/tmp/apps"], HOME, AT), { folder: "/tmp/apps" });
  assert.deepEqual(folderFrom(["--to=/tmp/apps/"], HOME, AT), { folder: "/tmp/apps" });
  assert.deepEqual(folderFrom(["--to", "~/Applications"], HOME, AT), { folder: `${HOME}/Applications` });
  assert.deepEqual(folderFrom(["--to", "~"], HOME, AT), { folder: HOME });
  assert.deepEqual(folderFrom(["--to", "../apps"], HOME, AT), { folder: `${HOME}/code/apps` });
});

test("folderFrom: anything else is said not to be understood, and nothing is guessed", () => {
  for (const args of [["--to"], ["--to="], ["/tmp/apps"], ["--force"], ["--to", "/a", "extra"]]) {
    const got = folderFrom(args, HOME, AT);
    assert.ok("wrong" in got && /--to <folder>/.test(got.wrong), args.join(" "));
  }
});

test("isApplications: the system's folder and your own, and folders inside them", () => {
  for (const folder of ["/Applications", "/Applications/Utilities", `${HOME}/Applications`, `${HOME}/Applications/Mine`]) assert.equal(isApplications(folder, HOME), true, folder);
  for (const folder of ["/tmp/apps", "/Applications2", `${HOME}/ApplicationsOld`, `${HOME}/code`, "/Users/other/Applications"]) assert.equal(isApplications(folder, HOME), false, folder);
});

test("mainCheckoutFrom: a linked worktree names the main checkout, the main checkout names none", () => {
  assert.equal(mainCheckoutFrom(`${AT}/.git`, `${AT}/.git`), null);
  assert.equal(mainCheckoutFrom(`${AT}/.git/worktrees/side`, `${AT}/.git`), AT);
  assert.equal(mainCheckoutFrom("/srv/outpost.git/worktrees/side", "/srv/outpost.git"), "/srv/outpost.git");
  assert.equal(mainCheckoutFrom("", ""), null); // no git, or not a repository
});

test("runningFrom: the app is open when a process runs from inside it", () => {
  const ps = [
    "/Applications/Outpost.app/Contents/MacOS/Outpost",
    "/Applications/Outpost.app/Contents/Frameworks/Electron Helper.app/Contents/MacOS/Electron Helper --type=gpu-process",
    "/usr/bin/tail -f /Users/someone/Applications/Outpost.app/log",
  ].join("\n");
  assert.equal(runningFrom(ps, "/Applications/Outpost.app"), true);
  assert.equal(runningFrom(ps, `${HOME}/Applications/Outpost.app`), false);
  assert.equal(runningFrom(ps, "/Applications/Outpost"), false);
  assert.equal(runningFrom("", "/Applications/Outpost.app"), false);
});

test("checkoutOf: only a record with Outpost's id is one of ours", () => {
  assert.equal(checkoutOf(record()), AT);
  for (const other of [null, "", "not json", "null", "{}", record({ id: "com.example.outpost" }), record({ checkout: 4 })]) assert.equal(checkoutOf(other), null, String(other));
});

test("planFor: put it in when nothing is there", () => {
  assert.equal(planFor({ built: record(), there: false, record: null, sound: false, open: false }), "put");
});

test("planFor: the app as built is left alone, open or not, so macOS has no new app to ask about", () => {
  assert.equal(planFor({ built: record(), there: true, record: record(), sound: true, open: false }), "same");
  assert.equal(planFor({ built: record(), there: true, record: record(), sound: true, open: true }), "same");
});

test("planFor: one that differs is replaced, but never while it's open", () => {
  const built = record({ electron: "46.0.0" });
  assert.equal(planFor({ built, there: true, record: record(), sound: true, open: false }), "replace");
  assert.equal(planFor({ built, there: true, record: record(), sound: true, open: true }), "quit");
  // The same record with a signature that no longer holds is a damaged copy.
  assert.equal(planFor({ built: record(), there: true, record: record(), sound: false, open: false }), "replace");
  // One made in another checkout is still ours to replace.
  assert.equal(planFor({ built: record(), there: true, record: record({ checkout: "/elsewhere" }), sound: true, open: false }), "replace");
});

test("planFor: an Outpost.app this command didn't make is left alone", () => {
  for (const other of [null, "{}", record({ id: "com.example.outpost" })]) {
    assert.equal(planFor({ built: record(), there: true, record: other, sound: true, open: false }), "foreign", String(other));
  }
});

test("askedAbout: the folders macOS asks about, and only inside your own home", () => {
  assert.equal(askedAbout(`${HOME}/Documents/GitHub/outpost`, HOME), "Documents");
  assert.equal(askedAbout(`${HOME}/Desktop/outpost`, HOME), "Desktop");
  assert.equal(askedAbout(`${HOME}/Downloads/outpost`, HOME), "Downloads");
  assert.equal(askedAbout(AT, HOME), null);
  assert.equal(askedAbout(`${HOME}/DocumentsOld/outpost`, HOME), null);
  assert.equal(askedNote(AT, HOME), null);
  assert.match(askedNote(`${HOME}/Documents/outpost`, HOME) ?? "", /your Documents folder/);
});

test("fromWorktree: names the worktree, the folder, and the main checkout to run it in", () => {
  const said = fromWorktree(`${AT}/.claude/worktrees/side`, AT, APPLICATIONS);
  assert.ok(said.includes(`${AT}/.claude/worktrees/side`) && said.includes("/Applications") && said.endsWith(AT) && /npm run app:install/.test(said));
});

test("cantWrite: says why, that sudo isn't used, and names your own Applications folder for /Applications", () => {
  const system = cantWrite(APPLICATIONS, HOME, "EACCES");
  assert.ok(/\/Applications/.test(system) && /EACCES/.test(system) && /sudo/.test(system) && /--to ~\/Applications/.test(system));
  assert.ok(!/--to ~\/Applications/.test(cantWrite(`${HOME}/Applications`, HOME, "EACCES")));
  assert.match(cantWrite("/tmp/locked", HOME, "EACCES"), /\/tmp\/locked.*~\/Applications does as well/);
});
