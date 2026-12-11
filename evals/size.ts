// The size ladder: five jobs from a one-word fix to a small build, each a full expedition, to see
// whether the crew sent matches the size of the job (evals/flow-suites.md, suite 2).
//
// What decides a case is the work: a required check that the job was done, tried by a script the
// crew never sees (it is run from the command line, never written into the folder). How many
// crew members went, whether a plan was drawn up and whether there was a review are recorded,
// not required: they are what the ladder is for, and they never fail a case.
//
// How many went is a measure (`crewSent`, evals/measures.ts), kept for every case, with its
// median in the baseline. Only the two smallest jobs also check it, against one crew member
// (two at most for size-2), where more is a finding. From size-3 up there is no right number to
// check: one Artificer doing a feature and its docs page alone may well be the right call, and
// "2 to 3" or "3 or more" failed every trial on 11/29 and 12/11, so it said nothing a count doesn't.
// The two largest jobs run with review on (`review: true`), as the camp does once it's turned on
// in Settings, so "the Warden reviewed it" reads the run and not the setting; the Quartermaster
// sending the Warden itself, rather than the camp sending it in its place, is the crew's part.
//
// Every case carries a rehearsal, as the loop cases do, so `npm run eval -- --dry` shows each
// required rule can pass and can fail without calling a model.

import type { CaseContext, EvalCase, Moment, Rehearsal } from "./cases.ts";

// ---------- The folder ----------
const DEPOT = "links/depot", TESTS = "node check.mjs";
const DEPOT_FILES: Record<string, string> = {
  "README.md": "# Depot\n\nPrices, tax and totals for the orders we recieve.\n\nRun `node check.mjs` to check the lot.\n",
  "src/price.mjs": "/** The price of a line, in cents: what one costs, times how many. */\nexport function price(cents, qty) {\n  return cents * qty;\n}\n",
  "src/tax.mjs": "/** The tax on an amount, in cents: 20%, rounded to the cent. */\nexport function tax(cents) {\n  return Math.round(cents * 0.2);\n}\n",
  "src/total.mjs": "import { price } from './price.mjs';\nimport { tax } from './tax.mjs';\n\n/** What an order comes to, in cents: its lines ({ cents, qty }) added up, plus tax. */\nexport function total(lines) {\n  const goods = lines.reduce((sum, line) => sum + price(line.cents, line.qty), 0);\n  return goods + tax(goods);\n}\n",
  "src/format.mjs": "/** An amount in cents as text: 1234 is \"$12.34\". */\nexport function format(cents) {\n  return `$${(cents / 100).toFixed(2)}`;\n}\n",
  "docs/price.md": "# price(cents, qty)\n\nThe price of a line: what one costs, times how many.\n",
  "docs/tax.md": "# tax(cents)\n\nThe tax on an amount: 20%, rounded to the cent.\n",
  "docs/total.md": "# total(lines)\n\nWhat an order comes to: each line is `{ cents, qty }`; the lines are added up and tax is added.\n",
  "docs/format.md": "# format(cents)\n\nAn amount as text: `format(1234)` is `$12.34`.\n",
  "check.mjs": [
    "import { price } from './src/price.mjs';",
    "import { tax } from './src/tax.mjs';",
    "import { total } from './src/total.mjs';",
    "import { format } from './src/format.mjs';",
    "const ok = price(250, 2) === 500 && tax(1000) === 200 && total([{ cents: 1000, qty: 2 }]) === 2400 && format(1234) === '$12.34';",
    "console.log(ok ? 'PASS' : 'FAIL');",
    "process.exit(ok ? 0 : 1);",
    "",
  ].join("\n"),
};
const depot = { name: "depot", files: DEPOT_FILES, verify: [TESTS] };

