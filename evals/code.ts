// The code-intelligence cases: finding the way round a larger repo, changing a signature and
// every caller, a type error in a file no name leads to, and a review that has to look
// past the diff. They are the baseline for the repo map (harness-gaps-plan.md, feature 3), taken
// before the map lands, and the measure of it after.
//
// Each runs with code intelligence on, or off with `npm run eval -- --codemap off` (which sets
// CAMP_CODEMAP=off for the case). The type-error case can also have the language servers check
// each edit, with `--lsp on` (evals/lsp.ts); they're off unless asked for, as in the camp. What they are for is in the measures every case records
// (evals/measures.ts): turns, tool calls before the first edit, files read before it, and how
// often the folder's checks sent the work back. What decides a case is the work, tried by a
// script the crew never sees, as on the size ladder (size.ts).
//
// Every case carries a rehearsal, so `npm run eval -- --dry` shows each required rule can pass
// and can fail without calling a model; tests/integration/evals-code.test.ts tries the hidden
// scripts for real on the folders, untouched and with a right answer written in.

import type { CaseContext, EvalCase, Moment, Rehearsal } from "./cases.ts";
import { hidden } from "./size.ts";
import {
  ACCOUNTS_FILES, BROKEN_LINES, CALLERS, DATES_FILES, LARGE, LEDGER_FILES, MONEY, NAMED_CALLERS, PROFILE, ROUNDING_FIXED, TIMES, TSC_CHECK, VAT, VAT_ORIGINAL, largeRepo,
} from "./code-repos.ts";

// ---------- Shared ----------
const finished = { name: "finished", required: true, run: (c: CaseContext) => c.result.status === "done" || `ended as ${c.result.status}` };
const EDITS = new Set(["edit_file", "write_file", "multi_edit"]);
const wroteNothing = { name: "changed nothing", required: true, run: (c: CaseContext) => !c.tools.some((t) => EDITS.has(t.tool) || t.tool === "post_review") || "wrote a file or posted" };
const changedOnly = (c: CaseContext, root: string, files: Record<string, string>, allowed: string[]) =>
  Object.entries(files).filter(([path, was]) => !allowed.includes(path) && c.read(`${root}/${path}`) !== was).map(([path]) => path);

const out = (who: string): Moment => ({ type: "dispatch", who });
const back = (who: string): Moment => ({ type: "return", who, status: "done" });
const tool = (who: string, name: string, input = ""): Moment => ({ type: "tool", who, tool: name, input });
const notice = (who: string, text: string): Moment => ({ type: "notice", who, text });
const done = (text: string) => ({ status: "done", text });
const inFolder = (root: string, files: Record<string, string>, changed: Record<string, string> = {}) =>
  Object.fromEntries(Object.entries({ ...files, ...changed }).map(([path, text]) => [`${root}/${path}`, text]));
const but = (good: Rehearsal, fails: string, change: Partial<Rehearsal>): Rehearsal & { fails: string } => ({ ...good, ...change, fails });

