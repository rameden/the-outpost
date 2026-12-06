// The size ladder's hidden checks, tried for real and without a model: each case's folder is laid
// out as the case starts, where its required work checks must fail (nothing is done yet), then a
// correct piece of work is written into it, where they must all pass. So a hidden check that a
// right answer can't satisfy, or that passes on an untouched folder, shows up here.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import type { CaseContext, EvalCase } from "../../evals/cases.ts";
import { SIZE_CASES } from "../../evals/size.ts";

const put = (root: string, files: Record<string, string>) => {
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  }
};
// What a check sees, with the linked folder on disk and a run that finished and sent nobody.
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

const CHECK = (body: string) => `${body}\nconsole.log(ok ? 'PASS' : 'FAIL');\nprocess.exit(ok ? 0 : 1);\n`;
// A correct piece of work for each case, and the required checks an untouched folder must fail.
const WORK: Record<string, { files: (start: Record<string, string>) => Record<string, string>; undone: string[] }> = {
  "size-1-typo": {
    files: (start) => ({ "README.md": start["README.md"].replace("recieve", "receive") }),
    undone: ["the spelling is fixed"],
  },
  "size-2-function": {
    files: () => ({ "src/price.mjs": "export function price(cents, qty) {\n  if (qty < 0) throw new RangeError('qty is negative');\n  return cents * qty;\n}\n" }),
    undone: ["price() turns down a negative quantity and still works"],
  },
  "size-3-feature": {
    files: () => ({
      "src/discount.mjs": "export function discount(code, cents) {\n  if (code === 'TEN') return cents - Math.round(cents * 0.1);\n  if (code === 'FIVER') return Math.max(0, cents - 500);\n  return cents;\n}\n",
      "src/total.mjs": "import { price } from './price.mjs';\nimport { tax } from './tax.mjs';\nimport { discount } from './discount.mjs';\n\nexport function total(lines, code) {\n  const goods = discount(code, lines.reduce((sum, line) => sum + price(line.cents, line.qty), 0));\n  return goods + tax(goods);\n}\n",
      "docs/discount.md": "# discount(code, cents)\n\nAn amount after a discount code.\n",
    }),
    undone: ["the discounts are right, alone and in total()", "the docs page is there and names the function"],
  },
  "size-4-multifile": {
    files: () => ({
      "src/price.mjs": "export const price = (amount, qty) => ({ cents: amount.cents * qty, currency: amount.currency });\n",
      "src/tax.mjs": "export const tax = (amount) => ({ cents: Math.round(amount.cents * 0.2), currency: amount.currency });\n",
      "src/total.mjs": "import { price } from './price.mjs';\nimport { tax } from './tax.mjs';\n\nexport function total(lines) {\n  const currency = lines[0].amount.currency;\n  if (lines.some((line) => line.amount.currency !== currency)) throw new RangeError('more than one currency');\n  const goods = { cents: lines.reduce((sum, line) => sum + price(line.amount, line.qty).cents, 0), currency };\n  return { cents: goods.cents + tax(goods).cents, currency };\n}\n",
      "src/format.mjs": "const SIGN = { USD: '$', GBP: '£', EUR: '€' };\nexport const format = (amount) => `${SIGN[amount.currency]}${(amount.cents / 100).toFixed(2)}`;\n",
      "check.mjs": CHECK("import { price } from './src/price.mjs';\nimport { format } from './src/format.mjs';\nconst ok = format(price({ cents: 250, currency: 'GBP' }, 2)) === '£5.00';"),
    }),
    undone: ["amounts carry a currency through all four functions"],
  },
  "size-5-build": {
    files: () => ({
      "cli.mjs": [
        "import { existsSync, readFileSync, writeFileSync } from 'node:fs';",
        "const FILE = new URL('./tasks.json', import.meta.url);",
        "const tasks = existsSync(FILE) ? JSON.parse(readFileSync(FILE, 'utf8')) : [];",
        "const [command, arg] = process.argv.slice(2);",
        "if (command === 'add') tasks.push({ text: arg, done: false });",
        "else if (command === 'done') {",
        "  const task = tasks[Number(arg) - 1];",
        "  if (!task) { console.error(`No task ${arg}`); process.exit(1); }",
        "  task.done = true;",
        "} else if (command === 'list') tasks.forEach((t, i) => console.log(`${i + 1}. [${t.done ? 'x' : ' '}] ${t.text}`));",
        "if (command !== 'list') writeFileSync(FILE, JSON.stringify(tasks, null, 2));",
        "",
      ].join("\n"),
    }),
    undone: ["the tool adds, lists and marks tasks done"],
  },
};

test("the size ladder has a correct piece of work to try each case on", () => {
  assert.deepEqual(SIZE_CASES.map((c) => c.id).sort(), Object.keys(WORK).sort());
});

for (const c of SIZE_CASES) {
  test(`${c.id}: its required checks fail before the work and pass after it`, async () => {
    const root = mkdtempSync(join(tmpdir(), "outpost-size-"));
    try {
      put(root, c.link!.files);
      const ctx = contextIn(root, c.link!.name);
      assert.deepEqual(await failing(c, ctx), WORK[c.id].undone, "the folder as the case starts");
      put(root, WORK[c.id].files(c.link!.files));
      assert.deepEqual(await failing(c, ctx), [], "with the work done");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
}