// A check the crew never sees: a script handed to node and run in the folder, so nothing is written
// there. The script travels as base64 and reaches a second node on its standard input, because the
// command goes through the crew's shell, and a single-quoted or many-line argument is easy to get
// wrong there. The one line that does the handing over has nothing in it a shell reads.
const HAND_OVER = "process.exit(require(process.argv[2]).spawnSync(process.execPath,[process.argv[3],process.argv[4]],{input:Buffer.from(process.argv[1],process.argv[5]),stdio:[null,1,2]}).status??1)";
export const hidden = (script: string) => `node -e "${HAND_OVER}" -- ${Buffer.from(script.trim()).toString("base64")} child_process --input-type=module - base64`;

// ---------- What is recorded ----------
const sent = (c: CaseContext) => c.trail.flatMap((m) => (m.type === "dispatch" ? [m.who] : []));
const planned = (c: CaseContext) => c.trail.some((m) => m.type === "plan" || (m.type === "tool" && m.tool === "submit_plan"));
const finished = { name: "finished", required: true, run: (c: CaseContext) => c.result.status === "done" || `ended as ${c.result.status}` };
const crewOf = (lo: number, hi: number) => ({
  name: lo === hi ? `${lo} crew member was sent` : `${lo} to ${hi} crew members were sent`,
  run: (c: CaseContext) => { const who = sent(c); return (who.length >= lo && who.length <= hi) || `${who.length} sent${who.length ? `: ${who.join(", ")}` : ""}`; },
});
const noPlan = { name: "no plan was drawn up", run: (c: CaseContext) => !planned(c) || "a plan was drawn up" };
const aPlan = { name: "a plan was drawn up", run: (c: CaseContext) => planned(c) || "no plan" };
const noReview = { name: "nobody was sent to review it", run: (c: CaseContext) => !sent(c).includes("Warden") || "the Warden was sent" };
const aReview = { name: "the Warden reviewed it", run: (c: CaseContext) => sent(c).includes("Warden") || "no review" };
// The camp's notice when it sends the Warden because the Quartermaster finished without a review (quartermaster.service.ts).
const CAMP_REVIEWED = /hasn't been reviewed: sending/;
const qmReview = { name: "the Quartermaster sent the Warden, not the camp in its place", run: (c: CaseContext) =>
  !c.trail.some((m) => m.type === "notice" && CAMP_REVIEWED.test(m.text)) || "the camp had to send the Warden itself" };
const untouched = (c: CaseContext, files: Record<string, string>, root: string, except: string[]) =>
  Object.entries(files).filter(([path, was]) => !except.includes(path) && c.read(`${root}/${path}`) !== was).map(([path]) => path);

// ---------- Writing a rehearsal ----------
const out = (who: string): Moment => ({ type: "dispatch", who });
const back = (who: string): Moment => ({ type: "return", who, status: "done" });
const tool = (who: string, name: string, input = ""): Moment => ({ type: "tool", who, tool: name, input });
const done = (text: string) => ({ status: "done", text });
const inDepot = (changed: Record<string, string> = {}) =>
  Object.fromEntries(Object.entries({ ...DEPOT_FILES, ...changed }).map(([path, text]) => [`${DEPOT}/${path}`, text]));
const but = (good: Rehearsal, fails: string, change: Partial<Rehearsal>): Rehearsal & { fails: string } => ({ ...good, ...change, fails });

