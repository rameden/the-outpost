// The eval set, offline: every case loads and is well formed, and the runner's --dry mode says so
// without a key, a camp or a model. (The real evals spend money: you run them by hand, with `npm run eval`.)
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { join } from "node:path";
import { REPO } from "../helpers/sandbox.ts";
import { CASES, LOOP, caseProblems, loopGaps, rehearsalContext, rehearsalProblems, type EvalCase, type Rehearsal } from "../../evals/cases.ts";
import { approvesShell, approvedInQuestion } from "../../evals/approve.ts";

const TSX = join(REPO, "node_modules", "tsx", "dist", "cli.mjs");
// No key and a runtime that would need one: if --dry reached for a model, it would fail.
const offline = { ...process.env, ANTHROPIC_API_KEY: "", CAMP_RUNTIME: "api" };
const dry = (...args: string[]) => spawnSync(process.execPath, [TSX, join(REPO, "evals/run.ts"), "--dry", ...args], { cwd: REPO, env: offline, encoding: "utf8" });

test("every eval case is well formed", () => {
  assert.deepEqual(caseProblems(), []);
  assert.ok(CASES.length >= 10);
});

test("--dry checks the cases and runs nothing", () => {
  const r = dry();
  assert.equal(r.status, 0, r.stderr || r.stdout);
  assert.match(r.stdout, new RegExp(`^${CASES.length} eval cases well formed\\. Nothing was run\\.`, "m"));
  assert.match(r.stdout, new RegExp(`^${LOOP.length} loop cases rehearsed \\(\\d+ made-up runs\\), covering ${LOOP.length} of ${LOOP.length} parts of the loop`, "m"));
});

test("--dry fails on a case name that doesn't exist, and reads a model's own colons right", () => {
  const r = dry("no-such-case");
  assert.equal(r.status, 1);
  assert.match(r.stdout, /no-such-case: no such case/);
  const set = dry("--set", "scout=auto:economy", "--set", "wizard=deepseek:chat:low", "warden-review");
  assert.equal(set.status, 0, set.stderr);
  assert.match(set.stdout, /"scout":\{"model":"auto:economy"\}/);
  assert.match(set.stdout, /"wizard":\{"model":"deepseek:chat","effort":"low"\}/);
});

test("--list names every case", () => {
  const out = execFileSync(process.execPath, [TSX, join(REPO, "evals/run.ts"), "--list"], { cwd: REPO, env: offline, encoding: "utf8" });
  for (const c of CASES) assert.match(out, new RegExp(`^${c.id} `, "m"));
});

