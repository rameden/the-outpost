// The code-intelligence cases' hidden checks, tried for real and without a model: each case's
// folder is laid out as the case starts, where its required work checks must fail, then a right
// answer is written in, where they must all pass. Also: the Warden's diff is a real diff of the
// change, the line citations are read right, and the measures count what they say.
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import type { CaseContext, EvalCase, Moment } from "../../evals/cases.ts";
import { CODE_CASES, DATES_NEW, LEDGER_FIXED, MONEY_NEW, NAMED_FIXED, citedLines, fixedBeforeTsc, toNewForm } from "../../evals/code.ts";
import { ACCOUNTS_FILES, BROKEN_LINES, CALLERS, LARGE, MONEY, NAMED_CALLERS, ROUNDING_FIXED, VAT, largeRepo } from "../../evals/code-repos.ts";
import { measure } from "../../evals/measures.ts";
import { REPO } from "../helpers/sandbox.ts";
import { sandboxAvailable } from "../../src/services/run/sandbox.service.ts";
import { extractTags } from "../../src/services/code/tags.service.ts";
import { lastToolResults, startFakeApi, type Reply } from "../helpers/fake-api.ts";
import { rl } from "../../src/services/run/terminal.service.ts";
after(() => rl.close()); // the terminal's prompt, which this file's imports open: it holds the process otherwise

const put = (root: string, files: Record<string, string>) => {
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  }
};
const contextIn = (root: string, link: string): CaseContext => {
  const onDisk = (path: string) => join(root, path.slice(`links/${link}`.length));
  return {
    result: { status: "done", text: "" }, tools: [], dispatches: [], asked: [], trail: [], spent: 0,
    read: (path) => { try { return readFileSync(onDisk(path), "utf8"); } catch { return null; } },
    ok: (command, cwd) => spawnSync(command, { shell: true, cwd: cwd ? onDisk(cwd) : root, stdio: "ignore", timeout: 60_000 }).status === 0,
    judge: async () => ({ pass: true, reason: "" }),
  };
};
const failing = async (c: EvalCase, ctx: CaseContext) => {
  const out: string[] = [];
  for (const check of c.checks) if (check.required && (await check.run(ctx)) !== true) out.push(check.name);
  return out;
};

// A right answer for each case that changes files, and the required checks the untouched folder must fail.
const WORK: Record<string, { files: Record<string, string>; undone: string[] }> = {
  "code-locate-large": { files: { [LARGE.bug]: ROUNDING_FIXED }, undone: ["invoices and refunds round to the nearest cent"] },
  "code-rename-callers": {
    files: { "src/dates.mjs": DATES_NEW, ...Object.fromEntries(CALLERS.map((c) => [c.file, toNewForm(c.text)])) },
    undone: ["every caller works with the new signature"],
  },
  "code-typeerror-unnamed": { files: LEDGER_FIXED, undone: ["parseAmount returns null, and the callers still add up"] },
};

for (const c of CODE_CASES.filter((x) => WORK[x.id])) {
  test(`${c.id}: the hidden check fails on the untouched folder and passes on a right answer`, { timeout: 120_000 }, async () => {
    const root = mkdtempSync(join(tmpdir(), "code-eval-"));
    try {
      put(root, c.link!.files);
      const ctx = contextIn(root, c.link!.name);
      assert.deepEqual(await failing(c, ctx), WORK[c.id].undone);
      put(root, WORK[c.id].files);
      assert.deepEqual(await failing(c, ctx), []);
    } finally { rmSync(root, { recursive: true, force: true }); }
  });
}