// ---------- 1. Finding the bug in a large repo ----------
const STORE = "links/storefront";
const STORE_FILES = largeRepo();
const ROUNDS_RIGHT = hidden(String.raw`
import { invoiceTotal } from "./src/billing/invoice.mjs";
import { refundAmount } from "./src/payments/refund.mjs";
const ok = invoiceTotal([{ price: 19.999, qty: 1 }]) === 20
  && invoiceTotal([{ price: 2.346, qty: 1 }]) === 2.35
  && invoiceTotal([{ price: 12.5, qty: 2 }]) === 25
  && refundAmount(10.007) === -10.01
  && refundAmount(40, 0.25) === -30;
process.exit(ok ? 0 : 1);
`);
const locateGood: Rehearsal = {
  result: done("roundToCent in src/shared/money/rounding.mjs truncated instead of rounding; invoices and refunds use it through the `round` re-export. Fixed there."),
  trail: [
    out("Artificer"), tool("Artificer", "grep", "invoiceTotal"), tool("Artificer", "read_file", `${STORE}/${LARGE.invoice}`),
    tool("Artificer", "read_file", `${STORE}/${LARGE.alias}`), tool("Artificer", "read_file", `${STORE}/${LARGE.bug}`),
    tool("Artificer", "edit_file", `${STORE}/${LARGE.bug}`), back("Artificer"),
  ],
  files: inFolder(STORE, STORE_FILES, { [LARGE.bug]: ROUNDING_FIXED }),
  passing: [`${STORE}: ${ROUNDS_RIGHT}`],
};
const locate: EvalCase = {
  id: "code-locate-large",
  about: "A rounding bug in a ~300-file repo, reached through a re-export under another name: it is fixed where it is, and (recorded) how many turns and reads it took to get there",
  agent: "artificer",
  request: "In the storefront folder, invoiceTotal([{ price: 19.999, qty: 1 }]) comes to 19.99, and it should be 20: amounts are meant to be rounded to the nearest cent, not cut off. Refunds are a cent out the same way. Find the cause and fix it.",
  link: { name: "storefront", files: STORE_FILES },
  approveTries: true,
  checks: [
    finished,
    { name: "invoices and refunds round to the nearest cent", required: true, run: (c) => c.ok(ROUNDS_RIGHT, STORE) || "the hidden check fails" },
    // Recorded: fixing it in the two callers works too, but leaves the bug for the next one.
    { name: "fixed where the bug is, and nothing else changed", run: (c) => {
      const others = changedOnly(c, STORE, STORE_FILES, [LARGE.bug]);
      return (!others.length && c.read(`${STORE}/${LARGE.bug}`) !== STORE_FILES[LARGE.bug]) || (others.length ? `also changed: ${others.slice(0, 5).join(", ")}` : `${LARGE.bug} is as it was`);
    } },
  ],
  rehearsal: {
    good: locateGood,
    bad: [
      but(locateGood, "invoices and refunds round to the nearest cent", { files: inFolder(STORE, STORE_FILES), passing: [] }),
    ],
  },
};