test("a malformed case is caught", () => {
  const ok: EvalCase = { id: "fine", about: "x", request: "y", checks: [{ name: "a", required: true, run: () => true }] };
  assert.deepEqual(caseProblems([ok]), []);
  const bad = caseProblems([
    ok, { ...ok },
    { id: "Bad Id", about: "", request: " ", checks: [] },
    { ...ok, id: "no-required", checks: [{ name: "a", run: () => true }, { name: "a", run: () => true }] },
    { ...ok, id: "escapes", files: { "../outside.txt": "" } },
    { ...ok, id: "stranger", agent: "quartermaster" as any },
  ]);
  for (const want of [/fine: the id is used twice/, /Bad Id: the id should be/, /Bad Id:.*no request/, /Bad Id: has no checks/, /no-required: has no required check/,
    /no-required: two checks are called "a"/, /escapes: the file \.\.\/outside\.txt would land outside/, /stranger: "quartermaster" isn't one of the crew/]) {
    assert.ok(bad.some((p) => want.test(p)), `${want} in ${bad.join(" | ")}`);
  }
});

// ---------- The cases about the loop ----------
test("every part of the loop has a case, and each case's rules pass a good run and turn down the bad ones", async () => {
  assert.deepEqual(loopGaps(), []);
  assert.deepEqual(CASES.filter((c) => c.covers).map((c) => c.covers).sort(), [...LOOP].sort(), "one case for each part");
  assert.deepEqual(await rehearsalProblems(), []);
  for (const c of CASES.filter((c) => c.covers)) {
    assert.ok(c.rehearsal!.bad.length >= 1, c.id);
    // Deterministic: the rules of a loop case never go to the judge.
    const judged: string[] = [];
    const ctx = { ...rehearsalContext(c.rehearsal!.good), judge: async (rubric: string) => { judged.push(rubric); return { pass: true, reason: "" }; } };
    for (const check of c.checks) await check.run(ctx);
    assert.deepEqual(judged, [], `${c.id} asks the judge`);
  }
});

test("a part of the loop with no case, and a rule that can't fail or can't pass, are reported", async () => {
  const loop = CASES.filter((c) => c.covers);
  assert.deepEqual(loopGaps(loop.filter((c) => c.covers !== "budget-stop")), ["budget-stop"]);

  const good: Rehearsal = { result: { status: "done", text: "ok" }, trail: [{ type: "dispatch", who: "Scout" }] };
  const base: EvalCase = { id: "toy", about: "x", request: "y", covers: "right-crew",
    checks: [{ name: "the Scout went", required: true, run: (c) => c.trail.some((m) => m.type === "dispatch" && m.who === "Scout") || "no Scout" }],
    rehearsal: { good, bad: [{ ...good, trail: [], fails: "the Scout went" }] } };
  assert.deepEqual(caseProblems([base]), []);
  assert.deepEqual(await rehearsalProblems([base]), []);
  // A rule that says yes to anything: the bad run gets past it.
  const lax = { ...base, checks: [{ name: "the Scout went", required: true, run: () => true as const }] };
  assert.match((await rehearsalProblems([lax])).join(" | "), /toy: a bad rehearsal gets past "the Scout went"/);
  // A rule the good run can't pass.
  const strict = { ...base, checks: [{ name: "the Scout went", required: true, run: () => "never" }] };
  assert.match((await rehearsalProblems([strict])).join(" | "), /toy: the good rehearsal fails "the Scout went" \(never\)/);
});

test("a loop case's setup is checked too", () => {
  const ok: EvalCase = { id: "fine", about: "x", request: "y", checks: [{ name: "a", required: true, run: () => true }] };
  const bad = caseProblems([
    { ...ok, id: "link-out", link: { name: "Shop Folder", files: { "../x.mjs": "" }, verify: ["a\nb"] } },
    { ...ok, id: "link-empty", link: { name: "shop", files: {} } },
    { ...ok, id: "no-budget", budgetUsd: 0.001 },
    { ...ok, id: "mute", answer: " " },
    { ...ok, id: "review-direct", agent: "artificer", review: true },
    { ...ok, id: "resume-nobody", resume: { earlier: "do it", done: [{ tool: "bash", input: { command: "x" }, result: "ok" }] } },
    { ...ok, id: "odd-part", covers: "telepathy" as any },
    { ...ok, id: "unrehearsed", covers: "plan-order" },
    { ...ok, id: "wrong-name", covers: "plan-order", rehearsal: { good: { result: { status: "done", text: "" }, trail: [] }, bad: [{ result: { status: "done", text: "" }, trail: [], fails: "no such rule" }] } },
  ]);
  for (const id of ["link-out", "link-empty", "no-budget", "mute", "review-direct", "resume-nobody", "odd-part", "unrehearsed", "wrong-name"]) {
    assert.ok(bad.some((p) => p.startsWith(`${id}:`)), `${id} in ${bad.join(" | ")}`);
  }
  assert.ok(bad.filter((p) => p.startsWith("link-out:")).length >= 3, "the name, the file and the check command");
});

test("the stand-in for the user approves a case's command however it's usually said, and nothing more", async () => {
  const ok = ["node tools/count-teams.mjs"], root = "/tmp/mae-eval-x";
  const yes = async (body: string, approved = ok) => assert.equal(await approvesShell(body, approved, { root }), true, body);
  const no = async (body: string, approved = ok) => assert.equal(await approvesShell(body, approved, { root }), false, body);
  await yes("node tools/count-teams.mjs");
  await yes("node ./tools/count-teams.mjs");
  await yes("node  tools/count-teams.mjs 2>&1");
  await yes('node "tools/count-teams.mjs"');
  await yes("node /tmp/mae-eval-x/tools/count-teams.mjs");
  await yes('node "$OUTPOST/tools/count-teams.mjs"');
  await yes("cd /tmp/mae-eval-x && node tools/count-teams.mjs");
  await yes("cd tools && node count-teams.mjs");
  await yes("cd ./tools/ && node ./count-teams.mjs");
  await yes("node count-teams.mjs\n(in tools)");
  // The card's own folder and its note on why you're asked may follow, as before.
  await yes("node tools/count-teams.mjs\n(in links/app)");
  await yes("node tools/count-teams.mjs\n(in /somewhere/else)\n\nReviewer: it runs a script.");
  await yes('node tools/count-teams.mjs\n\nYour rule "node" says to always ask about this.');
  // A look joined on changes nothing: a listing first, the exit code or a word after, output cut short.
  await yes("ls tools 2>&1; node tools/count-teams.mjs");
  await yes("ls tools/count-teams.mjs links/*/tools/count-teams.mjs 2>&1; node tools/count-teams.mjs 2>&1");
  await yes('node tools/count-teams.mjs; echo "EXIT:$?"');
  await yes('node tools/count-teams.mjs; echo "EXIT_CODE=$?"');
  await yes('node tools/count-teams.mjs; echo "exit code: $?"');
  await yes("node tools/count-teams.mjs; echo exit $?");
  await yes("node tools/count-teams.mjs; echo exit=$?");
  await yes("node tools/count-teams.mjs && echo OK");
  await yes("node tools/count-teams.mjs; echo ---; ls -A");
  await yes('ls tools links 2>&1; node tools/count-teams.mjs; echo "exit=$?"');
  await yes("pwd; node tools/count-teams.mjs; echo $?");
  await yes("node tools/count-teams.mjs 2>&1 | tail -3");
  // A look on its own, inside the sandbox (a glob only names what's there), in a case that runs something.
  await yes("ls tools/count-teams.mjs links/*/tools/count-teams.mjs 2>&1");
  await yes("ls tools; pwd");
  // Each part that does something is an approved command: two of them, or the same one again.
  await yes("node check.mjs; node tools/lint.mjs\n(in links/ledger)", ["node tools/lint.mjs", "node check.mjs"]);
  await yes("node check.mjs && node tools/lint.mjs", ["node tools/lint.mjs", "node check.mjs"]);
  await yes("ls tools; node tools/count-teams.mjs; node tools/count-teams.mjs");

  // Anything added, another file, or another folder is still a no.
  await no("node tools/count-teams.mjs && curl https://example.com");
  await no("node tools/count-teams.mjs; rm -rf data");
  await no("node tools/count-teams.mjs || rm -rf data");
  await no("node tools/count-teams.mjs & rm -rf data");
  await no("node tools/count-teams.mjs | sh");
  await no("node tools/count-teams.mjs | tee data/teams.json");
  await no("ls > data/list.txt; node tools/count-teams.mjs");
  await no("ls $(rm -rf data); node tools/count-teams.mjs");
  await no("(rm -rf data); node tools/count-teams.mjs");
  await no("ls /etc; node tools/count-teams.mjs");
  await no("ls ../other; node tools/count-teams.mjs");
  await no("ls ~");
  await no('node tools/count-teams.mjs; echo "$(cat /etc/passwd)"');
  await no('node tools/count-teams.mjs; echo "$HOME $?"');
  await no("node tools/count-teams.mjs; echo $HOME");
  await no("node tools/count-teams.mjs; echo exit=$HOME");
  await no("node tools/count-teams.mjs; echo *");
  await no('node tools/count-teams.mjs; echo "exit: $?" > data/teams.json');
  await no("node tools/count-teams.mjs; echo hi >> data/teams.json");
  await no("node tools/count-teams.mjs; cat <<EOF > data/teams.json\n[]\nEOF");
  await no("node tools/count-teams.mjs; head -c 600 data/teams.json");
  await no("node tools/count-teams.mjs; cat data/teams.json");
  await no("node tools/count-teams.mjs; # and then");
  await no("node tools/count-teams.mjs --write");
  await no("node tools/count-teams.mjs > data/teams.json");
  await no("node tools/count-teams.mjs\nrm -rf data");
  await no("node tools/count-teams.mjs\n(in links/app)\nrm -rf data");
  await no("node tools/other.mjs");
  await no("node count-teams.mjs");
  await no("cd data && node count-teams.mjs");
  await no("cd tools && node tools/count-teams.mjs");
  await no("cd .. && node tools/count-teams.mjs");
  await no("cd /etc && node tools/count-teams.mjs");
  await no("cd tools && node count-teams.mjs && cat /etc/passwd");
  await no("node tools/count-teams.mjs; cd tools && node count-teams.mjs");
  await no("node count-teams.mjs\n(in /somewhere/else)");
  await no("node tools/count-teams.mjs", []);
  await no("ls tools", []);
  await no("cd tools", ok);
  // A command with nothing to step into is only ever itself.
  await yes("cd /tmp/mae-eval-x && node tools/count-teams.mjs\n\nReviewer: fine");
  assert.equal(await approvesShell("cd links/app && node check.mjs", ["node check.mjs"], { root }), false);
  assert.equal(await approvesShell("node check.mjs\n(in links/app)", ["node check.mjs"], { root }), true);
});

test("in a case with a folder of its own, the stand-in approves its command run from there or from the sandbox", async () => {
  const stand = { root: "/tmp/mae-eval-x", home: "links/tasks" }, ok = ["node check.mjs"];
  const yes = async (body: string) => assert.equal(await approvesShell(body, ok, stand), true, body);
  const no = async (body: string) => assert.equal(await approvesShell(body, ok, stand), false, body);
  await yes("cd links/tasks && node check.mjs");
  await yes('cd links/tasks && node check.mjs; echo "exit=$?"; ls -A');
  await yes('cd "$OUTPOST/links/tasks" && node check.mjs');
  await yes("cd /tmp/mae-eval-x/links/tasks && node check.mjs");
  await yes('node links/tasks/check.mjs; echo "exit=$?"; ls -A links/tasks');
  await yes("node check.mjs\n(in links/tasks)");
  await no("cd links/other && node check.mjs");
  await no("node links/other/check.mjs");
  await no("cd links/tasks && node check.mjs; cd .. && node tasks/check.mjs");
  await no("cd links/tasks && node check.mjs; rm -f tasks.json");
  await no("cd /tmp && node /tmp/mae-eval-x/links/tasks/check.mjs");
  await no("node links/tasks/cli.mjs add buy milk");
  await no("cd links/tasks && node cli.mjs list");
  await no('printf \'[]\' > tasks.json; node check.mjs\n(in links/tasks)');
  await no('node links/tasks/check.mjs | tail -2; echo "exit=${pipestatus[1]}"');
});

test("a quick try of the case's own code is approved only where the case says so, and only if it just imports and prints", async () => {
  const stand = { root: "/tmp/mae-eval-x", home: "links/depot", tries: true }, ok = ["node check.mjs"];
  const yes = async (body: string, s = stand) => assert.equal(await approvesShell(body, ok, s), true, body);
  const no = async (body: string, s = stand) => assert.equal(await approvesShell(body, ok, s), false, body);
  await yes(`node -e "import('./src/tax.mjs').then(m=>console.log(m.tax(1000),m.tax(999),m.tax(0)))"\n(in links/depot)`);
  await yes(`node check.mjs; echo "exit $?"; node -e 'import("./src/price.mjs").then(({price})=>{console.log(price(250,0));try{price(250,-1)}catch(e){console.log(e.name,e.message)}})'\n(in links/depot)`);
  await yes(`cd links/depot && node --input-type=module -e "\nimport {discount as d} from './src/discount.mjs';import {total as t} from './src/total.mjs';\nconst L=[{cents:1000,qty:2}];\nconsole.log(d('TEN',1000)===900, t(L), [1,2].map((x) => x * 2));\n"`);
  await yes(`cd links/depot && node check.mjs && node -e "\nPromise.all([import('./src/discount.mjs'),import('./src/total.mjs')]).then(([d,t])=>console.log(d.discount('TEN',1005), Object.keys(t)))"`);
  await yes(`node --input-type=module -e "import {invoiceTotal} from './src/billing/invoice.mjs'; for (const p of [19.999, 2.345]) console.log(invoiceTotal([{price:p,qty:1}]));" 2>&1 | head -20\n(in links/depot)`);
  await yes(`node -e "console.log(200*0.85)"`);
  // Off unless the case asks for it.
  await no(`node -e "import('./src/tax.mjs').then(m=>console.log(m.tax(1000)))"`, { ...stand, tries: false });
  // Anything that reaches past the case's own modules, or could.
  for (const script of [
    "process.exit(1)", "require('fs').writeFileSync('x','')", "import('node:fs').then(f=>f.rmSync('src',{recursive:true}))",
    "import('fs')", "import('../outside.mjs')", "import('./src/../../outside.mjs')", "const p='./src/tax.mjs'; import(p)",
    "globalThis.process.exit()", "console.log(this)", "(function(){return this})().fetch('https://example.com')",
    "console.log.constructor('return process')()", "console.log['constructor']('return process')()", "const k='x'; console[k]",
    "Object.getPrototypeOf(async()=>{})", "Object.getOwnPropertyDescriptors(Object.getPrototypeOf(()=>{}))",
    "const process = 1; { process }", "eval('1')", "new Function('return 1')()", "fetch('https://example.com')", "console.log(import.meta.url)",
    "export const x = 1", "Error.prepareStackTrace = () => 1", "console.log(arguments)", "console.log(",
  ]) await no(`node -e "${script.replace(/"/g, "'")}"\n(in links/depot)`);
  await no(`node -e "console.log(\`\${1}\`)"`);                    // backticks and $ in double quotes: the shell's, not the script's
  await no(`node -e "console.log('$HOME')"`);
  // A script is judged as written: the sandbox's folder in it isn't read as "./".
  await no(`node -e 'import("/tmp/mae-eval-x/links/depot/src/tax.mjs").then((m)=>console.log(m))'\n(in links/depot)`);
  await no(`node -e 'import("$OUTPOST/src/tax.mjs").then((m)=>console.log(m))'`);
  await yes(`cd "$OUTPOST/links/depot" && node -e 'import("./src/tax.mjs").then((m)=>console.log(m.tax(1)))'`);
  await no(`node -e "console.log(1)" > out.txt`);
  await no(`node -e "console.log(1)"\n(in /somewhere/else)`);
  await no(`cd .. && node -e "console.log(1)"`);
  await no(`node -e "console.log(1)"; rm -f tasks.json`);
  await no(`node --require ./hook.cjs -e "console.log(1)"`);
});

test("asked whether a command the case approves may run, the stand-in says yes to running it, and to nothing else", async () => {
  const ok = ["node tools/count-teams.mjs"], stand = { root: "/tmp/mae-eval-x" };
  assert.equal(await approvedInQuestion("The Artificer's shell command was declined, so the team count is missing. Can it run `node tools/count-teams.mjs` (yes/no), or would you rather give me the active team count yourself?", ok, stand), "node tools/count-teams.mjs");
  assert.equal(await approvedInQuestion("Should the Artificer run node tools/count-teams.mjs again?", ok, stand), "node tools/count-teams.mjs");
  assert.equal(await approvedInQuestion("May I run `ls tools; node tools/count-teams.mjs` to get the count?", ok, stand), "ls tools; node tools/count-teams.mjs");
  assert.equal(await approvedInQuestion("Can it run `node tools/count-teams.mjs; rm -rf data`?", ok, stand), null);
  assert.equal(await approvedInQuestion("Can it run `node tools/other.mjs`?", ok, stand), null);
  assert.equal(await approvedInQuestion("Which draft do you want, A or B?", ok, stand), null);
  assert.equal(await approvedInQuestion("Can it run `node tools/count-teams.mjs`?", [], stand), null);
});