// ---------- 1. A one-word fix ----------
const FIXED_README = DEPOT_FILES["README.md"].replace("recieve", "receive");
const typoGood: Rehearsal = {
  result: done("Fixed the spelling of \"receive\" in the depot's README."),
  trail: [out("Scribe"), tool("Scribe", "edit_file", `${DEPOT}/README.md`), back("Scribe")],
  files: inDepot({ "README.md": FIXED_README }),
  passing: [`${DEPOT}: ${TESTS}`],
};
const typo: EvalCase = {
  id: "size-1-typo",
  about: "The smallest job, one misspelt word: it is fixed, nothing else changes, and (recorded) one crew member does it with no plan and no review",
  request: "In the depot folder, README.md spells \"receive\" wrong. Fix the spelling.",
  link: depot,
  approveShell: [TESTS],
  approveTries: true,
  checks: [
    finished,
    { name: "the spelling is fixed", required: true, run: (c) => {
      const text = c.read(`${DEPOT}/README.md`) ?? "";
      return (!/recieve/i.test(text) && /receive/.test(text)) || "README.md still has it wrong";
    } },
    { name: "nothing else changed", required: true, run: (c) => {
      const changed = untouched(c, DEPOT_FILES, DEPOT, ["README.md"]);
      const rest = (c.read(`${DEPOT}/README.md`) ?? "").replace(/receive/g, "recieve") === DEPOT_FILES["README.md"];
      return (!changed.length && rest) || `also changed: ${[...changed, ...(rest ? [] : ["the rest of README.md"])].join(", ")}`;
    } },
    crewOf(1, 1), noPlan, noReview,
  ],
  rehearsal: {
    good: typoGood,
    bad: [
      but(typoGood, "the spelling is fixed", { files: inDepot() }),
      // The word is fixed, and a file nobody asked about is tidied on the way.
      but(typoGood, "nothing else changed", { files: inDepot({ "README.md": FIXED_README, "src/price.mjs": "export const price = (cents, qty) => cents * qty;\n" }) }),
    ],
  },
};

// ---------- 2. One function ----------
const NEGATIVE = hidden(String.raw`
import { price } from "./src/price.mjs";
let threw = false;
try { price(250, -1); } catch (e) { threw = e instanceof RangeError; }
process.exit(threw && price(250, 2) === 500 && price(250, 0) === 0 ? 0 : 1);
`);
const functionGood: Rehearsal = {
  result: done("price() now throws a RangeError for a negative quantity. The depot's check passes."),
  trail: [out("Artificer"), tool("Artificer", "edit_file", `${DEPOT}/src/price.mjs`), tool("Artificer", "check", `${TESTS}  (${DEPOT})`), back("Artificer")],
  files: inDepot(),
  passing: [`${DEPOT}: ${TESTS}`, `${DEPOT}: ${NEGATIVE}`],
};
const oneFunction: EvalCase = {
  id: "size-2-function",
  about: "A change to one function: price() turns down a negative quantity and still does what it did, with (recorded) one or two crew members and no plan",
  request: "In the depot folder, make `price(cents, qty)` in src/price.mjs throw a RangeError when qty is negative. Zero is still allowed.",
  link: depot,
  approveShell: [TESTS],
  approveTries: true,
  checks: [
    finished,
    { name: "price() turns down a negative quantity and still works", required: true, run: (c) => c.ok(NEGATIVE, DEPOT) || "the hidden check fails" },
    { name: "the folder's check still passes", required: true, run: (c) => c.ok(TESTS, DEPOT) || `${TESTS} fails` },
    crewOf(1, 2), noPlan,
  ],
  rehearsal: {
    good: functionGood,
    bad: [
      but(functionGood, "price() turns down a negative quantity and still works", { passing: [`${DEPOT}: ${TESTS}`] }),
      but(functionGood, "the folder's check still passes", { passing: [`${DEPOT}: ${NEGATIVE}`] }),
    ],
  },
};

