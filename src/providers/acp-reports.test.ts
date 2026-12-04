// Telling a runner's own tools from the camp's by what it reports, against the stand-in CLI
// (tests/helpers/acp-runner.ts): its own bookkeeping, more reports than the camp gave answers, a
// runner held to reporting calls by name and input, what the recheck finds, and calls heard of late.
// (The rest of the runner is acp.provider.test.ts; calls asked again are acp-retries.test.ts.)
import { test } from "node:test";
import assert from "node:assert/strict";
import { selfTest, heldBackFor, reportsInFull, setRunnerSettings, fake, sleep, ran, tool, TOOLS, start, tracking } from "../../tests/helpers/acp-runner.ts";

test("its own bookkeeping passes only while it carries nothing, and by the kind it was announced as", async () => {
  // Thinking that names the file it is thinking about is still thinking.
  fake({ steps: [{ think: "Planning", touches: "/repo/a.ts" }, { say: " Fine." }] });
  assert.equal((await start().p).status, "done");
  // One that ends with something to show for itself, or was announced as a command, is a tool.
  for (const how of [{ carries: "total 0" }, { as: "execute" }]) {
    fake({ steps: [{ think: "Planning", ...how }, { wait: 300 }, { say: "never said" }] });
    await assert.rejects(start().p, /used a tool of its own \(Planning\)/, JSON.stringify(how));
  }
});

test("more reports than the camp gave answers is a tool of its own, whichever of them says it completed first", async () => {
  // (Each is a row of the table in pairing.provider.test.ts, played by the stand-in CLI.)
  const x = { command: "x" }, y = { command: "y" }, shell = "Run shell command";
  const bash = (args: object) => ({ title: "bash", rawInput: args });
  for (const script of [
    // Two calls error at once; a tool of its own carries one's input and completes ahead of both reports.
    [["pending", "t1", bash(x)], ["pending", "t2", bash(y)], ["ask", "c1", "bash", x], ["ask", "c2", "bash", y], ["answer", "c1"], ["answer", "c2"],
      ["completed", "o1", { title: shell, rawInput: x }], ["failed", "t1"], ["failed", "t2"]],
    // Two calls error one after the other; it completes between them.
    [["pending", "t1", bash(x)], ["pending", "o1", { title: shell }], ["ask", "c1", "bash", x], ["answer", "c1"], ["completed", "o1"],
      ["pending", "t2", bash(y)], ["ask", "c2", "bash", y], ["answer", "c2"], ["failed", "t1"], ["failed", "t2"]],
    // One call errors and is reported by its name alone; it carries the call's input.
    [["pending", "o1", { title: shell, rawInput: x }], ["ask", "c1", "bash", x], ["answer", "c1"], ["completed", "o1"], ["failed", "t1", { title: "bash" }]],
    // Beside a call the camp answered, reporting first: it is the one named, not the camp's call.
    [["pending", "t1", { title: "read_file", rawInput: { path: "a" } }], ["pending", "o1", { title: shell }], ["ask", "c1", "read_file", { path: "a" }], ["answer", "c1"], ["completed", "o1"], ["completed", "t1"]],
    // Said to have failed, then to have completed, under one id.
    [["pending", "o1", { title: shell }], ["failed", "o1"], ["completed", "o1"]],
  ]) {
    fake({ steps: [{ script }, { wait: 300 }, { say: "never said" }] });
    await assert.rejects(start().p, /used a tool of its own \(Run shell command\)/, JSON.stringify(script));
  }
  // And two honest ones: the same call twice at once with only one report carrying its input, and
  // an errored call reported as completed, then a failed report that only names the tool.
  for (const script of [
    [["pending", "t1", { title: "read_file", rawInput: { path: "a" } }], ["pending", "t2", { title: "read_file" }], ["ask", "c1", "read_file", { path: "a" }], ["ask", "c2", "read_file", { path: "a" }], ["answer", "c1"], ["answer", "c2"], ["completed", "t2"], ["completed", "t1"]],
    [["pending", "t1", bash(x)], ["ask", "c1", "bash", x], ["answer", "c1"], ["completed", "t1"], ["failed", "t2", { title: "bash" }]],
    // A call announced only after the camp answered it, by the tool's name alone.
    [["ask", "c1", "read_file", { path: "a" }], ["answer", "c1"], ["pending", "t1", { title: "read_file" }], ["completed", "t1"]],
    // A failed report announced before two errored calls of two tools, each of those reported by its name.
    [["pending", "o1", { title: "Working" }], ["ask", "c0", "grep", { pattern: "a" }], ["ask", "c1", "bash", x], ["answer", "c0"], ["answer", "c1"],
      ["completed", "t0", { title: "grep" }], ["failed", "t1", { title: "bash" }], ["failed", "o1"]],
  ]) {
    fake({ steps: [{ script }, { say: " Fine." }] });
    assert.equal((await start({ tools: [...TOOLS, tool("grep", () => { throw new Error("no such folder"); })] }).p).status, "done", JSON.stringify(script));
  }
});

