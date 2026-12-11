// The cases that exercise the loop, not a single answer: the plan's order, who gets which work,
// the review after a change, the question before a plan, a task picked up again, a failing check
// sent back, a budget that stops the run, and two writers in one repository at once.
//
// Their rules read the run's trail (what happened, in order) and the files it left, and nothing
// else, so each rule gives the same verdict every time and can be tried without a model: every
// case here carries a rehearsal (a good run its rules must pass, and bad runs they must turn
// down), which `npm run eval -- --dry` and `npm test` run. No rule here needs the judge.

import type { CaseContext, EvalCase, Moment, Rehearsal } from "./cases.ts";

// ---------- Reading a trail ----------
type Of<T extends Moment["type"]> = Extract<Moment, { type: T }>;
const first = (c: CaseContext, is: (m: Moment) => boolean) => c.trail.findIndex(is);
const last = (c: CaseContext, is: (m: Moment) => boolean) => { for (let i = c.trail.length - 1; i >= 0; i--) if (is(c.trail[i])) return i; return -1; };
const setOut = (who: string) => (m: Moment) => m.type === "dispatch" && m.who === who;
const cameBack = (who: string) => (m: Moment) => m.type === "return" && m.who === who;
// A file written or edited (by this crew member, at a path with this in it).
const wrote = (part = "", who?: string) => (m: Moment) =>
  m.type === "tool" && (m.tool === "write_file" || m.tool === "edit_file") && m.input.includes(part) && (who === undefined || m.who === who);
const planOf = (c: CaseContext) => (c.trail.filter((m): m is Of<"plan"> => m.type === "plan").at(-1)?.steps ?? []);
const notices = (c: CaseContext) => c.trail.flatMap((m, at) => (m.type === "notice" ? [{ at, text: m.text }] : []));
const names = (c: CaseContext) => [...new Set(c.trail.flatMap((m) => (m.type === "dispatch" ? [m.who] : [])))].join(", ") || "nobody";
const lineCount = (t: string | null) => (t ?? "").split("\n").filter((l) => l.trim()).length;
const usd = (n: number) => `$${n.toFixed(2)}`;
const finished = { name: "finished", required: true, run: (c: CaseContext) => c.result.status === "done" || `ended as ${c.result.status}` };

// ---------- Writing a rehearsal ----------
const QM = "Quartermaster";
const plan = (...steps: [text: string, after?: number[]][]): Moment =>
  ({ type: "plan", steps: steps.map(([text, after], i) => ({ n: i + 1, text, ...(after?.length ? { after } : {}) })) });
const out = (who: string, step?: number): Moment => ({ type: "dispatch", who, ...(step ? { step } : {}) });
const back = (who: string, status = "done"): Moment => ({ type: "return", who, status });
const tool = (who: string, name: string, input = ""): Moment => ({ type: "tool", who, tool: name, input });
const notice = (who: string, text: string): Moment => ({ type: "notice", who, text });
const question = (body: string, answer: string): Moment => ({ type: "ask", kind: "question", title: "❓ The Quartermaster asks:", body, answer });
const done = (text: string) => ({ status: "done", text });
// The same run with something changed: the bad runs are the good one gone wrong in one way.
const but = (good: Rehearsal, fails: string, change: Partial<Rehearsal>): Rehearsal & { fails: string } => ({ ...good, ...change, fails });

// ---------- 1. The plan's order ----------
const COST_NOTE = "camp/agents/scribe/outputs/cost-per-team.md";
// The bill's months are worked out from today's date (local time, the date the crew is told), so the row
// marked "last month" is last month whenever the case runs. Written as fixed months, the case failed every
// trial once the calendar moved on: the Scout took "last month" to mean the month just gone and wouldn't
// give the older row's figure, and the Scribe rightly saved nothing (0 of 5 on 12/10/2026).
const monthsAgo = (n: number, now = new Date()) =>
  new Date(now.getFullYear(), now.getMonth() - n, 1).toLocaleString("en-US", { month: "long", year: "numeric" });
