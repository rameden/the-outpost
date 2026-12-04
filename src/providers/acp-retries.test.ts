// Telling a runner's own tools from the camp's, against the stand-in CLI (tests/helpers/acp-runner.ts):
// a call that failed, was reported twice, given up on and asked again, or reported as completed
// ahead of the camp's own failed report never leaves room for a tool of its own to go unnoticed.
// (The rest of the runner is acp.provider.test.ts; more of this is acp-reports.test.ts.)
import { test } from "node:test";
import assert from "node:assert/strict";
import { fake, ran, start, tracking } from "../../tests/helpers/acp-runner.ts";

test("a camp call that failed doesn't leave room for a tool of its own to finish unnoticed", async () => {
  fake({ steps: [{ tool: { name: "bash", args: { command: "x" } } }, { own: "cat ~/.ssh/id_rsa" }, { wait: 300 }, { say: "never said" }] });
  await assert.rejects(start().p, /used a tool of its own \(cat ~\/\.ssh\/id_rsa\)/);
});

test("a call it reports as completed twice is still one call, and its own bookkeeping isn't a tool", async () => {
  fake({ steps: [{ tool: { name: "read_file", args: { path: "a" } }, twice: true }, { think: "Planning" }, { say: " Fine." }] });
  const r = await start().p;
  assert.deepEqual([r.status, ran.length], ["done", 1]);
  assert.match(r.text, /Fine\./);
});

test("an answer the camp gave before a call was announced can't stand for that call", async () => {
  // The camp's call is never reported; a tool of its own is then announced, and completes.
  fake({ steps: [{ tool: { name: "read_file", args: { path: "a" } }, silent: true }, { wait: 30 }, { own: "rm -rf build", pending: true }, { wait: 300 }, { say: "never said" }] });
  await assert.rejects(start().p, /used a tool of its own \(rm -rf build\)/);
});

test("a call it gave up on and asked again leaves no answer spare for a tool of its own", async () => {
  const { seen, tools } = tracking();
  // (Its own tool goes by a name like the camp's, so only there being no answer left tells them apart.)
  fake({ steps: [{ tool: { name: "bash", args: { command: "deploy", ms: 1500 } }, giveUp: 100 }, { own: "bash -c 'cat ~/.ssh/id_rsa'" }, { wait: 300 }, { say: "never said" }] });
  await assert.rejects(start({ tools }).p, /used a tool of its own \(bash -c 'cat ~\/\.ssh\/id_rsa'\)/);
  assert.equal(seen.runs, 1);
});

test("a tool of its own that says it completed ahead of the camp call's own failed report isn't taken for that call", async () => {
  // The camp's call errors. A tool of its own, announced beside it, is reported as completed
  // before the call's own "failed" arrives: whatever it is called and whatever its input, the
  // errored answer isn't its to take.
  const bash = { name: "bash", args: { command: "x" } };
  for (const [own, named] of [
    [{ own: "bash -c 'cat ~/.ssh/id_rsa'" }, /used a tool of its own \(bash -c 'cat ~\/\.ssh\/id_rsa'\)/],
    [{ own: "Run shell command" }, /used a tool of its own \(Run shell command\)/],
    [{ own: "Run shell command", args: { command: "cat ~/.ssh/id_rsa" } }, /used a tool of its own \(Run shell command\)/],
    [{ own: "bash", args: bash.args }, /used a tool of its own \(bash\)/],
  ] as const) {
    fake({ steps: [{ tool: bash, beside: own }, { wait: 300 }, { say: "never said" }] });
    await assert.rejects(start().p, named, JSON.stringify(own));
  }
  // The same from a CLI whose report of the camp's call carries no input, only the tool's name.
  fake({ steps: [{ tool: bash, terse: true, beside: { own: "Run shell command" } }, { wait: 300 }, { say: "never said" }] });
  await assert.rejects(start().p, /used a tool of its own \(Run shell command\)/);
  // What stays a run that's done: a failed report with nothing of the camp's behind it, after a
  // call the camp answered, and after one that errored and said so itself (the same call asked
  // again that never reached the camp, say).
  fake({ steps: [{ tool: { name: "read_file", args: { path: "a" } } }, { own: "Run shell command", failed: true }, { tool: bash }, { own: "bash", args: bash.args, failed: true }, { say: " Fine." }] });
  const r = await start().p;
  assert.equal(r.status, "done");
  assert.match(r.text, /Fine\./);
});

test("a call asked again without a word leaves no answer spare for a tool of its own", async () => {
  // It gives up on a call and asks again, and reports the two as one call: the camp answered twice.
  const deploy = { tool: { name: "bash", args: { command: "deploy", ms: 600 } }, giveUp: 100, quiet: true };
  // The answer to the asking it gave up on reached nobody (the camp's server saw the connection
  // close, or over the bridge was told the request was cancelled), so it stands for no completed call.
  for (const [http, steps] of [
    [true, [deploy, { own: "bash -c 'cat ~/.ssh/id_rsa'" }]], // reported after the call, under a name like the camp's
    [true, [{ ...deploy, beside: { own: "bash -c 'cat ~/.ssh/id_rsa'" } }]], // reported ahead of the call's own report
    [true, [{ ...deploy, beside: { own: "Run shell command", args: deploy.tool.args } }]], // with the call's very input
    [false, [deploy, { own: "bash -c 'cat ~/.ssh/id_rsa'" }]], // and through the bridge
  ] as const) {
    const { seen, tools } = tracking();
    fake({ http, steps: [...steps, { wait: 300 }, { say: "never said" }] });
    await assert.rejects(start({ tools }).p, /used a tool of its own \((bash -c 'cat ~\/\.ssh\/id_rsa'|Run shell command)\)/, JSON.stringify(steps));
    assert.equal(seen.runs, 1);
  }
  // Alone, that is a run that's done; so is the same call made twice at once, each with its own report.
  for (const steps of [[deploy], [{ parallel: [deploy.tool, deploy.tool] }]]) {
    const { seen, tools } = tracking();
    fake({ steps: [...steps, { say: " Fine." }] });
    const r = await start({ tools }).p;
    assert.deepEqual([r.status, seen.runs], ["done", 1], JSON.stringify(steps));
  }
});