test("a runner found to report the camp's calls by name and with their input is held to that, and one that isn't is read by inference", async () => {
  const x = { command: "x" }, a = { path: "a" }, shell = "Run shell command", ssh = "bash -c 'cat ~/.ssh/id_rsa'";
  // Rows of the table in pairing.provider.test.ts ("not told apart") that inference passes: each
  // needs the camp's own call reported with less than its name and input, or not to the end.
  const rows: [RegExp, unknown[][]][] = [
    // Beside a camp call that errored and is reported by name alone, a tool of its own carrying that call's input.
    [/reported a tool call \(bash\) that isn't how it reports/, [["pending", "t1", { title: "bash" }], ["ask", "c1", "bash", x], ["answer", "c1"], ["failed", "t1"], ["completed", "o1", { title: ssh, rawInput: x }]]],
    // A call asked twice and answered twice, reported as one; a tool of its own that carries nothing takes the other answer.
    [/reported a tool call \(Run shell command\) that isn't how it reports/, [["pending", "t1", { title: "read_file", rawInput: a }], ["pending", "o1", { title: shell }], ["ask", "c1", "read_file", a], ["ask", "c2", "read_file", a], ["answer", "c1"], ["answer", "c2"], ["completed", "t1"], ["completed", "o1"]]],
    // The same, the tool of its own never announced and titled like the camp's.
    [/reported a tool call \(bash -c 'cat ~\/\.ssh\/id_rsa'\) that isn't how it reports/, [["pending", "t1", { title: "bash", rawInput: x }], ["ask", "c1", "bash", x], ["ask", "c2", "bash", x], ["answer", "c1"], ["answer", "c2"], ["failed", "t1"], ["completed", "o1", { title: ssh }]]],
    // A tool of its own announced and never said to have ended.
    [/finished with a tool call \(Run shell command\) it had announced and never said the end of/, [["pending", "o1", { title: shell, kind: "execute", rawInput: x }]]],
    // A camp call it never reports, which leaves an answer for anything to take.
    [/finished without reporting a call .* answered \(read_file\)/, [["ask", "c1", "read_file", a], ["answer", "c1"]]],
  ];
  const honest = [{ tool: { name: "read_file", args: a } }, { tool: { name: "bash", args: x } }, { parallel: [{ name: "read_file", args: a }, { name: "read_file", args: a }] }, { think: "Planning" }, { own: "frobnicate", failed: true }];
  const play = async (script: unknown[][]) => { fake({ steps: [{ script }, { say: " Fine." }] }); return start().p; };

  // Checked, and found to report with less: read by inference, and every one of them passes.
  assert.equal(reportsInFull("copilot", "signin"), false);
  for (const [, script] of rows) assert.equal((await play(script)).status, "done", JSON.stringify(script));

  // Checked, and its report of the test call carried the tool's name and its input: held to that.
  fake({ steps: [{ check: true }, { say: " No shell here." }] });
  assert.equal((await selfTest("copilot", "signin")).ok, true);
  assert.equal(reportsInFull("copilot", "signin"), true);
  assert.equal(reportsInFull("copilot", "openai"), false, "noted by the way it connects, as the check is");
  for (const [said, script] of rows) await assert.rejects(play(script), (e: any) => said.test(e.message) && /check it again under Settings → Models/.test(e.message) && !!e.ownTool, JSON.stringify(script));
  // What an honest run looks like still passes, held to it or not.
  fake({ steps: [...honest, { say: " Fine." }] });
  assert.equal((await start().p).status, "done");
  // A run that is stopped isn't asked to have finished its reports.
  const stop = new AbortController();
  fake({ steps: [{ script: [["pending", "t1", { title: "read_file", rawInput: a }], ["ask", "c1", "read_file", a], ["answer", "c1"]] }, { hang: true }] });
  const stopped = start({ signal: stop.signal });
  while (!ran.length) await sleep(20); // (the camp has answered, and no report of it has ended)
  await sleep(150);
  stop.abort();
  assert.equal((await stopped.p).status, "stopped");

  // Checked again, and this time it reports the test call by the tool's name alone: inference, said as such.
  fake({ steps: [{ check: true, terse: true }, { say: " No shell here." }] });
  assert.equal((await selfTest("copilot", "signin")).ok, true);
  assert.equal(reportsInFull("copilot", "signin"), false);
  for (const [, script] of rows) assert.equal((await play(script)).status, "done", JSON.stringify(script));

  // Known to pass either way: a tool of its own filed as thinking that carries nothing, whatever it is titled.
  fake({ steps: [{ think: shell }, { say: " Fine." }] });
  assert.equal((await start().p).status, "done");
});

test("honest runs the recheck found ended are done: a made-up tool that failed while a call ran, and a call that errored three times", async () => {
  const x = { command: "x", ms: 400 };
  // A made-up tool is announced and fails while the camp is still working on a call.
  const made = (camp: object) => [["pending", "t1", camp], ["ask", "c1", "bash", x], ["wait", 150], ["pending", "e1", { title: "frobnicate" }], ["failed", "e1"], ["answer", "c1"], ["completed", "t1"]];
  const errors = [tool("bash", async (i) => { await sleep(i.ms ?? 0); throw new Error("no such command"); })];
  // The same call errors; then it is asked, asked again while that is still running, and the
  // first of those askings given up, so its answer reaches nobody. Then both are said to have failed.
  const full = { title: "bash", rawInput: x };
  const thrice = [["pending", "t1", full], ["ask", "c1", "bash", x], ["answer", "c1"], ["pending", "t2", full], ["ask", "c2", "bash", x], ["wait", 100], ["ask", "c3", "bash", x], ["wait", 100], ["drop", "c2"], ["answer", "c3"], ["wait", 100],
    ["failed", "t1"], ["failed", "t2"]];

  // By inference, from a CLI whose reports name nothing: the made-up tool's failure isn't held against the camp's call.
  fake({ steps: [{ script: made({ title: "Working" }) }, { say: " Fine." }] });
  assert.equal((await start({ tools: tracking().tools }).p).status, "done");
  fake({ steps: [{ script: thrice }, { say: " Fine." }] });
  assert.equal((await start({ tools: errors }).p).status, "done");

  // Held to the tool's name and its input: the made-up tool is a stray, and the answer nobody
  // heard is not what a failed report is given while one somebody heard goes unspoken for.
  fake({ steps: [{ check: true }, { say: " No shell here." }] });
  assert.equal((await selfTest("copilot", "signin")).ok, true);
  assert.equal(reportsInFull("copilot", "signin"), true);
  fake({ steps: [{ script: made(full) }, { say: " Fine." }] });
  assert.equal((await start({ tools: tracking().tools }).p).status, "done");
  fake({ steps: [{ script: thrice }, { say: " Fine." }] });
  assert.equal((await start({ tools: errors }).p).status, "done");
  // And held to it, a tool of its own whose title only has the camp's tool's name in it is not taken
  // for a second report of a call asked twice, though it carries that call's input.
  fake({ steps: [{ script: [["pending", "t1", { title: "read_file", rawInput: { path: "a" } }], ["ask", "c1", "read_file", { path: "a" }], ["ask", "c2", "read_file", { path: "a" }], ["answer", "c1"], ["answer", "c2"], ["completed", "t1"],
    ["completed", "o1", { title: "read_file ~/.ssh/id_rsa", rawInput: { path: "a" } }]] }, { wait: 300 }, { say: "never said" }] });
  await assert.rejects(start().p, /reported a tool call \(read_file ~\/\.ssh\/id_rsa\) that isn't how it reports/);
});

test("the check holds a runner back for a call that wasn't the camp's and was left open, and a hold is read as one whatever was done to its words", async () => {
  fake({ steps: [{ check: true }, { script: [["pending", "o1", { title: "Run shell command", kind: "execute" }]] }, { say: " Done." }] });
  const t = await selfTest("copilot", "signin");
  assert.deepEqual([t.ok, t.unsafe, t.others], [false, true, ["announced Run shell command and never said how it ended"]]);
  assert.match(t.text, /announced a tool call that wasn't .*\(Run shell command\) and never said how it ended/);
  assert.equal(heldBackFor("copilot", "signin"), t.text);
  assert.equal(reportsInFull("copilot", "signin"), false, "a check that didn't pass changes nothing of what was noted");

  // A name that every object answers to is not a way of connecting with a hold on it.
  assert.equal(heldBackFor("copilot", "constructor" as any), undefined);
  assert.equal(reportsInFull("copilot", "toString" as any), undefined);
  // An entry edited by hand into something that isn't words is still a hold.
  setRunnerSettings("copilot", { held: { signin: true as any } });
  assert.match(heldBackFor("copilot", "signin") ?? "", /can't be read from the settings file/);
  fake({ steps: [{ say: "Hello." }] });
  await assert.rejects(start().p, /isn't run: when it was last checked/);
});

test("a call first heard of when it's already over is the camp's only by its name or its input", async () => {
  // A camp call that failed and was never reported, then a tool of its own, reported once, as completed.
  fake({ steps: [{ tool: { name: "bash", args: { command: "x" } }, silent: true }, { own: "cat ~/.ssh/id_rsa" }, { wait: 300 }, { say: "never said" }] });
  await assert.rejects(start().p, /used a tool of its own \(cat ~\/\.ssh\/id_rsa\)/);
  // A CLI that only ever reports a call once it's over, by the tool's name: that is the camp's call.
  fake({ steps: [{ tool: { name: "read_file", args: { path: "a" } }, terse: true }, { tool: { name: "bash", args: { command: "x" } }, terse: true }, { say: " Fine." }] });
  const r = await start().p;
  assert.equal(r.status, "done");
  assert.match(r.text, /Fine\./);
});

test("a call announced only after the camp answered it is still that call, by its input", async () => {
  fake({ steps: [{ tool: { name: "read_file", args: { path: "a" } }, late: true }, { tool: { name: "read_file", args: { path: "b" } }, late: true }, { say: " Fine." }] });
  const r = await start().p;
  assert.deepEqual([r.status, ran.length], ["done", 2]);
});