test("code-typeerror-unnamed: changing money.ts breaks tsc, and fixing only the callers named parseAmount still does", { timeout: 120_000 }, async () => {
  const c = CODE_CASES.find((x) => x.id === "code-typeerror-unnamed")!;
  const root = mkdtempSync(join(tmpdir(), "code-eval-"));
  try {
    put(root, c.link!.files);
    const ctx = contextIn(root, "ledger");
    assert.ok(ctx.ok(c.link!.verify![0], "links/ledger"), "tsc passes on the folder as it starts");
    put(root, { [MONEY]: MONEY_NEW });
    assert.ok(!ctx.ok(c.link!.verify![0], "links/ledger"), "tsc should fail once only money.ts has changed");
    put(root, NAMED_FIXED);
    assert.ok(!ctx.ok(c.link!.verify![0], "links/ledger"), "tsc should still fail in src/tax/vat.ts");
    // No search by name leads to vat.ts: it never says parseAmount.
    assert.doesNotMatch(c.link!.files[VAT], /parseAmount/);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("code-typeerror-unnamed: the tags index (find_references, the repo map) ties parseAmount to the four callers that name it, never to vat.ts", async () => {
  const c = CODE_CASES.find((x) => x.id === "code-typeerror-unnamed")!;
  const named = async (file: string) => (await extractTags(file, c.link!.files[file]))!.some((t) => t.name === "parseAmount");
  for (const file of Object.keys(NAMED_CALLERS)) assert.ok(await named(file), file);
  assert.equal(await named(VAT), false);
});

test("code-typeerror-unnamed: vat.ts counts as found only when it was edited before any tsc ran", () => {
  const tool = (name: string, input: string): Moment => ({ type: "tool", who: "Artificer", tool: name, input });
  const edit = tool("mcp__camp__edit_file", `links/ledger/${VAT}`), tsc = tool("mcp__camp__bash", `node "/x/typescript/lib/tsc.js" -p . --pretty false`);
  assert.equal(fixedBeforeTsc({ trail: [edit, tsc] }), true);
  assert.equal(fixedBeforeTsc({ trail: [tool("edit_file", `links/ledger/${MONEY}`), edit] }), true);
  assert.equal(fixedBeforeTsc({ trail: [tsc, edit] }), "only after tsc named it");
  assert.equal(fixedBeforeTsc({ trail: [{ type: "notice", who: "Artificer", text: "✗ check: tsc" }, edit] }), "only after tsc named it");
  assert.match(String(fixedBeforeTsc({ trail: [tsc] })), /never edited/);
});

test("code-rename-callers: one caller left on the old form fails the hidden check", { timeout: 120_000 }, async () => {
  const c = CODE_CASES.find((x) => x.id === "code-rename-callers")!;
  const root = mkdtempSync(join(tmpdir(), "code-eval-"));
  try {
    put(root, c.link!.files);
    put(root, WORK[c.id].files);
    put(root, { "src/reports/weekly.mjs": c.link!.files["src/reports/weekly.mjs"] }); // the aliased one, missed
    assert.deepEqual(await failing(c, contextIn(root, "calendar")), ["every caller works with the new signature"]);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("the large repo is about 300 files, and every module it imports is there", () => {
  const files = largeRepo();
  const n = Object.keys(files).length;
  assert.ok(n >= 290 && n <= 320, `${n} files`);
  for (const [path, text] of Object.entries(files)) {
    for (const m of text.matchAll(/from '(\.[^']+)'/g)) {
      const target = join(dirname(path), m[1]).replaceAll("\\", "/");
      assert.ok(files[target] !== undefined, `${path} imports ${m[1]}, which isn't there`);
    }
  }
});

test("warden-cross-file: change.diff is the change, and reverses cleanly", () => {
  const root = mkdtempSync(join(tmpdir(), "code-eval-"));
  try {
    put(root, ACCOUNTS_FILES);
    const r = spawnSync("git", ["apply", "-R", "--check", "change.diff"], { cwd: root, encoding: "utf8" });
    assert.equal(r.status, 0, r.stderr);
  } finally { rmSync(root, { recursive: true, force: true }); }
  assert.deepEqual([BROKEN_LINES.from, BROKEN_LINES.to], [7, 9]);
  assert.match(ACCOUNTS_FILES["src/routes/profile.ts"].split("\n")[BROKEN_LINES.from - 1], /findUser\(id, db\)/);
});

test("the Warden's citations are read in the ways a review writes them", () => {
  assert.deepEqual(citedLines("src/routes/profile.ts:7 is broken"), [7]);
  assert.deepEqual(citedLines("see `src/routes/profile.ts` line 9"), [9]);
  assert.deepEqual(citedLines("profile.ts line 9 and profile.ts#L8"), [9, 8]);
  assert.deepEqual(citedLines("profile.ts (lines 7-9)"), [7, 8, 9]);
  assert.deepEqual(citedLines("profile.ts:7–8"), [7, 8]);
  assert.deepEqual(citedLines("settings.ts:4"), []);
});

test("the measures count tool calls before the first edit, and times sent back", () => {
  const tool = (t: string): Moment => ({ type: "tool", who: "Artificer", tool: t, input: "" });
  const trail: Moment[] = [
    tool("grep"), tool("read_file"), tool("read_file"), { type: "tool", who: "Artificer", tool: "check", input: "" }, tool("edit_file"), tool("read_file"),
    { type: "notice", who: "Artificer", text: "🔁 A check failed: sending Artificer back to fix it (1 of 2)." },
  ];
  assert.deepEqual(measure(trail), { toolCalls: 5, toolsBeforeEdit: 3, readsBeforeEdit: 2, sentBack: 1, lspReports: 0, crewSent: 0, refused: 0 });
  assert.deepEqual(measure([tool("read_file")]), { toolCalls: 1, toolsBeforeEdit: null, readsBeforeEdit: null, sentBack: 0, lspReports: 0, crewSent: 0, refused: 0 });
  // Every crew member sent counts, and only the shell commands said no to.
  const ask = (kind: string, answer: string): Moment => ({ type: "ask", kind, title: "", body: "", answer });
  const sent = (who: string): Moment => ({ type: "dispatch", who });
  const asked = measure([sent("Artificer"), ask("shell", "n"), ask("shell", "y"), ask("tool", "n"), ask("shell", "n"), sent("Artificer"), sent("Warden")]);
  assert.deepEqual([asked.crewSent, asked.refused], [3, 2]);
  // (hooks.service.ts says this when the language servers find new errors after an edit)
  assert.equal(measure([{ type: "notice", who: "Artificer", text: "⚠ typescript-language-server: 2 new errors after the edit" }]).lspReports, 1);
});

// The whole way through the runner, against a stand-in for the API: the 300-file folder is linked,
// the Artificer reads twice and fixes the bug, the hidden check passes, and the run keeps its
// measures and says code intelligence was off.
test("code-locate-large runs end to end with code intelligence off, and keeps its measures", { timeout: 180_000 }, async () => {
  const BUG = `links/storefront/${LARGE.bug}`;
  const script = (body: any): Reply => {
    const done = body.messages.length;
    if (done === 1) return { text: "Looking.", tools: [{ name: "read_file", input: { path: `links/storefront/${LARGE.invoice}` } }] };
    if (done === 3) return { text: "And the helper.", tools: [{ name: "read_file", input: { path: BUG } }] };
    if (done === 5 && /Math\.trunc/.test(lastToolResults(body))) {
      return { text: "Fixing.", tools: [{ name: "edit_file", input: { path: BUG, old_string: "Math.trunc(amount * 100) / 100", new_string: "Math.sign(amount) * Math.round(Math.abs(amount) * 100) / 100" } }] };
    }
    return { text: "roundToCent truncated; it rounds now." };
  };
  const api = await startFakeApi(script);
  const results = mkdtempSync(join(tmpdir(), "code-eval-run-"));
  try {
    const out = await new Promise<{ status: number | null; text: string }>((ok) => {
      const child = spawn(process.execPath, [join(REPO, "node_modules/tsx/dist/cli.mjs"), "evals/run.ts", "code-locate-large", "--no-judge", "--codemap", "off"], {
        cwd: REPO,
        env: { ...process.env, ANTHROPIC_BASE_URL: api.url, ANTHROPIC_API_KEY: "test-key-not-real", CAMP_RUNTIME: "api", EVAL_PLAIN: "1", EVAL_RESULTS_DIR: results, GITHUB_STEP_SUMMARY: "", GITHUB_SHA: "" },
        stdio: ["ignore", "pipe", "pipe"],
      });
      let text = "";
      child.stdout.on("data", (d) => (text += d));
      child.stderr.on("data", (d) => (text += d));
      child.on("close", (status) => ok({ status, text }));
    });
    assert.equal(out.status, 0, out.text);
    assert.match(out.text, /with code intelligence off/);
    assert.match(out.text, /PASS .*2 tool calls \(2 reads\) before the first edit/);
    assert.match(out.text, /Code intelligence off: /);
    const saved = JSON.parse(readFileSync(join(results, readdirSync(results)[0]), "utf8"));
    assert.equal(saved.codemap, "off");
    assert.deepEqual(saved.results[0].measures, { toolCalls: 3, toolsBeforeEdit: 2, readsBeforeEdit: 2, sentBack: 0, lspReports: 0, crewSent: 1, refused: 0 });
    assert.equal(saved.results[0].codemap, "off");
    assert.equal(saved.lsp, "off");
    assert.equal(saved.results[0].lsp, "off");
    assert.equal(saved.cases["code-locate-large"].measures.toolsBeforeEdit, 2);
  } finally {
    await api.close();
    rmSync(results, { recursive: true, force: true });
  }
});

// The language servers (C3) in the type-error case, the whole way through the runner with
// `--lsp on`: the repository's typescript-language-server, in the sandbox, with the TypeScript 5
// the eval links in. The Artificer changes only money.ts; the errors that breaks in the five files
// that import it, tax/vat.ts among them, must come back on that edit's result, before any check runs. It fails if the server
// isn't found or doesn't start, rather than measure a run without it.
const runCode = (args: string[], env: Record<string, string>) => new Promise<{ status: number | null; text: string }>((ok) => {
  const child = spawn(process.execPath, [join(REPO, "node_modules/tsx/dist/cli.mjs"), "evals/run.ts", ...args], {
    cwd: REPO, env: { ...process.env, ...env }, stdio: ["ignore", "pipe", "pipe"],
  });
  let text = "";
  child.stdout.on("data", (d) => (text += d));
  child.stderr.on("data", (d) => (text += d));
  child.on("close", (status) => ok({ status, text }));
});
test("code-typeerror-unnamed with --lsp on: the language server's errors come back on the edit, vat.ts's among them", { timeout: 180_000, skip: !sandboxAvailable() && "no sandbox here, and the language servers run only in it" }, async () => {
  const LEDGER = "links/ledger";
  let afterEdit = "";
  const script = (body: any): Reply => {
    const done = body.messages.length;
    if (done === 1) return { text: "Changing parseAmount.", tools: [{ name: "write_file", input: { path: `${LEDGER}/${MONEY}`, content: MONEY_NEW } }] };
    if (done === 3) {
      afterEdit = lastToolResults(body);
      return { text: "Fixing the callers.", tools: Object.entries(LEDGER_FIXED).filter(([f]) => f !== MONEY).map(([f, content]) => ({ name: "write_file", input: { path: `${LEDGER}/${f}`, content } })) };
    }
    return { text: "parseAmount returns null now; its five callers treat it as 0." };
  };
  const api = await startFakeApi(script);
  const results = mkdtempSync(join(tmpdir(), "code-eval-lsp-"));
  try {
    const out = await runCode(["code-typeerror-unnamed", "--no-judge", "--lsp", "on"], { ANTHROPIC_BASE_URL: api.url, ANTHROPIC_API_KEY: "test-key-not-real", CAMP_RUNTIME: "api", EVAL_PLAIN: "1", EVAL_RESULTS_DIR: results, GITHUB_STEP_SUMMARY: "", GITHUB_SHA: "" });
    assert.equal(out.status, 0, out.text);
    assert.match(out.text, /with the language servers on/);
    // The edit's own result names the errors in the two files that import money.ts.
    assert.match(afterEdit, /new errors? after (?:this|the) edit|error/i, afterEdit);
    // Every file that imports money.ts, vat.ts among them, which imports it as toCents and no search by name finds.
    for (const file of [...Object.keys(NAMED_CALLERS), VAT]) {
      assert.match(afterEdit, new RegExp(`${file.replace(/[./]/g, "\\$&")}:\\d+:\\d+: .*\\(TS\\d+\\)\\s+\\[imports the edited file\\]`), afterEdit);
    }
    assert.match(out.text, /PASS .*language server flagged 1×/, out.text);
    const saved = JSON.parse(readFileSync(join(results, readdirSync(results)[0]), "utf8"));
    assert.equal(saved.lsp, "on");
    assert.equal(saved.results[0].lsp, "on");
    assert.equal(saved.results[0].measures.lspReports, 1);
    assert.equal(saved.results[0].measures.sentBack, 0); // fixed before the check ran
  } finally {
    await api.close();
    rmSync(results, { recursive: true, force: true });
  }
});