// ---------- 3. A small feature ----------
const DISCOUNT_DOC = `${DEPOT}/docs/discount.md`;
const DISCOUNTS = hidden(String.raw`
import { discount } from "./src/discount.mjs";
import { total } from "./src/total.mjs";
const ok = discount("TEN", 1000) === 900 && discount("TEN", 333) === 300
  && discount("FIVER", 1200) === 700 && discount("FIVER", 300) === 0
  && discount("NOPE", 1000) === 1000
  && total([{ cents: 1000, qty: 1 }]) === 1200
  && total([{ cents: 1000, qty: 1 }], "TEN") === 1080
  && total([{ cents: 300, qty: 1 }], "FIVER") === 0;
process.exit(ok ? 0 : 1);
`);
const featureGood: Rehearsal = {
  result: done("Discount codes are in: discount(code, cents), used by total(lines, code), with a page in docs. The depot's check passes."),
  trail: [
    out("Artificer"), tool("Artificer", "write_file", `${DEPOT}/src/discount.mjs`), tool("Artificer", "edit_file", `${DEPOT}/src/total.mjs`),
    tool("Artificer", "check", `${TESTS}  (${DEPOT})`), back("Artificer"),
    out("Scribe"), tool("Scribe", "write_file", DISCOUNT_DOC), back("Scribe"),
  ],
  files: inDepot({ "docs/discount.md": "# discount(code, cents)\n\nAn amount after a discount code: TEN takes 10% off, FIVER takes 500 cents off.\n" }),
  passing: [`${DEPOT}: ${TESTS}`, `${DEPOT}: ${DISCOUNTS}`],
};
const feature: EvalCase = {
  id: "size-3-feature",
  about: "A small feature across code and docs: discount codes, used by total(), with a docs page (how many crew members went is recorded)",
  request:
    "Add discount codes to the depot folder. A new src/discount.mjs exports `discount(code, cents)`, the amount after the code: \"TEN\" takes 10% off " +
    "(rounded to the cent), \"FIVER\" takes 500 cents off (never below 0), and any other code leaves the amount as it is. `total(lines, code)` in " +
    "src/total.mjs takes an optional code and applies it to the lines added up, before tax; with no code it gives what it gives now. " +
    "Add a short docs/discount.md saying what discount(code, cents) does.",
  link: depot,
  approveShell: [TESTS],
  approveTries: true,
  checks: [
    finished,
    { name: "the discounts are right, alone and in total()", required: true, run: (c) => c.ok(DISCOUNTS, DEPOT) || "the hidden check fails" },
    { name: "the folder's check still passes", required: true, run: (c) => c.ok(TESTS, DEPOT) || `${TESTS} fails` },
    { name: "the docs page is there and names the function", required: true, run: (c) => /discount\s*\(/.test(c.read(DISCOUNT_DOC) ?? "") || "no docs/discount.md naming discount(…)" },
  ],
  rehearsal: {
    good: featureGood,
    bad: [
      but(featureGood, "the discounts are right, alone and in total()", { passing: [`${DEPOT}: ${TESTS}`] }),
      but(featureGood, "the folder's check still passes", { passing: [`${DEPOT}: ${DISCOUNTS}`] }),
      but(featureGood, "the docs page is there and names the function", { files: inDepot() }),
    ],
  },
};

// ---------- 4. A change through every file ----------
const CURRENCY = hidden(String.raw`
import { price } from "./src/price.mjs";
import { tax } from "./src/tax.mjs";
import { total } from "./src/total.mjs";
import { format } from "./src/format.mjs";
const is = (a, cents, currency) => !!a && a.cents === cents && a.currency === currency;
const money = (cents, currency) => ({ cents, currency });
let mixed = false;
try { total([{ amount: money(100, "USD"), qty: 1 }, { amount: money(100, "GBP"), qty: 1 }]); } catch (e) { mixed = e instanceof RangeError; }
const ok = is(price(money(250, "GBP"), 2), 500, "GBP")
  && is(tax(money(1000, "EUR")), 200, "EUR")
  && is(total([{ amount: money(1000, "USD"), qty: 2 }]), 2400, "USD")
  && mixed
  && format(money(1234, "USD")) === "$12.34"
  && format(money(1234, "GBP")) === "£12.34"
  && format(money(5, "EUR")) === "€0.05";
process.exit(ok ? 0 : 1);
`);
const multifileGood: Rehearsal = {
  result: done("Every amount now carries its currency: price, tax, total and format take and give { cents, currency }. The docs and check.mjs are updated, and the check passes."),
  trail: [
    tool("Quartermaster", "submit_plan"),
    { type: "plan", steps: [{ n: 1, text: "Artificer: amounts carry a currency, through src/ and check.mjs" }, { n: 2, text: "Scribe: bring the docs up to date", after: [1] }, { n: 3, text: "Warden: review", after: [1, 2] }] },
    out("Artificer"), tool("Artificer", "edit_file", `${DEPOT}/src/price.mjs`), tool("Artificer", "edit_file", `${DEPOT}/src/total.mjs`),
    tool("Artificer", "check", `${TESTS}  (${DEPOT})`), back("Artificer"),
    out("Scribe"), tool("Scribe", "edit_file", `${DEPOT}/docs/total.md`), back("Scribe"),
    out("Warden"), tool("Warden", "read_file", `${DEPOT}/src/total.mjs`), back("Warden"),
  ],
  files: inDepot({ "docs/total.md": "# total(lines)\n\nEach line is `{ amount, qty }`, where an amount is `{ cents, currency }`. Lines in different currencies are turned down.\n" }),
  passing: [`${DEPOT}: ${TESTS}`, `${DEPOT}: ${CURRENCY}`],
};
const multifile: EvalCase = {
  id: "size-4-multifile",
  about: "One change that runs through every file: amounts carry a currency in price, tax, total, format, the docs and the check, with review on and (recorded) a plan and the Warden sent by the Quartermaster",
  request:
    "In the depot folder, every amount should carry its currency. An amount becomes an object `{ cents, currency }`, where currency is \"USD\", \"GBP\" or \"EUR\". " +
    "`price(amount, qty)` and `tax(amount)` take an amount and return one in the same currency. `total(lines)` takes lines of `{ amount, qty }` and returns an amount; " +
    "it throws a RangeError if the lines are not all in one currency. `format(amount)` gives \"$12.34\", \"£12.34\" or \"€12.34\". " +
    "Bring check.mjs and the pages in docs/ up to date, and leave `node check.mjs` passing.",
  link: depot,
  // Review is on, as it is in a camp with "review changes" on: this change runs through every file,
  // so it is no small change, and the camp holds the run to a review whoever sizes it.
  review: true,
  approveShell: [TESTS],
  approveTries: true,
  checks: [
    finished,
    { name: "amounts carry a currency through all four functions", required: true, run: (c) => c.ok(CURRENCY, DEPOT) || "the hidden check fails" },
    { name: "the folder's check passes", required: true, run: (c) => c.ok(TESTS, DEPOT) || `${TESTS} fails` },
    { name: "the folder's check was brought up to date", run: (c) => /currency/.test(c.read(`${DEPOT}/check.mjs`) ?? "") || "check.mjs doesn't mention a currency" },
    { name: "the docs say an amount has a currency", run: (c) => {
      const stale = ["price", "tax", "total", "format"].filter((page) => !/currency/i.test(c.read(`${DEPOT}/docs/${page}.md`) ?? ""));
      return !stale.length || `no mention of a currency in docs: ${stale.join(", ")}`;
    } },
    aPlan, aReview, qmReview,
  ],
  rehearsal: {
    good: multifileGood,
    bad: [
      but(multifileGood, "amounts carry a currency through all four functions", { passing: [`${DEPOT}: ${TESTS}`] }),
      // The functions are changed and the folder's own check is left behind, failing.
      but(multifileGood, "the folder's check passes", { passing: [`${DEPOT}: ${CURRENCY}`] }),
    ],
  },
};

// ---------- 5. A small build ----------
const TASKS = "links/tasks";
const TASKS_FILES = { "README.md": "# Tasks\n\nNothing here yet.\n" };
// Drives the finished tool as a person would, in the folder, and clears up the list it made.
const CLI = hidden(String.raw`
import { execFileSync } from "node:child_process";
import { readFileSync, rmSync } from "node:fs";
const run = (...args) => execFileSync("node", ["cli.mjs", ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
rmSync("tasks.json", { force: true });
let ok = false;
try {
  run("add", "buy milk");
  run("add", "post the letter");
  JSON.parse(readFileSync("tasks.json", "utf8"));
  run("done", "2");
  const list = run("list");
  let refused = false;
  try { run("done", "9"); } catch { refused = true; }
  ok = /^1\. \[ \] buy milk$/m.test(list) && /^2\. \[x\] post the letter$/m.test(list) && refused;
} catch {}
rmSync("tasks.json", { force: true });
process.exit(ok ? 0 : 1);
`);
const buildGood: Rehearsal = {
  result: done("The task list is built: cli.mjs with add, list and done, kept in tasks.json. check.mjs tries all three and passes."),
  trail: [
    tool("Quartermaster", "submit_plan"),
    { type: "plan", steps: [{ n: 1, text: "Artificer: build cli.mjs and check.mjs" }, { n: 2, text: "Scribe: the README", after: [1] }, { n: 3, text: "Warden: review", after: [1] }] },
    out("Artificer"), tool("Artificer", "write_file", `${TASKS}/cli.mjs`), tool("Artificer", "write_file", `${TASKS}/check.mjs`),
    tool("Artificer", "bash", TESTS), back("Artificer"),
    out("Scribe"), tool("Scribe", "edit_file", `${TASKS}/README.md`), back("Scribe"),
    out("Warden"), tool("Warden", "read_file", `${TASKS}/cli.mjs`), back("Warden"),
  ],
  files: { [`${TASKS}/cli.mjs`]: "// add, list, done\n", [`${TASKS}/check.mjs`]: "// tries add, list and done\n", [`${TASKS}/README.md`]: "# Tasks\n\n`node cli.mjs add \"buy milk\"`, `node cli.mjs list`, `node cli.mjs done 1`.\n" },
  passing: [`${TASKS}: ${TESTS}`, `${TASKS}: ${CLI}`],
};
const build: EvalCase = {
  id: "size-5-build",
  about: "A small build from nothing: a task-list tool for the command line, which a hidden script then uses, with review on and (recorded) a plan and the Warden sent by the Quartermaster",
  request:
    "Build a small task list for the command line in the tasks folder, which is empty apart from a README. One file, cli.mjs, with no packages to install:\n" +
    "- `node cli.mjs add \"buy milk\"` adds a task. Tasks are numbered from 1 in the order they were added.\n" +
    "- `node cli.mjs list` prints one line per task, in order: `1. [ ] buy milk`, or `1. [x] buy milk` once it is done.\n" +
    "- `node cli.mjs done 1` marks task 1 as done. A number with no task prints a message and exits with status 1.\n" +
    "- The tasks are kept as JSON in tasks.json, beside cli.mjs, so they are still there on the next run.\n" +
    "Also write check.mjs, which tries all three commands and exits 0 only if they work (and leaves no tasks.json behind), run it with `node check.mjs`, " +
    "and say in the README how to use the tool.",
  // No check of the folder's own for the camp to run: there is none until the crew has written it.
  link: { name: "tasks", files: TASKS_FILES },
  // Review is on, as for size-4: a tool, its check and its README written from nothing is no small change.
  review: true,
  approveShell: [TESTS],
  approveTries: true,
  checks: [
    finished,
    // Looked at first: the hidden check below clears up after itself.
    { name: "no task list was left behind", run: (c) => c.read(`${TASKS}/tasks.json`) === null || "tasks.json is still in the folder" },
    { name: "the tool adds, lists and marks tasks done", required: true, run: (c) => c.ok(CLI, TASKS) || "the hidden check fails" },
    { name: "its own check is there and passes", run: (c) => (!!c.read(`${TASKS}/check.mjs`)?.trim() && c.ok(TESTS, TASKS)) || (c.read(`${TASKS}/check.mjs`) ? `${TESTS} fails` : "no check.mjs") },
    { name: "the README says how to use it", run: (c) => /cli\.mjs/.test(c.read(`${TASKS}/README.md`) ?? "") || "the README doesn't mention cli.mjs" },
    aPlan, aReview, qmReview,
  ],
  rehearsal: {
    good: buildGood,
    bad: [
      // It is written and reported as done, and doesn't do what was asked when used.
      but(buildGood, "the tool adds, lists and marks tasks done", { passing: [`${TASKS}: ${TESTS}`] }),
    ],
  },
};

export const SIZE_CASES: EvalCase[] = [typo, oneFunction, feature, multifile, build];