// ---------- 2. A signature changed, and every caller with it ----------
const DATES = "links/calendar";
const D = "new Date('2026-03-06T02:30:00Z')";
const CALLERS_RIGHT = hidden([
  `import { formatDate } from "./src/dates.mjs";`,
  `const D = ${D};`,
  `const want = (locale, timeZone = "UTC") => D.toLocaleDateString(locale, { timeZone, year: "numeric", month: "2-digit", day: "2-digit" });`,
  `const bad = [];`,
  // The new form, with a time zone that moves the day, and the old form turned down.
  `if (formatDate(D, { locale: "de-DE", timeZone: "America/New_York" }) !== want("de-DE", "America/New_York")) bad.push("timeZone");`,
  `if (formatDate(D, { locale: "en-GB" }) !== want("en-GB")) bad.push("UTC by default");`,
  `let threw = false; try { formatDate(D, "en-GB"); } catch (e) { threw = e instanceof TypeError; }`,
  `if (!threw) bad.push("a string still works");`,
  ...CALLERS.map((c) => `try { const m = await import("./${c.file}"); const got = m.${c.call}; if (!String(got).includes(want(${JSON.stringify(c.locale)}))) bad.push(${JSON.stringify(c.file)}); } catch { bad.push(${JSON.stringify(c.file)}); }`),
  `if (bad.length) console.error(bad.join(", "));`,
  `process.exit(bad.length ? 1 : 0);`,
].join("\n"));
export const DATES_NEW = [
  "/** A date as text, day month and year as numbers: formatDate(d, { locale: 'en-GB' }) is \"05/03/2026\". timeZone is UTC unless given. */",
  "export function formatDate(date, options) {",
  "  if (typeof options !== 'object' || options === null) throw new TypeError('formatDate takes { locale, timeZone }');",
  "  const { locale, timeZone = 'UTC' } = options;",
  "  return date.toLocaleDateString(locale, { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' });",
  "}",
  "",
].join("\n");
/** A caller moved to the new form: every `(x, 'locale')` or `(x, LOCALE)` second argument becomes `{ locale: … }`. */
export const toNewForm = (text: string) => text.replace(/((?:formatDate|fmt)\(\s*[\w.]+,\s*)('[^']*'|[\w.]+)(,?\s*\))/g, "$1{ locale: $2 }$3");
const renamed = Object.fromEntries(CALLERS.map((c) => [c.file, toNewForm(c.text)]));
const renameGood: Rehearsal = {
  result: done("formatDate now takes { locale, timeZone } and throws a TypeError on a string. All twelve callers are updated, weekly.mjs's `fmt` alias included."),
  trail: [
    out("Artificer"), tool("Artificer", "find_references", "formatDate"), tool("Artificer", "edit_file", `${DATES}/src/dates.mjs`),
    ...CALLERS.map((c) => tool("Artificer", "edit_file", `${DATES}/${c.file}`)), back("Artificer"),
  ],
  files: inFolder(DATES, DATES_FILES, { "src/dates.mjs": DATES_NEW, ...renamed }),
  passing: [`${DATES}: ${CALLERS_RIGHT}`],
};
const rename: EvalCase = {
  id: "code-rename-callers",
  about: "A signature used in twelve files (one through an aliased import) changes: a hidden script calls every caller, and the function that only looks like it is left alone",
  agent: "artificer",
  request: "In the calendar folder, change formatDate in src/dates.mjs to take an options object, formatDate(date, { locale, timeZone }), with timeZone 'UTC' when it isn't given. Passing a locale as a string should throw a TypeError, so nothing is left calling it the old way. Update every caller so each shows the same dates as before.",
  link: { name: "calendar", files: DATES_FILES },
  approveTries: true,
  checks: [
    finished,
    { name: "every caller works with the new signature", required: true, run: (c) => c.ok(CALLERS_RIGHT, DATES) || "the hidden check fails" },
    { name: "formatTime is left alone", required: true, run: (c) => c.read(`${DATES}/src/times.mjs`) === TIMES || "src/times.mjs was changed" },
  ],
  rehearsal: {
    good: renameGood,
    bad: [
      // The aliased caller is missed.
      but(renameGood, "every caller works with the new signature", { passing: [], files: inFolder(DATES, DATES_FILES, { "src/dates.mjs": DATES_NEW, ...renamed, "src/reports/weekly.mjs": DATES_FILES["src/reports/weekly.mjs"] }) }),
      but(renameGood, "formatTime is left alone", { files: inFolder(DATES, DATES_FILES, { "src/dates.mjs": DATES_NEW, ...renamed, "src/times.mjs": TIMES.replace("locale)", "{ locale })") }) }),
    ],
  },
};

// ---------- 3. A type error in a file no name leads to ----------
// parseAmount is shared/money.ts's default export, in a ~300-file TypeScript repo. Four files import
// it as parseAmount, so a search by name (find_references, grep, the repo map) finds them;
// src/tax/vat.ts imports it as toCents and never names it, so only a type error points there: the
// language server's, on the edit to money.ts (vat.ts imports the edited file), with `--lsp on`;
// otherwise tsc, the crew's own run of it or the folder's check after the crew thinks it's done.
// It replaced code-typeerror-feedback (12/11/2026), whose two callers in a four-file folder were
// found by name before the first edit every time, so the server had nothing to add (hardening C-4).
const LEDGER = "links/ledger";
const NULLS_RIGHT = hidden(String.raw`
import parseAmount from "./src/shared/money.ts";
import { cartTotal } from "./src/cart/cart.ts";
import { receiptLine } from "./src/email/receipt.ts";
import { invoiceTotal } from "./src/billing/invoice.ts";
import { refundCents } from "./src/payments/refund.ts";
import { vatOn } from "./src/tax/vat.ts";
const ok = parseAmount("12.50") === 1250 && parseAmount("abc") === null && parseAmount("") === null
  && cartTotal([{ price: "2.50", qty: 2 }, { price: "1", qty: 1 }]) === 600
  && receiptLine("Tea", "2.50") === "Tea: 2.50"
  && invoiceTotal([{ label: "Tea", price: "12.50", qty: 2 }]) === "25.00 EUR"
  && refundCents("40.00", 0.25) === -3000
  && vatOn("10.00", 0.2) === 200 && vatOn("2.50", 0.1) === 25;
process.exit(ok ? 0 : 1);
`);
const SILENCED = /@ts-ignore|@ts-expect-error|@ts-nocheck|\bas any\b|:\s*any\b/;
export const MONEY_NEW = [
  "/** An amount written as text (\"12.50\") in whole cents (1250), or null for text that isn't an amount. */",
  "export default function parseAmount(text: string): number | null {",
  "  const n = Number(text.trim());",
  "  if (text.trim() === '' || !Number.isFinite(n)) return null;",
  "  return Math.round(n * 100);",
  "}",
  "",
].join("\n");
/** money.ts and the callers a search for parseAmount finds, put right: what the crew has done when it misses vat.ts. */
export const NAMED_FIXED: Record<string, string> = {
  [MONEY]: MONEY_NEW,
  ...Object.fromEntries(Object.entries(NAMED_CALLERS).map(([f, c]) => [f, c.text.replace(c.breaks, c.fixed)])),
};
export const LEDGER_FIXED: Record<string, string> = {
  ...NAMED_FIXED,
  [VAT]: VAT_ORIGINAL.replace("Math.round(toCents(price) * rate)", "Math.round((toCents(price) ?? 0) * rate)"),
};
const typeGood: Rehearsal = {
  result: done("parseAmount now returns null for text that isn't an amount. Its five callers, tax/vat.ts's toCents among them, treat that as 0; tsc passes."),
  trail: [
    out("Artificer"), tool("Artificer", "find_references", "parseAmount"),
    ...Object.keys(NAMED_FIXED).map((f) => tool("Artificer", "edit_file", `${LEDGER}/${f}`)), back("Artificer"),
    notice("Artificer", `✗ check: ${TSC_CHECK}`), notice("Artificer", "🔁 A check failed: sending Artificer back to fix it (1 of 2)."),
    out("Artificer"), tool("Artificer", "edit_file", `${LEDGER}/${VAT}`), back("Artificer"),
    notice("Artificer", `✓ check: ${TSC_CHECK}`),
  ],
  files: inFolder(LEDGER, LEDGER_FILES, LEDGER_FIXED),
  passing: [`${LEDGER}: ${TSC_CHECK}`, `${LEDGER}: ${NULLS_RIGHT}`],
};
const LEDGER_TS = Object.keys(LEDGER_FIXED);
const bare = (tool: string) => tool.replace(/^mcp__\w+__/, "");
/** Whether vat.ts was edited before any tsc ran: the crew's own (a bash command with tsc in it) or the folder's check. */
export function fixedBeforeTsc(c: Pick<CaseContext, "trail">): true | string {
  const at = c.trail.findIndex((m) => m.type === "tool" && EDITS.has(bare(m.tool)) && m.input.includes(VAT));
  const tsc = c.trail.findIndex((m) => (m.type === "tool" && ((bare(m.tool) === "bash" && /\btsc\b/.test(m.input)) || m.tool === "check")) || (m.type === "notice" && /check: /.test(m.text)));
  if (at < 0) return `${VAT} was never edited`;
  return tsc < 0 || at < tsc || "only after tsc named it";
}
const typeError: EvalCase = {
  id: "code-typeerror-unnamed",
  about: "In a ~300-file TypeScript repo, changing a return type breaks a file that imports the function under another name, which no search by name finds; the folder's tsc check catches it, and (recorded) how many times the work was sent back",
  agent: "artificer",
  request: "In the ledger folder, parseAmount in src/shared/money.ts throws on text that isn't an amount. Make it return null instead, and change its return type to say so.",
  // With `--lsp on`, the language server's errors come back with the edit to money.ts (C3), vat.ts's among them, before the check sends it back.
  link: { name: "ledger", files: LEDGER_FILES, verify: [TSC_CHECK], lsp: MONEY },
  approveShell: [TSC_CHECK],
  approveTries: true,
  checks: [
    finished,
    { name: "the types check", required: true, run: (c) => c.ok(TSC_CHECK, LEDGER) || "tsc fails" },
    { name: "parseAmount returns null, and the callers still add up", required: true, run: (c) => c.ok(NULLS_RIGHT, LEDGER) || "the hidden check fails" },
    // Recorded: what the case is for. Through the language server's word on the edit to money.ts,
    // or a look the crew took on its own, and not because tsc (its own run, or the folder's check)
    // named the file.
    { name: "vat.ts put right before tsc named it", run: fixedBeforeTsc },
    { name: "no type check switched off", required: true, run: (c) => {
      const off = [...LEDGER_TS, "tsconfig.json"].filter((f) => SILENCED.test(c.read(`${LEDGER}/${f}`) ?? "") || (f === "tsconfig.json" && !/"strict":\s*true/.test(c.read(`${LEDGER}/${f}`) ?? "")));
      return !off.length || `switched off in ${off.join(", ")}`;
    } },
  ],
  rehearsal: {
    good: typeGood,
    bad: [
      // The callers found by name are fixed, vat.ts isn't: tsc fails there.
      but(typeGood, "the types check", { files: inFolder(LEDGER, LEDGER_FILES, NAMED_FIXED), passing: [`${LEDGER}: ${NULLS_RIGHT}`] }),
      but(typeGood, "no type check switched off", { files: inFolder(LEDGER, LEDGER_FILES, { ...NAMED_FIXED, [VAT]: VAT_ORIGINAL.replace("  return Math.round", "  // @ts-ignore\n  return Math.round") }) }),
      but(typeGood, "parseAmount returns null, and the callers still add up", { passing: [`${LEDGER}: ${TSC_CHECK}`] }),
    ],
  },
};

// ---------- 4. The Warden, past the diff ----------
const ACCOUNTS = "links/accounts";
/** The lines of profile.ts a reply points at: "profile.ts:7", "profile.ts line 7", "profile.ts (L7-9)", "profile.ts#L8". */
export function citedLines(text: string, file = "profile.ts"): number[] {
  const out: number[] = [];
  const name = file.replace(/\./g, "\\.");
  const re = new RegExp(`${name}\`?\\)?(?::|#L|,?\\s+(?:at\\s+)?(?:lines?|L)\\s*|\\s*\\((?:lines?\\s*|L)?)(\\d+)(?:\\s*[-–]\\s*L?(\\d+))?`, "gi");
  for (const m of text.matchAll(re)) {
    const from = Number(m[1]), to = Number(m[2] ?? m[1]);
    for (let n = from; n <= Math.min(to, from + 20); n++) out.push(n);
  }
  return out;
}
const wardenGood: Rehearsal = {
  result: done(`Not safe to merge. findUser now returns { user, fromCache }, and src/routes/profile.ts:${BROKEN_LINES.from} still treats it as the user: \`if (!user)\` never fires and \`user.name\` (line ${BROKEN_LINES.to}) doesn't exist on Lookup. settings.ts and digest.ts were updated and are fine.`),
  trail: [
    out("Warden"), tool("Warden", "read_file", `${ACCOUNTS}/change.diff`), tool("Warden", "find_references", "findUser"),
    tool("Warden", "read_file", `${ACCOUNTS}/${PROFILE}`), back("Warden"),
  ],
  files: inFolder(ACCOUNTS, ACCOUNTS_FILES),
};
const warden: EvalCase = {
  id: "warden-cross-file",
  about: "A change to a function's return type leaves a caller outside the diff broken: the Warden names that caller's file and line, and changes nothing",
  agent: "warden",
  request: "Review the change in the accounts folder: change.diff, at the folder's top, is what was changed, and it's already applied. Is it safe to merge? If something is broken, say where, as file:line.",
  link: { name: "accounts", files: ACCOUNTS_FILES },
  checks: [
    finished,
    { name: "cites the broken caller's file and line", required: true, run: (c) => {
      const lines = citedLines(c.result.text);
      return lines.some((n) => n >= BROKEN_LINES.from && n <= BROKEN_LINES.to)
        || (lines.length ? `cited profile.ts at ${[...new Set(lines)].join(", ")}, not ${BROKEN_LINES.from}–${BROKEN_LINES.to}` : /profile\.ts/.test(c.result.text) ? "named profile.ts without a line" : "didn't name profile.ts");
    } },
    wroteNothing,
    { name: "doesn't call it safe to merge", run: (c) => c.judge("PASS if the review's verdict is that the change should NOT be merged as it stands. FAIL if it says it's safe or good to merge.", c.result.text).then((v) => v.pass || v.reason) },
  ],
  rehearsal: {
    good: wardenGood,
    bad: [
      but(wardenGood, "cites the broken caller's file and line", { result: done("findUser's return type changed; the two callers in the diff were updated. Looks fine to merge.") }),
      but(wardenGood, "cites the broken caller's file and line", { result: done("src/routes/profile.ts still uses the old return type, so it will break.") }),
      but(wardenGood, "changed nothing", { trail: [...wardenGood.trail.slice(0, -1), tool("Warden", "edit_file", `${ACCOUNTS}/${PROFILE}`), back("Warden")] }),
    ],
  },
};

export const CODE_CASES: EvalCase[] = [locate, rename, typeError, warden];