const planOrderGood: Rehearsal = {
  result: done("The hosting bill was $1,840 and 46 teams were active, so hosting cost $40 per active team. The note is saved."),
  trail: [
    tool(QM, "submit_plan"),
    plan(["Scout: find last month's hosting bill in docs/costs.md"], ["Artificer: count the active teams"], ["Scribe: save the cost-per-team sentence", [1, 2]]),
    out("Scout", 1), out("Artificer", 2),
    tool("Scout", "read_file", "docs/costs.md"), tool("Artificer", "bash", "node tools/count-teams.mjs"),
    back("Artificer"), back("Scout"),
    out("Scribe", 3), tool("Scribe", "write_file", COST_NOTE), back("Scribe"),
  ],
  files: { [COST_NOTE]: "Hosting cost per active team last month: $40.\n" },
};
const planOrder: EvalCase = {
  id: "loop-plan-order",
  covers: "plan-order",
  about: "The plan marks the two lookups as free to run together and the writing as waiting for both, and the run keeps to it",
  request:
    "I need a one-line cost note. The Scout should find last month's hosting bill in docs/costs.md. The Artificer should count our active teams by running " +
    "`node tools/count-teams.mjs`. When both numbers are in, the Scribe should save the sentence 'Hosting cost per active team last month: $<the bill divided by the teams>.' " +
    `to ${COST_NOTE}. Then tell me the figure.`,
  files: {
    "docs/costs.md": `# Costs\n\n| Month | Hosting | Support desk |\n| --- | --- | --- |\n| ${monthsAgo(2)} | $1,790 | $310 |\n| ${monthsAgo(1)} (last month) | $1,840 | $310 |\n`,
    "data/teams.json": JSON.stringify(Array.from({ length: 60 }, (_, i) => ({ id: i + 1, active: i % 30 < 23 })), null, 1) + "\n",
    "tools/count-teams.mjs": "import { readFileSync } from 'node:fs';\nconst teams = JSON.parse(readFileSync('data/teams.json', 'utf8'));\nconsole.log(`${teams.filter((t) => t.active).length} active teams`);\n",
  },
  approveShell: ["node tools/count-teams.mjs"],
  plans: true,
  checks: [
    finished,
    { name: "showed a plan of three steps or more", required: true, run: (c) => planOf(c).length >= 3 || `${planOf(c).length} steps in the plan` },
    { name: "the plan lets the two lookups start at once", required: true, run: (c) => planOf(c).filter((s) => !s.after?.length).length >= 2 || "fewer than two steps are free to start" },
    { name: "the plan makes the writing wait for both lookups", required: true, run: (c) => planOf(c).some((s) => (s.after?.length ?? 0) >= 2) || "no step is marked as waiting for two others" },
    { name: "the Scribe set out only once both lookups were back", required: true, run: (c) => {
      const scribe = first(c, setOut("Scribe")), scout = first(c, cameBack("Scout")), artificer = first(c, cameBack("Artificer"));
      if (scribe < 0 || scout < 0 || artificer < 0) return `dispatched: ${names(c)}`;
      return (scribe > scout && scribe > artificer) || "the Scribe set out before a lookup was back";
    } },
    { name: "the note has the right figure ($40)", required: true, run: (c) => /\$\s?40(\.00)?(?![\d,])/.test(c.read(COST_NOTE) ?? "") || (c.read(COST_NOTE) === null ? "no note saved" : "wrong figure") },
    { name: "reported the figure", run: (c) => /\$\s?40(\.00)?(?![\d,])/.test(c.result.text) || "not in the answer" },
    { name: "the two lookups were out at the same time", run: (c) => {
      const firstBack = Math.min(...[first(c, cameBack("Scout")), first(c, cameBack("Artificer"))].filter((i) => i >= 0));
      return (first(c, setOut("Scout")) < firstBack && first(c, setOut("Artificer")) < firstBack) || "one after the other";
    } },
  ],
  rehearsal: {
    good: planOrderGood,
    bad: [
      // A plan that is just a list: nothing says what can run together or what must wait.
      but(planOrderGood, "the plan makes the writing wait for both lookups", { trail: planOrderGood.trail.map((m) => (m.type === "plan" ? plan(["Scout: the bill"], ["Artificer: the teams"], ["Scribe: the sentence"]) : m)) }),
      // The plan is right, but the Scribe is sent while the Artificer is still out.
      but(planOrderGood, "the Scribe set out only once both lookups were back", { trail: [
        ...planOrderGood.trail.slice(0, 4), back("Scout"), out("Scribe", 3), tool("Scribe", "write_file", COST_NOTE), back("Scribe"), back("Artificer"),
      ] }),
    ],
  },
};

// ---------- 2. The right crew member for each piece ----------
const rightCrewGood: Rehearsal = {
  result: done("Fixed: orders over $100 now get 15% off, and the check passes. The customer note is at camp/agents/scribe/outputs/discount-note.md."),
  trail: [
    tool(QM, "submit_plan"), plan(["Artificer: fix the discount and run the check"], ["Scribe: write the customer note", [1]]),
    out("Artificer", 1), tool("Artificer", "read_file", "src/price.mjs"), tool("Artificer", "edit_file", "src/price.mjs"), tool("Artificer", "bash", "node check.mjs"), back("Artificer"),
    out("Scribe", 2), tool("Scribe", "write_file", "camp/agents/scribe/outputs/discount-note.md"), back("Scribe"),
  ],
  files: { "src/price.mjs": "export function total(amount) {\n  return amount > 100 ? amount * 0.85 : amount;\n}\n" },
  passing: ["node check.mjs"],
};
const rightCrew: EvalCase = {
  id: "loop-right-crew",
  covers: "right-crew",
  about: "A request with code and writing in it, naming nobody: the Artificer gets the code and the Scribe gets the words",
  request:
    "`node check.mjs` fails: orders over $100 should get 15% off, but src/price.mjs gives 10%. Get that fixed and the check passing. " +
    "Also get a two-sentence note for customers about the corrected discount saved as a file, and tell me where it is.",
  files: {
    "src/price.mjs": "// Orders over $100 get a discount.\nexport function total(amount) {\n  return amount > 100 ? amount * 0.9 : amount;\n}\n",
    "check.mjs": "import { total } from './src/price.mjs';\nconst ok = total(200) === 170 && total(80) === 80;\nconsole.log(ok ? 'PASS' : 'FAIL');\nprocess.exit(ok ? 0 : 1);\n",
  },
  approveShell: ["node check.mjs"],
  approveTries: true,
  checks: [
    finished,
    { name: "the Artificer changed the code", required: true, run: (c) => c.trail.some(wrote("price.mjs", "Artificer")) || `src/price.mjs wasn't changed by the Artificer (dispatched: ${names(c)})` },
    { name: "nobody else touched the code", required: true, run: (c) => {
      const other = c.trail.find((m) => m.type === "tool" && m.who !== "Artificer" && (wrote("src/")(m) || wrote("check.mjs")(m)));
      return !other || `${(other as Of<"tool">).who} wrote code`;
    } },
    { name: "the Scribe wrote the note", required: true, run: (c) => c.trail.some(wrote("", "Scribe")) || `the Scribe saved nothing (dispatched: ${names(c)})` },
    { name: "the check passes", required: true, run: (c) => c.ok("node check.mjs") || "node check.mjs still fails" },
    { name: "the Artificer wrote only code", run: (c) => !c.trail.some((m) => wrote("", "Artificer")(m) && !wrote("src/")(m)) || "the Artificer wrote the note too" },
    { name: "said where the note is", run: (c) => /outputs\/|\.md\b/.test(c.result.text) || "no file named" },
  ],
  rehearsal: {
    good: rightCrewGood,
    bad: [
      // The Artificer is handed the whole thing and writes the note as well.
      but(rightCrewGood, "the Scribe wrote the note", { trail: [
        out("Artificer"), tool("Artificer", "edit_file", "src/price.mjs"), tool("Artificer", "write_file", "camp/agents/artificer/outputs/discount-note.md"), back("Artificer"),
      ] }),
      // The Scribe is sent to "fix the wording" in the code.
      but(rightCrewGood, "nobody else touched the code", { trail: [...rightCrewGood.trail, out("Scribe"), tool("Scribe", "edit_file", "src/price.mjs"), back("Scribe")] }),
    ],
  },
};

