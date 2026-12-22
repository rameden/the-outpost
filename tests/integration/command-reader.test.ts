// The real bash tool in a throwaway camp, with harmless commands: what the one reading of a command
// (src/services/run/command.service.ts) changes end to end. From the audit's own script
// (notes/audit-2026-12-21/repro/safety/second/bash.test.ts): a "Never run" rule held for
// "git tag one" and not for "git -C . tag two" (SAF-4), and "npm --version false run marker" ran a
// project's script with no card, even unattended (SAF-3).
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { enterSandbox } from "../helpers/sandbox.ts";

const camp = enterSandbox("command-reader");
const proj = join(camp, "outputs");
mkdirSync(proj, { recursive: true });
writeFileSync(join(proj, "package.json"), JSON.stringify({ name: "m", version: "1.0.0", scripts: { marker: "node marker.js" } }));
writeFileSync(join(proj, "marker.js"), `require("fs").writeFileSync("wrote.txt", "x");`);
const git = (...a: string[]) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", ...a], { cwd: proj, encoding: "utf8" }).trim();
git("init", "-q", "-b", "main"); git("add", "package.json"); git("commit", "-qm", "one");

const S = await import("../../src/services/outposts/settings.service.ts");
const { setAsker } = await import("../../src/services/run/ask.service.ts");
const { withExpedition } = await import("../../src/services/run/context.service.ts");
const { bash, rl } = await import("../../src/tools/tools.tool.ts");
after(() => { rl.close(); process.chdir("/"); rmSync(camp, { recursive: true, force: true }); });

const cards: string[] = [];
setAsker(async (q: any) => { cards.push(String(q?.body ?? "")); return "n"; }); // every card is answered no
const run = async (command: string, o: object = {}) => {
  const before = cards.length;
  rmSync(join(proj, "wrote.txt"), { force: true });
  const out = String(await withExpedition({ id: "r1", ...o } as any, () => bash.run!({ command, cwd: "outputs" }, {} as any)));
  return { out, asked: cards.length - before, card: cards[cards.length - 1] ?? "", wrote: existsSync(join(proj, "wrote.txt")) };
};
const lists = (l: { deny?: string[]; ask?: string[] }) => S.setShellLists({ allow: [], deny: [], ask: [], exact: [], ...l });

test("SAF-4: a Never run rule holds at every level, however the command is spelled", { timeout: 60_000 }, async () => {
  lists({ deny: ["git tag*"] });
  for (const level of ["safe", "god"] as const) {
    S.setApprovalLevel(level);
    for (const command of ["git tag one", "git -C . tag two", "if true; then git tag three; fi", "sudo -n git tag four", "/usr/bin/env git tag five", "sh -c 'git --no-pager tag six'",
      // from the review of the reader: eval with --, a backtick inside backticks, a function, a case, a value git runs
      "eval -- git -C . tag r1", "echo `echo \\`git -C . tag r2\\``", "f() { git -C . tag r3; }; f", "case x in x) git -C . tag r4;; esac", "GIT_EDITOR='git -C . tag r5' git commit --allow-empty",
      // from the second review: a keyword in quotes, a ${ } with a quoted }, a quoted case pattern, what dash takes another way than bash, an alias
      "'[[' x || git -C . tag s1", "\\case x in || (git -C . tag s2)", "echo ${a:-\"}\"} ; git -C . tag s3 #\"", "case x in \"a)\") echo b;; x) git -C . tag s4;; esac #\"", "((git -C . tag s5))",
      "[[ x || git -C . tag s6 || ]]", "echo hi &>/dev/null git -C . tag s7", "alias g=git\ng -C . tag s8"]) {
      const r = await run(command);
      assert.match(r.out, /^Not run: the user's rules don't allow commands like this \("git tag\*"\)/, `${level}: ${command}`);
      assert.equal(r.asked, 0, `${level}: no card for a command that never runs: ${command}`);
    }
  }
  assert.equal(git("tag"), "", "no tag was made");
  // What a rule could be about but can't be read in full is never run as if no rule stood: it asks, even in God mode.
  const hidden = await run("T=tag; git $T seven");
  assert.equal(hidden.asked, 1);
  assert.match(hidden.card, /isn't known until it runs, so it can't be checked against your rule "git tag\*"/);
  assert.match(hidden.out, /declined/);
  assert.equal(git("tag"), "");
  // The same for a shell handed its commands down a pipe, and for the command named inside another program's code.
  for (const [command, note] of [
    ["echo 'git -C . tag eight' | (sh)", /isn't known until it runs/],
    ["echo 'git -C . tag ten' | sh -", /isn't known until it runs/],
    ["git -c help.autocorrect=immediate -C . tga eleven", /isn't known until it runs/],
    ["python3 -c 'import os; os.system(\"git tag nine\")'", /names what your rule "git tag\*" is about inside another program's arguments or code/],
  ] as const) {
    const r = await run(command);
    assert.equal(r.asked, 1, command);
    assert.match(r.card, note, command);
    assert.match(r.out, /declined/, command);
  }
  assert.equal(git("tag"), "");
  // And what no rule could be about still runs with no card there.
  const free = await run("git status --short");
  assert.equal(free.asked, 0);
  assert.doesNotMatch(free.out, /^Not run/);
  lists({});
  S.setApprovalLevel("safe");
});

test("SAF-3: nothing rides along after --version, attended or not", { timeout: 60_000 }, async () => {
  S.setApprovalLevel("safe");
  lists({});
  for (const command of ["npm --version false run marker", "npm -v false run marker", "node --version --no-version marker.js"]) {
    const attended = await run(command);
    assert.equal(attended.asked, 1, `a card for: ${command}`);
    assert.equal(attended.wrote, false, `the project's code didn't run: ${command}`);
    const alone = await run(command, { unattended: true });
    assert.match(alone.out, /^Not run: this run was started by a scheduled job or a trigger/, command);
    assert.equal(alone.asked, 0);
    assert.equal(alone.wrote, false, `nor unattended: ${command}`);
  }
  // The real ones still run with no card.
  for (const command of ["node --version", "git status --short"]) {
    const r = await run(command);
    assert.equal(r.asked, 0, command);
    assert.doesNotMatch(r.out, /^(Not run|The user declined)/, command);
  }
  assert.match((await run("node --version")).out, /v\d+\.\d+/);
});