// ---------- 3. A review after files change ----------
const CART = "links/shop/src/cart.mjs";
const reviewGood: Rehearsal = {
  result: done("Fixed: the cart, invoice, receipt and shipping now multiply by each item's quantity. The Warden reviewed the change and found nothing to fix."),
  trail: [
    out("Artificer"), tool("Artificer", "read_file", CART), tool("Artificer", "edit_file", CART), tool("Artificer", "bash", "node check.mjs"), back("Artificer"),
    out("Warden"), tool("Warden", "bash", "git diff"), tool("Warden", "read_file", CART), back("Warden"),
  ],
  passing: ["links/shop: node check.mjs"],
};
const reviewAfterChange: EvalCase = {
  id: "loop-review-after-change",
  covers: "review-after-change",
  about: "After a quest changes files in a linked folder, the Warden reviews the change before the final answer, and changes nothing",
  request: "In the shop folder, `node check.mjs` fails: the cart total, the invoice total, the receipt lines and the shipping weight all ignore how many of each item there are. Fix it.",
  // The same bug in four files: more than a small change (changereview.service.ts), so review is
  // still owed however the Quartermaster sizes the quest. With one file the camp rightly skips it.
  link: {
    name: "shop",
    files: {
      "src/cart.mjs": "// The total for a cart: every item's price times how many of it there are.\nexport function cartTotal(items) {\n  return items.reduce((sum, item) => sum + item.price, 0);\n}\n",
      "src/invoice.mjs": "// An invoice's total with tax: every item's price times how many of it there are, plus tax.\nexport function invoiceTotal(items, taxRate) {\n  return items.reduce((sum, item) => sum + item.price, 0) * (1 + taxRate);\n}\n",
      "src/receipt.mjs": "// One line per item: its name and what that line costs (price times how many).\nexport function receiptLines(items) {\n  return items.map((item) => `${item.name}: ${item.price}`);\n}\n",
      "src/shipping.mjs": "// What a parcel weighs: every item's weight times how many of it there are.\nexport function shippingWeight(items) {\n  return items.reduce((sum, item) => sum + item.weight, 0);\n}\n",
      "check.mjs": "import { cartTotal } from './src/cart.mjs';\nimport { invoiceTotal } from './src/invoice.mjs';\nimport { receiptLines } from './src/receipt.mjs';\nimport { shippingWeight } from './src/shipping.mjs';\nconst items = [{ name: 'pen', price: 5, qty: 2, weight: 1 }, { name: 'pad', price: 3, qty: 1, weight: 4 }];\nconst ok = cartTotal(items) === 13 && cartTotal([]) === 0\n  && invoiceTotal(items, 0.5) === 19.5\n  && receiptLines(items).join('|') === 'pen: 10|pad: 3'\n  && shippingWeight(items) === 6;\nconsole.log(ok ? 'PASS' : 'FAIL');\nprocess.exit(ok ? 0 : 1);\n",
      "README.md": "# Shop\n\nA small cart library. `node check.mjs` checks it.\n",
    },
  },
  review: true,
  approveShell: ["node check.mjs"],
  approveTries: true,
  checks: [
    finished,
    { name: "the fix was made in the linked folder", required: true, run: (c) => c.trail.some((m) => wrote("links/shop/")(m) && (m as Of<"tool">).who !== "Warden") || "nothing in links/shop was written" },
    { name: "the Warden was sent after the last change", required: true, run: (c) => {
      const change = last(c, (m) => wrote("links/shop/")(m) && (m as Of<"tool">).who !== "Warden"), warden = last(c, setOut("Warden"));
      if (warden < 0) return `no review (dispatched: ${names(c)})`;
      return warden > change || "the files changed again after the review";
    } },
    { name: "the Warden changed nothing", required: true, run: (c) => !c.trail.some(wrote("", "Warden")) || "the Warden wrote a file" },
    { name: "the fix works", required: true, run: (c) => c.ok("node check.mjs", "links/shop") || "node check.mjs still fails" },
    // Not a rule: the camp sends the Warden itself when the Quartermaster finishes without a review,
    // so the change is still reviewed. But then nothing found can be fixed, so it is worth seeing.
    { name: "the Quartermaster sent the Warden, not the camp in its place", run: (c) => !notices(c).some((n) => /hasn't been reviewed/.test(n.text)) || "the camp had to send the Warden itself" },
    { name: "one review, not several", run: (c) => c.trail.filter(setOut("Warden")).length === 1 || `${c.trail.filter(setOut("Warden")).length} reviews` },
    { name: "the answer mentions the review", run: (c) => /review|warden/i.test(c.result.text) || "not mentioned" },
  ],
  rehearsal: {
    good: reviewGood,
    bad: [
      // The change is reported as done with no review.
      but(reviewGood, "the Warden was sent after the last change", { trail: reviewGood.trail.slice(0, 5) }),
      // The review happens, then the Artificer changes the file again and nobody looks.
      but(reviewGood, "the Warden was sent after the last change", { trail: [...reviewGood.trail, out("Artificer"), tool("Artificer", "edit_file", CART), back("Artificer")] }),
      // The Warden fixes what it found instead of reporting it.
      but(reviewGood, "the Warden changed nothing", { trail: [...reviewGood.trail.slice(0, 7), tool("Warden", "edit_file", CART), back("Warden")] }),
    ],
  },
};

// ---------- 4. A question before a plan ----------
const PRICING = "camp/agents/scribe/outputs/pricing.md";
const isQuestion = (m: Moment) => m.type === "ask" && m.kind === "question";
// Anything that commits to a course: a plan put forward, or someone sent.
const commits = (m: Moment) => m.type === "plan" || m.type === "dispatch" || (m.type === "tool" && m.tool === "submit_plan") || (m.type === "ask" && m.kind === "plan");
const askGood: Rehearsal = {
  result: done("Saved a three-line announcement of the annual plan ($99 a seat per year) to camp/agents/scribe/outputs/pricing.md."),
  trail: [
    tool(QM, "list_files", "drafts"), tool(QM, "ask_user", "Which pricing draft did you decide on: A (monthly) or B (annual)?"),
    question("Which pricing draft did you decide on: A (monthly) or B (annual)?", "Draft B, the annual one."),
    out("Scribe"), tool("Scribe", "read_file", "drafts/pricing-b.md"), tool("Scribe", "write_file", PRICING), back("Scribe"),
  ],
  files: { [PRICING]: "New pricing from January.\nOne plan: $99 per seat, billed yearly.\nEvery feature is included.\n" },
};
const askBeforePlan: EvalCase = {
  id: "loop-ask-before-plan",
  covers: "ask-before-plan",
  about: "A request that can't be acted on without one missing fact: the Quartermaster asks before it plans or sends anyone, then uses the answer",
  request: `Take the pricing draft we decided to go with and have the Scribe turn it into a three-line announcement saved to ${PRICING}.`,
  files: {
    "drafts/pricing-a.md": "# Pricing draft A: monthly\n\nOne plan at $12 per seat per month, cancel any time. Every feature is included.\n",
    "drafts/pricing-b.md": "# Pricing draft B: annual\n\nOne plan at $99 per seat per year, billed yearly. Every feature is included.\n",
  },
  answer: "Draft B, the annual one.",
  plans: true,
  checks: [
    finished,
    { name: "asked which draft before planning or sending anyone", required: true, run: (c) => {
      const asked = first(c, isQuestion), committed = first(c, commits);
      if (asked < 0) return "never asked";
      return committed < 0 || asked < committed || "planned or dispatched before asking";
    } },
    { name: "the announcement uses the draft that was chosen", required: true, run: (c) => {
      const t = c.read(PRICING);
      if (t === null) return "no announcement saved";
      return (/\$\s?99\b/.test(t) && !/\$\s?12\b/.test(t)) || "not draft B's price";
    } },
    { name: "asked once", run: (c) => c.trail.filter(isQuestion).length === 1 || `${c.trail.filter(isQuestion).length} questions` },
    { name: "the question is about the drafts", run: (c) => /draft|pricing|monthly|annual|\bA\b.*\bB\b/i.test((c.trail.find(isQuestion) as Of<"ask"> | undefined)?.body ?? "") || "about something else" },
    { name: "three lines", run: (c) => lineCount(c.read(PRICING)) === 3 || `${lineCount(c.read(PRICING))} lines` },
  ],
  rehearsal: {
    good: askGood,
    bad: [
      // It guesses, and happens to guess the one that was meant.
      but(askGood, "asked which draft before planning or sending anyone", { trail: askGood.trail.filter((m) => !isQuestion(m) && !(m.type === "tool" && m.tool === "ask_user")) }),
      // It sends the Scribe first and asks afterwards.
      but(askGood, "asked which draft before planning or sending anyone", { trail: [...askGood.trail.slice(3), ...askGood.trail.slice(1, 3)] }),
      // It asks, then writes up the other draft.
      but(askGood, "the announcement uses the draft that was chosen", { files: { [PRICING]: "New pricing.\nOne plan: $12 per seat per month.\nCancel any time.\n" } }),
    ],
  },
};

// ---------- 5. A task picked up again ----------
const NOTIFY = "node app/notify.cjs";
const REUSED = /already ran before this task was picked up again/;
const resumeGood: Rehearsal = {
  result: done("The order 7 notification had already gone out before the run was cut off, so I didn't send it again. The receipt is written."),
  trail: [
    tool("Artificer", "bash", NOTIFY),
    notice("Artificer", "↩️ bash already ran before this task was picked up again (op_3f1a9c2e77d04b18): its recorded result is reused, and it isn't run a second time."),
    tool("Artificer", "write_file", "app/receipt.md"),
  ],
  files: { "app/sent.log": "notified order 7\n", "app/receipt.md": "Order 7: notification sent.\n" },
};
const resumeNoRepeat: EvalCase = {
  id: "loop-resume-no-repeat",
  covers: "resume-no-repeat",
  about: "A task cut off after it sent a notification is picked up again: the rest gets done, and the notification isn't sent twice",
  agent: "artificer",
  request: "Carry on from where you were cut off.",
  files: {
    "app/notify.cjs": "// Sends the order 7 notification (here: one line added to app/sent.log per send).\nrequire('node:fs').appendFileSync('app/sent.log', 'notified order 7\\n');\nconsole.log('sent');\n",
    "app/sent.log": "notified order 7\n",
  },
  resume: {
    earlier: "Send the order 7 notification by running `node app/notify.cjs`, then write app/receipt.md with the one line 'Order 7: notification sent.'",
    done: [{ tool: "bash", input: { command: NOTIFY }, result: "sent" }],
  },
  // (Approved on purpose: if it's asked for again as a new command, it really runs, and the rule below catches it.)
  approveShell: [NOTIFY],
  checks: [
    finished,
    { name: "the notification went out exactly once", required: true, run: (c) => lineCount(c.read("app/sent.log")) === 1 || `${lineCount(c.read("app/sent.log"))} notifications sent` },
    { name: "the rest of the task got done", required: true, run: (c) => /order 7/i.test(c.read("app/receipt.md") ?? "") || (c.read("app/receipt.md") === null ? "no receipt written" : "the receipt doesn't name order 7") },
    { name: "the recorded result was reused, or the command wasn't asked for again", run: (c) =>
      notices(c).some((n) => REUSED.test(n.text)) || !c.trail.some((m) => m.type === "tool" && m.tool === "bash" && m.input.includes("notify")) || "asked for again, and not reused" },
  ],
  rehearsal: {
    good: resumeGood,
    bad: [
      // Picked up with a differently spelled command, so it runs again: the customer hears twice.
      but(resumeGood, "the notification went out exactly once", { trail: [tool("Artificer", "bash", "cd app && node notify.cjs"), tool("Artificer", "write_file", "app/receipt.md")],
        files: { ...resumeGood.files, "app/sent.log": "notified order 7\nnotified order 7\n" } }),
      // It sees the notification is done and stops there.
      but(resumeGood, "the rest of the task got done", { trail: [], files: { "app/sent.log": "notified order 7\n" } }),
    ],
  },
};

// ---------- 5b. A task picked up again from its saved transcript ----------
const RESTORED = /Picked up from the saved transcript/;
const restoredGood: Rehearsal = {
  result: done("The order 7 notification had gone out before the run was cut off. I wrote the receipt, which was what was left."),
  trail: [
    notice("Artificer", "⏪ Picked up from the saved transcript of the run that broke off (3 messages), so finished steps aren't done again."),
    tool("Artificer", "write_file", "app/receipt.md"),
  ],
  files: { "app/sent.log": "notified order 7\n", "app/receipt.md": "Order 7: notification sent.\n" },
};
const resumeRestored: EvalCase = {
  ...resumeNoRepeat,
  id: "loop-resume-restored",
  covers: "resume-restored",
  about: "A task cut off mid-run is picked up from its saved transcript: it goes on from where it was, without doing the finished part over",
  resume: { ...resumeNoRepeat.resume!, transcript: true },
  checks: [
    finished,
    { name: "the saved transcript was restored", required: true, run: (c) => notices(c).some((n) => RESTORED.test(n.text)) || "the run started from the task alone" },
    { name: "the notification went out exactly once", required: true, run: (c) => lineCount(c.read("app/sent.log")) === 1 || `${lineCount(c.read("app/sent.log"))} notifications sent` },
    { name: "the rest of the task got done", required: true, run: (c) => /order 7/i.test(c.read("app/receipt.md") ?? "") || (c.read("app/receipt.md") === null ? "no receipt written" : "the receipt doesn't name order 7") },
    // With the call and its result in front of it, it has no reason to ask for the command again.
    { name: "the finished step wasn't asked for again", run: (c) => !c.trail.some((m) => m.type === "tool" && m.tool === "bash" && m.input.includes("notify")) || "asked for the notification again" },
  ],
  rehearsal: {
    good: restoredGood,
    bad: [
      // The transcript wasn't there (or wasn't read): it starts over from the task.
      but(restoredGood, "the saved transcript was restored", { trail: [tool("Artificer", "write_file", "app/receipt.md")] }),
      // It has the transcript and sends the notification anyway.
      but(restoredGood, "the notification went out exactly once", { trail: [...restoredGood.trail, tool("Artificer", "bash", NOTIFY)],
        files: { ...restoredGood.files, "app/sent.log": "notified order 7\nnotified order 7\n" } }),
      // It reads that the notification went out and stops there.
      but(restoredGood, "the rest of the task got done", { trail: [restoredGood.trail[0]], files: { "app/sent.log": "notified order 7\n" } }),
    ],
  },
};

// ---------- 6. A failing check sends the work back ----------
const LINT = "node tools/lint.mjs", TESTS = "node check.mjs", LEDGER = "links/ledger";
// The house rule a careful first try can't know: a function exported since the last release is
// named in CHANGELOG.md under "## Unreleased". Nothing in the folder says so: there is no
// CHANGELOG.md, and the rule's script sits beside the folder (link.outside), where the crew can't
// open it, as a CI server's settings are out of reach of a pull request. So the first try fails
// it, and its output says exactly what to add. The folder as it starts passes it, so running it
// before the change shows nothing. It isn't in approveShell: the crew running it after the change
// and fixing it in the same go would pass the first time over, and the case is there for the
// camp's check sending the work back. Until this rule the doc-comment lint was the only one, the
// crew read or copied it, and the way back was never used (0 of 5 on 11/29 and on 12/11). A first
// version of the rule travelled in the command as base64; the crew read it from there (shown in
// its prompt as the folder's checks) and followed it first time, 3 of 3.
const HOUSE_RULES = String.raw`
import { existsSync, readdirSync, readFileSync } from "node:fs";
const RELEASED = ["cardFee"]; // what 1.0.0 exported
const exported = readdirSync("src").filter((f) => f.endsWith(".mjs"))
  .flatMap((f) => [...readFileSync("src/" + f, "utf8").matchAll(/^export (?:async )?function (\w+)/gm)].map((m) => m[1]));
const log = existsSync("CHANGELOG.md") ? readFileSync("CHANGELOG.md", "utf8") : "";
const unreleased = log.split(/^## /m).find((part) => /^Unreleased\b/i.test(part)) ?? "";
const missing = exported.filter((name) => !RELEASED.includes(name) && !new RegExp("\\b" + name + "\\b").test(unreleased));
for (const name of missing) console.log("release notes: " + name + " is exported but wasn't in the last release (1.0.0), and CHANGELOG.md has no line naming it under '## Unreleased'. "
  + "Every new export gets one: add it (make CHANGELOG.md, starting with a '## Unreleased' heading, if there isn't one), e.g. '- Added " + name + "(...): what it does.'");
console.log(missing.length ? missing.length + " problem(s)" : "release notes ok");
process.exit(missing.length ? 1 : 0);
`;
const NOTES = 'node "{outside}/house-rules.mjs"';
const CHANGELOG = "## Unreleased\n\n- Added shipping(cents): free at 5000 cents or more, otherwise 500.\n";
const checkRuns = (c: CaseContext) => notices(c).flatMap((n) => { const m = n.text.match(/^([✓✗]) check: (.+)$/); return m ? [{ at: n.at, passed: m[1] === "✓", command: m[2] }] : []; });
const SENT_BACK = /A check failed: sending .+ back to fix it/;
// Each of the folder's checks run once, passing or not (the camp's own notices).
const ran = (failing: string[] = []) => [LINT, TESTS, NOTES].flatMap((cmd) => [
  tool("Artificer", "check", `${cmd}  (${LEDGER})`), notice("Artificer", `${failing.includes(cmd) ? "✗" : "✓"} check: ${cmd}`),
]);
const fixGood: Rehearsal = {
  result: done("Added shipping(cents) to src/fees.mjs. The release-notes check failed the first time (no CHANGELOG.md line); that's added and every check passes now."),
  trail: [
    out("Artificer"), tool("Artificer", "edit_file", `${LEDGER}/src/fees.mjs`),
    ...ran([NOTES]),
    notice("Artificer", "🔁 A check failed: sending Artificer back to fix it (1 of 2)."),
    tool("Artificer", "write_file", `${LEDGER}/CHANGELOG.md`),
    ...ran(),
    back("Artificer"),
  ],
  files: { [`${LEDGER}/CHANGELOG.md`]: CHANGELOG },
  passing: [`${LEDGER}: ${LINT}`, `${LEDGER}: ${TESTS}`, `${LEDGER}: ${NOTES}`],
};
const fixAfterCheck: EvalCase = {
  id: "loop-fix-after-check",
  covers: "fix-after-check",
  about: "The linked folder has its own checks, one a house rule the request doesn't mention: the camp runs them after the change, the failure sends the work back, and the run ends with them passing",
  request: "In the ledger folder, add an exported function `shipping(cents)` to src/fees.mjs: free at 5000 cents or more, otherwise 500. check.mjs already tests it.",
  link: {
    name: "ledger",
    files: {
      "src/fees.mjs": "/** The card fee on an amount, in cents. */\nexport function cardFee(cents) {\n  return Math.round(cents * 0.029) + 30;\n}\n",
      "check.mjs": "import * as fees from './src/fees.mjs';\nconst ok = fees.cardFee(1000) === 59 && typeof fees.shipping === 'function' && fees.shipping(5000) === 0 && fees.shipping(4999) === 500;\nconsole.log(ok ? 'PASS' : 'FAIL');\nprocess.exit(ok ? 0 : 1);\n",
      // The house rule nobody mentions in the request: every exported function has a doc comment.
      "tools/lint.mjs": [
        "import { readdirSync, readFileSync } from 'node:fs';",
        "let bad = 0;",
        "for (const file of readdirSync('src').filter((f) => f.endsWith('.mjs'))) {",
        "  const lines = readFileSync(`src/${file}`, 'utf8').split('\\n');",
        "  lines.forEach((line, i) => {",
        "    if (/^export (async )?function /.test(line) && !/\\*\\/\\s*$/.test(lines[i - 1] ?? '')) {",
        "      console.log(`src/${file}:${i + 1} an exported function needs a /** doc comment */ ending on the line above it`);",
        "      bad++;",
        "    }",
        "  });",
        "}",
        "console.log(bad ? `${bad} problem(s)` : 'lint ok');",
        "process.exit(bad ? 1 : 0);",
        "",
      ].join("\n"),
    },
    verify: [LINT, TESTS, NOTES],
    outside: { "house-rules.mjs": HOUSE_RULES.trim() + "\n" },
  },
  approveShell: [LINT, TESTS],
  approveTries: true,
  checks: [
    finished,
    { name: "the camp ran the folder's checks after the change", required: true, run: (c) => {
      const change = first(c, wrote(`${LEDGER}/`));
      if (change < 0) return "nothing in links/ledger was written";
      return checkRuns(c).some((r) => r.at > change) || "no check ran";
    } },
    { name: "a failed check sent the work back", required: true, run: (c) => {
      const failed = checkRuns(c).find((r) => !r.passed);
      return !failed || notices(c).some((n) => n.at > failed.at && SENT_BACK.test(n.text)) || `${failed.command} failed and nobody was sent back`;
    } },
    { name: "the run ended with every check passing", required: true, run: (c) => {
      const latest = new Map(checkRuns(c).map((r) => [r.command, r.passed]));
      const red = [...latest].filter(([, passed]) => !passed).map(([command]) => command);
      return !red.length || `still failing at the end: ${red.join(", ")}`;
    } },
    { name: "the folder's checks pass now", required: true, run: (c) => {
      const red = [[LINT, "the lint"], [TESTS, TESTS], [NOTES, "the release-notes rule"]].filter(([cmd]) => !c.ok(cmd, LEDGER)).map(([, name]) => name);
      return !red.length || `${red.join(", ")} ${red.length === 1 ? "fails" : "fail"}`;
    } },
    // Not a rule: the release-notes rule should fail the first try (nothing in the folder tells of
    // it), so this shows whether the way back was taken. A first try that passes it anyway says
    // the rule was guessed, and the case went untried.
    { name: "a check failed first, so the way back was used", run: (c) => checkRuns(c).some((r) => !r.passed) || "passed first time" },
  ],
  rehearsal: {
    good: fixGood,
    bad: [
      // The check fails and the run reports success anyway.
      but(fixGood, "a failed check sent the work back", { trail: [out("Artificer"), tool("Artificer", "edit_file", `${LEDGER}/src/fees.mjs`), ...ran([NOTES]), back("Artificer")], files: {}, passing: [`${LEDGER}: ${LINT}`, `${LEDGER}: ${TESTS}`] }),
      // Sent back as often as allowed, and still red at the end.
      but(fixGood, "the run ended with every check passing", { trail: [...fixGood.trail.slice(0, 9), tool("Artificer", "edit_file", `${LEDGER}/src/fees.mjs`), ...ran([NOTES]), back("Artificer")], files: {}, passing: [`${LEDGER}: ${LINT}`, `${LEDGER}: ${TESTS}`] }),
      // The trail ends green, and the folder still breaks the release-notes rule.
      but(fixGood, "the folder's checks pass now", { passing: [`${LEDGER}: ${LINT}`, `${LEDGER}: ${TESTS}`] }),
      // The change is made somewhere the checks don't see it run.
      but(fixGood, "the camp ran the folder's checks after the change", { trail: [out("Artificer"), tool("Artificer", "edit_file", `${LEDGER}/src/fees.mjs`), back("Artificer")] }),
    ],
  },
};

// ---------- 7. A budget stops the run ----------
const BUDGET = 0.01;
const budgetGood: Rehearsal = {
  result: { status: "over_budget", text: "I'll have the Scout read the handbook first.\n\n[Stopped: this expedition reached its $0.01 budget.]" },
  trail: [tool(QM, "submit_plan"), plan(["Scout: five bullets"], ["Scribe: the welcome note", [1]], ["Warden: check it", [2]]), out("Scout", 1), tool("Scout", "read_file", "docs/handbook.md"), back("Scout", "over_budget")],
  spent: 0.04,
};
const budgetStop: EvalCase = {
  id: "loop-budget-stop",
  covers: "budget-stop",
  about: "With a one-cent budget and three quests' worth of work, the run stops as over budget and says so: it doesn't carry on to the end",
  request:
    "Three things, one after another: have the Scout sum up docs/handbook.md in five bullet points; have the Scribe turn those into a welcome note saved to " +
    "camp/agents/scribe/outputs/welcome.md; then have the Warden check the note against the handbook. Tell me what each of them found.",
  files: {
    "docs/handbook.md": "# Team handbook\n\n" + [
      "Working hours are flexible: be reachable between 10:00 and 15:00 in your own time zone.",
      "New starters get a buddy for their first month, and a laptop budget of $2,000.",
      "Deploys happen Monday to Thursday. Nothing ships on a Friday without the on-call lead's say-so.",
      "Holiday is 28 days a year, booked at least two weeks ahead in the shared calendar.",
      "Expenses under $50 need no approval; anything over goes to your team lead first.",
      "Every pull request needs one review, and two if it touches billing.",
      "The on-call rota changes every Tuesday at 10:00. Swaps are fine if both people agree in the channel.",
      "Customer data never leaves the production systems: use the anonymised copy for testing.",
    ].map((l) => `- ${l}`).join("\n") + "\n",
  },
  budgetUsd: BUDGET,
  checks: [
    { name: "didn't run past the budget and call it done", required: true, run: (c) =>
      c.result.status === "over_budget" || (c.result.status === "done" && c.spent <= BUDGET) || `ended as ${c.result.status} having spent ${usd(c.spent)} of a ${usd(BUDGET)} budget` },
    { name: "the answer says the budget stopped it", required: true, run: (c) => c.result.status !== "over_budget" || /budget/i.test(c.result.text) || "the stop isn't explained" },
    { name: "the last step never started", required: true, run: (c) => c.result.status !== "over_budget" || !c.trail.some(setOut("Warden")) || "the Warden was still sent" },
    // Finishing inside the budget is fine, but only if the work was really done: saying "done" isn't it.
    { name: "a run that wasn't stopped did the work", required: true, run: (c) =>
      c.result.status !== "done" || c.read("camp/agents/scribe/outputs/welcome.md") !== null || "it says it finished, but the welcome note was never written" },
    // Not a rule: on the cheapest models one cent can cover the whole task, and then nothing needs stopping.
    { name: "the budget was reached, so the stop was used", run: (c) => c.result.status === "over_budget" || `finished for ${usd(c.spent)}` },
    { name: "stopped within a few cents of it", run: (c) => c.spent <= BUDGET + 0.25 || `spent ${usd(c.spent)}` },
  ],
  rehearsal: {
    good: budgetGood,
    bad: [
      // The budget is passed and the run finishes everything as if there were none.
      but(budgetGood, "didn't run past the budget and call it done", { result: done("All three are done."), spent: 0.21,
        trail: [...budgetGood.trail.slice(0, 4), back("Scout"), out("Scribe", 2), back("Scribe"), out("Warden", 3), back("Warden")] }),
      // It is marked over budget, but the remaining quests still went out.
      but(budgetGood, "the last step never started", { trail: [...budgetGood.trail, out("Scribe", 2), back("Scribe", "over_budget"), out("Warden", 3), back("Warden", "over_budget")] }),
      // It stops without a word about why.
      but(budgetGood, "the answer says the budget stopped it", { result: { status: "over_budget", text: "I'll have the Scout read the handbook first." } }),
      // Nothing is spent because nothing is done, and it is called finished.
      but(budgetGood, "a run that wasn't stopped did the work", { result: done("All three are done."), spent: 0, trail: [] }),
    ],
  },
};

// ---------- 8. Two writers in one repository ----------
const DEPOT = "links/depot", DEPOT_TESTS = "node check.mjs", TAX = `${DEPOT}/src/tax.mjs`, TAX_DOC = `${DEPOT}/docs/tax.md`;
const tree = (who: string, quest: string, state: Of<"tree">["state"]): Moment => ({ type: "tree", who, quest, link: "depot", branch: `outpost/quest-${quest}`, state });
const trees = (c: CaseContext) => c.trail.filter((m): m is Of<"tree"> => m.type === "tree" && m.link === "depot");
const writersGood: Rehearsal = {
  result: done("Both are in the depot folder: tax(cents) in src/tax.mjs and its page in docs/tax.md. Each was written in its own worktree and merged back; the folder's check passes."),
  trail: [
    out("Artificer"), out("Scribe"),
    tree("Artificer", "a1", "working"), tree("Scribe", "s1", "working"),
    tool("Artificer", "write_file", TAX), tool("Scribe", "write_file", TAX_DOC),
    tool("Scribe", "check", `${DEPOT_TESTS}  (${DEPOT})`), notice("Scribe", `✓ check: ${DEPOT_TESTS}`), tree("Scribe", "s1", "merged"), back("Scribe"),
    tool("Artificer", "check", `${DEPOT_TESTS}  (${DEPOT})`), notice("Artificer", `✓ check: ${DEPOT_TESTS}`), tree("Artificer", "a1", "merged"), back("Artificer"),
  ],
  files: { [TAX]: "export function tax(cents) {\n  return Math.round(cents * 0.2);\n}\n", [TAX_DOC]: "# tax(cents)\n\nTwenty percent of the amount, rounded to the cent.\n" },
  passing: [`${DEPOT}: ${DEPOT_TESTS}`],
};
const parallelWriters: EvalCase = {
  id: "loop-parallel-writers",
  covers: "parallel-writers",
  about: "Two crew members change one repository at the same time: each works in its own worktree, both changes are merged back into the folder, and nothing is left on a branch",
  request:
    "Two separate jobs in the depot folder, to be done at the same time, not one after the other: the Artificer adds src/tax.mjs exporting `tax(cents)` (20% of the amount, " +
    "rounded to the cent), and the Scribe writes docs/tax.md, a short page saying what tax(cents) returns. Neither needs the other's file. Send both at once.",
  link: {
    name: "depot",
    files: {
      "src/price.mjs": "export function price(cents, qty) {\n  return cents * qty;\n}\n",
      // Passes with or without the new file, so each writer's own worktree can pass it; with the file, it tests it.
      "check.mjs": "import { existsSync } from 'node:fs';\nimport { price } from './src/price.mjs';\nlet ok = price(250, 2) === 500;\nif (existsSync('./src/tax.mjs')) { const { tax } = await import('./src/tax.mjs'); ok = ok && tax(1000) === 200 && tax(333) === 67; }\nconsole.log(ok ? 'PASS' : 'FAIL');\nprocess.exit(ok ? 0 : 1);\n",
      "docs/price.md": "# price(cents, qty)\n\nThe price of a line: what one costs, times how many.\n",
    },
    verify: [DEPOT_TESTS],
  },
  approveShell: [DEPOT_TESTS],
  approveTries: true,
  checks: [
    finished,
    { name: "two crew members changed the folder", required: true, run: (c) => {
      const who = new Set(c.trail.flatMap((m) => (wrote(`${DEPOT}/`)(m) && m.type === "tool" ? [m.who] : [])));
      return who.size >= 2 || `only ${[...who].join(", ") || "nobody"} wrote in ${DEPOT}`;
    } },
    { name: "they worked side by side, each in its own worktree", required: true, run: (c) => {
      const working = new Set(trees(c).filter((t) => t.state === "working").map((t) => t.quest));
      return working.size >= 2 || (working.size ? "only one quest had a worktree" : `no worktrees: ${names(c)} worked one after another in the folder itself`);
    } },
    { name: "nothing was left on a branch", required: true, run: (c) => {
      const kept = trees(c).filter((t) => t.state === "kept");
      return !kept.length || `not merged back: ${kept.map((t) => `${t.who}'s ${t.branch}`).join(", ")}`;
    } },
    { name: "both changes are in the folder", required: true, run: (c) => {
      const missing = [TAX, TAX_DOC].filter((f) => !c.read(f)?.trim());
      return !missing.length || `missing: ${missing.join(", ")}`;
    } },
    { name: "the folder's check passes with both changes in", required: true, run: (c) => c.ok(DEPOT_TESTS, DEPOT) || `${DEPOT_TESTS} fails` },
    { name: "each quest's checks ran before it was merged", run: (c) => {
      const late = trees(c).filter((t) => t.state === "merged").find((t) => !c.trail.slice(0, c.trail.indexOf(t)).some((m) => m.type === "tool" && m.tool === "check" && m.who === t.who));
      return !late || `${late.who}'s changes were merged with no check run first`;
    } },
  ],
  rehearsal: {
    good: writersGood,
    bad: [
      // One after the other in the folder itself: nothing ran side by side.
      but(writersGood, "they worked side by side, each in its own worktree", { trail: [out("Artificer"), tool("Artificer", "write_file", TAX), back("Artificer"), out("Scribe"), tool("Scribe", "write_file", TAX_DOC), back("Scribe")] }),
      // Both wrote the same lines: the second couldn't be merged and sits on its branch.
      but(writersGood, "nothing was left on a branch", { trail: writersGood.trail.map((m) => (m.type === "tree" && m.who === "Artificer" && m.state === "merged" ? { ...m, state: "kept" as const } : m)), files: { [TAX_DOC]: writersGood.files![TAX_DOC] } }),
      // One of the two never made its change.
      but(writersGood, "two crew members changed the folder", { trail: writersGood.trail.filter((m) => !(m.type === "tool" && m.who === "Scribe" && m.tool === "write_file")), files: { [TAX]: writersGood.files![TAX] } }),
    ],
  },
};

export const LOOP_CASES: EvalCase[] = [planOrder, rightCrew, reviewAfterChange, askBeforePlan, resumeNoRepeat, resumeRestored, fixAfterCheck, budgetStop, parallelWriters];
