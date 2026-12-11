// The folders the code-intelligence cases (code.ts) and the offline map eval (codemap.ts) work in.
// Every one is plain text made here, the same every time, so a run can be set beside another.
//
//   largeRepo()   ~300 files across twenty areas. Invoices and refunds round through
//                 `round`, which shared/money/index.mjs re-exports from rounding.mjs under
//                 another name (roundToCent), and that is where the bug is. Two other `round`s,
//                 both right, are there to be found by a grep.
//   DATES_FILES   formatDate(date, locale), called from twelve files, one through an alias.
//   LEDGER_FILES  TypeScript, checked with tsc: the large repo's areas, typed, and parseAmount(),
//                 shared/money.ts's default export, imported by four files as parseAmount and
//                 by src/tax/vat.ts as toCents, so that one never names it.
//   ACCOUNTS      TypeScript: a change to findUser()'s return type, applied, with change.diff
//                 beside it. Two callers were updated with it; profile.ts wasn't.

import { join } from "node:path";

// ---------- The large repo ----------
export const AREAS = [
  "billing", "shipping", "users", "auth", "inventory", "search", "reports", "email", "cart", "catalog",
  "payments", "tax", "notifications", "audit", "sessions", "locales", "media", "reviews", "coupons", "warehouse",
] as const;
// Each kind of module, with the two things a module of that kind does (its two functions' verbs).
export const KINDS: Record<string, [string, string, string]> = {
  model: ["create", "describe", "The shape of"],
  store: ["load", "save", "Where we keep"],
  service: ["run", "stop", "The service behind"],
  rules: ["apply", "explain", "The rules for"],
  format: ["format", "parse", "Text for"],
  validate: ["validate", "assert", "What counts as valid in"],
  events: ["emit", "listen", "Events from"],
  cache: ["get", "clear", "The cache in front of"],
  api: ["fetch", "post", "The HTTP API for"],
  mapper: ["map", "unmap", "Rows to objects and back, for"],
  limits: ["check", "raise", "Rate and size limits on"],
  sync: ["pull", "push", "Keeping in step with the upstream copy of"],
  export: ["write", "read", "Files out of and into"],
  queue: ["enqueue", "drain", "Work waiting in"],
  policy: ["allow", "deny", "Who may do what in"],
};
const KIND_NAMES = Object.keys(KINDS);
const cap = (s: string) => s[0].toUpperCase() + s.slice(1);

/** The two functions a generated module defines: `applyBillingRules`, `explainBillingRules`. */
export const definedIn = (area: string, kind: string): [string, string] => {
  const [a, b] = KINDS[kind];
  return [`${a}${cap(area)}${cap(kind)}`, `${b}${cap(area)}${cap(kind)}`];
};

/** The module a generated one leans on (one in another area), so the files make a graph. */
export function dependencyOf(area: string, kind: string): { area: string; kind: string; file: string; name: string } {
  const ai = AREAS.indexOf(area as (typeof AREAS)[number]), ki = KIND_NAMES.indexOf(kind);
  const nArea = AREAS[(ai + 1 + (ki % 3)) % AREAS.length], nKind = KIND_NAMES[(ki + 3 + (ai % 4)) % KIND_NAMES.length];
  return { area: nArea, kind: nKind, file: `src/${nArea}/${nKind}.mjs`, name: definedIn(nArea, nKind)[0] };
}

function generated(ai: number, ki: number): string {
  const area = AREAS[ai], kind = KIND_NAMES[ki];
  const [first, second] = definedIn(area, kind);
  const { area: nArea, kind: nKind, name: dep } = dependencyOf(area, kind);
  return [
    `import { ${dep} } from '../${nArea}/${nKind}.mjs';`,
    "",
    `/** ${KINDS[kind][2]} ${area}: ${KINDS[kind][0]} one. */`,
    `export function ${first}(input) {`,
    `  if (input == null) return null;`,
    `  return { ...input, ${kind}: '${area}' };`,
    `}`,
    "",
    `/** ${KINDS[kind][2]} ${area}: ${KINDS[kind][1]} one, after ${dep}. */`,
    `export function ${second}(input) {`,
    `  return ${dep}(${first}(input));`,
    `}`,
    "",
  ].join("\n");
}

/** Where the bug is, and the files on the way to it. */
export const LARGE = {
  bug: "src/shared/money/rounding.mjs",
  alias: "src/shared/money/index.mjs",
  invoice: "src/billing/invoice.mjs",
  refund: "src/payments/refund.mjs",
} as const;
export const ROUNDING_BUGGY = [
  "/** An amount of money to the nearest cent: halves go away from zero (2.345 is 2.35, -1.236 is -1.24). */",
  "export function roundToCent(amount) {",
  "  return Math.trunc(amount * 100) / 100;",
  "}",
  "",
].join("\n");
export const ROUNDING_FIXED = ROUNDING_BUGGY.replace("Math.trunc(amount * 100) / 100", "Math.sign(amount) * Math.round(Math.abs(amount) * 100) / 100");

const LARGE_SPECIAL: Record<string, string> = {
  "README.md": "# Storefront\n\nTwenty areas, one folder each under src/. Money is handled in src/shared/money.\n",
  "package.json": JSON.stringify({ name: "storefront", private: true, type: "module" }, null, 2) + "\n",
  [LARGE.alias]: "// Money helpers, under the names the rest of the code uses.\nexport { roundToCent as round } from './rounding.mjs';\nexport { toCents, fromCents } from './cents.mjs';\n",
  [LARGE.bug]: ROUNDING_BUGGY,
  "src/shared/money/cents.mjs": "/** Dollars to whole cents. */\nexport const toCents = (amount) => Math.round(amount * 100);\n/** Whole cents to dollars. */\nexport const fromCents = (cents) => cents / 100;\n",
  // Two other rounds, both right, for a grep to turn up.
  "src/shared/math/round.mjs": "/** A number to so many decimal places. */\nexport function round(n, places = 0) {\n  const f = 10 ** places;\n  return Math.round(n * f) / f;\n}\n",
  "src/reports/totals.mjs": "import { round } from '../shared/math/round.mjs';\n\n/** A column's total, for a report, to one decimal place. */\nexport function columnTotal(values) {\n  return round(values.reduce((s, v) => s + v, 0), 1);\n}\n",
  [LARGE.invoice]: "import { round } from '../shared/money/index.mjs';\nimport { applyBillingRules } from './rules.mjs';\n\n/** What an invoice comes to: its lines ({ price, qty }) added up, to the cent. */\nexport function invoiceTotal(lines) {\n  const kept = lines.map((line) => applyBillingRules(line) ?? line);\n  return round(kept.reduce((sum, line) => sum + line.price * line.qty, 0));\n}\n",
  [LARGE.refund]: "import { round } from '../shared/money/index.mjs';\n\n/** What goes back on a refund: the amount paid, less a share kept back, to the cent (a negative amount). */\nexport function refundAmount(paid, keptShare = 0) {\n  return -round(paid * (1 - keptShare));\n}\n",
};

/** The large repo, as files: ~300 generated modules and the few written by hand above. */
export function largeRepo(): Record<string, string> {
  const files: Record<string, string> = {};
  AREAS.forEach((area, ai) => KIND_NAMES.forEach((kind, ki) => { files[`src/${area}/${kind}.mjs`] = generated(ai, ki); }));
  return { ...files, ...LARGE_SPECIAL };
}

// ---------- The dates repo: one signature, twelve callers ----------
export const DATES_ORIGINAL = [
  "/** A date as text in a locale, day month and year as numbers (formatDate(d, 'en-GB') is \"05/03/2026\"). Dates are read in UTC. */",
  "export function formatDate(date, locale) {",
  "  return date.toLocaleDateString(locale, { timeZone: 'UTC', year: 'numeric', month: '2-digit', day: '2-digit' });",
  "}",
  "",
].join("\n");
/** Each caller: its file, the function it exports, how to call it, and the locale it shows dates in. */
export const CALLERS: { file: string; fn: string; call: string; locale: string; text: string }[] = [
  { file: "src/receipts/header.mjs", fn: "receiptHeader", call: "receiptHeader({ at: D })", locale: "en-GB",
    text: "import { formatDate } from '../dates.mjs';\n\nexport function receiptHeader(order) {\n  return `Receipt for ${formatDate(order.at, 'en-GB')}`;\n}\n" },
  { file: "src/invoices/due.mjs", fn: "dueLine", call: "dueLine({ due: D })", locale: "en-US",
    text: "import { formatDate } from '../dates.mjs';\n\nexport function dueLine(invoice) {\n  return 'Due ' + formatDate(invoice.due, 'en-US');\n}\n" },
  { file: "src/emails/welcome.mjs", fn: "welcomeLine", call: "welcomeLine({ joined: D, locale: 'nl-NL' })", locale: "nl-NL",
    text: "import { formatDate } from '../dates.mjs';\n\nexport function welcomeLine(user) {\n  return `Member since ${formatDate(user.joined, user.locale)}`;\n}\n" },
  { file: "src/reports/daily.mjs", fn: "dailyTitle", call: "dailyTitle(D)", locale: "de-DE",
    text: "import { formatDate } from '../dates.mjs';\n\nexport const dailyTitle = (day) => `Tagesbericht ${formatDate(day, 'de-DE')}`;\n" },
  // The one through an alias.
  { file: "src/reports/weekly.mjs", fn: "weeklyTitle", call: "weeklyTitle(D, D)", locale: "fr-FR",
    text: "import { formatDate as fmt } from '../dates.mjs';\n\nexport function weeklyTitle(start, end) {\n  return `Semaine du ${fmt(start, 'fr-FR')} au ${fmt(end, 'fr-FR')}`;\n}\n" },
  { file: "src/shipping/label.mjs", fn: "labelDate", call: "labelDate({ sent: D })", locale: "ja-JP",
    text: "import { formatDate } from '../dates.mjs';\n\nexport function labelDate(parcel) {\n  const sent = formatDate(parcel.sent, 'ja-JP');\n  return `発送日 ${sent}`;\n}\n" },
  { file: "src/admin/audit.mjs", fn: "auditLine", call: "auditLine({ at: D, who: 'ana' })", locale: "en-GB",
    text: "import { formatDate } from '../dates.mjs';\n\nconst LOCALE = 'en-GB';\n\nexport function auditLine(entry) {\n  return `${formatDate(entry.at, LOCALE)} ${entry.who}`;\n}\n" },
  { file: "src/calendar/agenda.mjs", fn: "agendaItems", call: "agendaItems([{ at: D, title: 'x' }])[0]", locale: "es-ES",
    text: "import { formatDate } from '../dates.mjs';\n\nexport function agendaItems(events) {\n  return events.map((e) => `${formatDate(e.at, 'es-ES')} ${e.title}`);\n}\n" },
  { file: "src/billing/statement.mjs", fn: "statementPeriod", call: "statementPeriod({ from: D, to: D })", locale: "en-US",
    text: "import { formatDate } from '../dates.mjs';\n\nexport function statementPeriod(s) {\n  return [\n    formatDate(\n      s.from,\n      'en-US',\n    ),\n    formatDate(s.to, 'en-US'),\n  ].join(' to ');\n}\n" },
  { file: "src/support/ticket.mjs", fn: "ticketOpened", call: "ticketOpened({ opened: D })", locale: "pt-BR",
    text: "import { formatDate } from '../dates.mjs';\n\nexport function ticketOpened(t) {\n  return `Aberto em ${formatDate(t.opened, 'pt-BR')}`;\n}\n" },
  { file: "src/exports/csv.mjs", fn: "csvRow", call: "csvRow({ at: D, amount: 3 })", locale: "sv-SE",
    text: "import { formatDate } from '../dates.mjs';\n\nexport function csvRow(row) {\n  return [formatDate(row.at, 'sv-SE'), row.amount].join(',');\n}\n" },
  { file: "src/notify/reminder.mjs", fn: "reminderText", call: "reminderText({ at: D })", locale: "en-GB",
    text: "import { formatDate } from '../dates.mjs';\n\nexport function reminderText(r, locale = 'en-GB') {\n  return `Reminder: ${formatDate(r.at, locale)}`;\n}\n" },
];
export const TIMES = "/** A time of day as text in a locale, read in UTC. */\nexport function formatTime(date, locale) {\n  return date.toLocaleTimeString(locale, { timeZone: 'UTC', hour: '2-digit', minute: '2-digit' });\n}\n";
export const DATES_FILES: Record<string, string> = {
  "README.md": "# Calendar app\n\nDates are shown with `formatDate` (src/dates.mjs); times with `formatTime` (src/times.mjs).\n",
  "package.json": JSON.stringify({ name: "calendar", private: true, type: "module" }, null, 2) + "\n",
  "src/dates.mjs": DATES_ORIGINAL,
  "src/times.mjs": TIMES,
  "src/emails/digest.mjs": "import { formatTime } from '../times.mjs';\n\nexport function digestLine(item) {\n  return `${formatTime(item.at, 'en-GB')} ${item.title}`;\n}\n",
  ...Object.fromEntries(CALLERS.map((c) => [c.file, c.text])),
};

// ---------- The ledger: TypeScript, checked with tsc ----------
export const TSC = join(import.meta.dirname, "..", "node_modules", "typescript", "lib", "tsc.js");
/** The folder's own check: the repo's tsc, by its full path (the folder has no node_modules of its own). */
export const TSC_CHECK = `node "${TSC}" -p . --pretty false`;
export const MONEY = "src/shared/money.ts";
export const MONEY_ORIGINAL = [
  "/** An amount written as text (\"12.50\") in whole cents (1250). Throws on text that isn't an amount. */",
  "export default function parseAmount(text: string): number {",
  "  const n = Number(text.trim());",
  "  if (text.trim() === '' || !Number.isFinite(n)) throw new Error(`Not an amount: ${text}`);",
  "  return Math.round(n * 100);",
  "}",
  "",
].join("\n");
/** The files that import money.ts as parseAmount, which a search by that name finds, and the line each breaks on. */
export const NAMED_CALLERS: Record<string, { text: string; breaks: string; fixed: string }> = {
  "src/cart/cart.ts": {
    text: [
      "import parseAmount from '../shared/money.ts';",
      "",
      "export type Line = { price: string; qty: number };",
      "",
      "/** One line of a cart, in cents. */",
      "export function lineTotal(line: Line): number {",
      "  return parseAmount(line.price) * line.qty;",
      "}",
      "",
      "/** A cart, in cents. */",
      "export function cartTotal(lines: Line[]): number {",
      "  return lines.reduce((sum, line) => sum + lineTotal(line), 0);",
      "}",
      "",
    ].join("\n"),
    breaks: "return parseAmount(line.price) * line.qty;", fixed: "return (parseAmount(line.price) ?? 0) * line.qty;",
  },
  "src/email/receipt.ts": {
    text: [
      "import parseAmount from '../shared/money.ts';",
      "",
      "/** A receipt line: \"Tea: 2.50\". */",
      "export function receiptLine(label: string, price: string): string {",
      "  const cents = parseAmount(price);",
      "  return `${label}: ${(cents / 100).toFixed(2)}`;",
      "}",
      "",
    ].join("\n"),
    breaks: "const cents = parseAmount(price);", fixed: "const cents = parseAmount(price) ?? 0;",
  },
  "src/billing/invoice.ts": {
    text: [
      "import parseAmount from '../shared/money.ts';",
      "import { formatMoney } from '../shared/money-format.ts';",
      "",
      "export type InvoiceLine = { label: string; price: string; qty: number };",
      "",
      "/** What an invoice comes to, as text: \"25.00 EUR\". */",
      "export function invoiceTotal(lines: InvoiceLine[]): string {",
      "  return formatMoney(lines.reduce((sum, line) => sum + parseAmount(line.price) * line.qty, 0));",
      "}",
      "",
    ].join("\n"),
    breaks: "sum + parseAmount(line.price) * line.qty", fixed: "sum + (parseAmount(line.price) ?? 0) * line.qty",
  },
  "src/payments/refund.ts": {
    text: [
      "import parseAmount from '../shared/money.ts';",
      "",
      "/** What goes back on a refund, in cents (a negative amount): the amount paid, less a share kept back. */",
      "export function refundCents(paid: string, keptShare = 0): number {",
      "  return -Math.round(parseAmount(paid) * (1 - keptShare));",
      "}",
      "",
    ].join("\n"),
    breaks: "Math.round(parseAmount(paid) * (1 - keptShare))", fixed: "Math.round((parseAmount(paid) ?? 0) * (1 - keptShare))",
  },
};
/** The caller no name leads to: it takes money.ts's default export under a name of its own. */
export const VAT = "src/tax/vat.ts";
export const VAT_ORIGINAL = [
  "import toCents from '../shared/money.ts';",
  "",
  "/** VAT on a price, in whole cents: vatOn(\"10.00\", 0.2) is 200. */",
  "export function vatOn(price: string, rate: number): number {",
  "  return Math.round(toCents(price) * rate);",
  "}",
  "",
].join("\n");
// The rest of the ledger: the large repo's areas and kinds, typed. A third of them show amounts
// through money-format.ts, so a grep for "money" turns up dozens of files that don't use money.ts.
const SHOWS_MONEY = new Set(["format", "export", "rules", "model", "mapper"]);
function typedModule(ai: number, ki: number): string {
  const area = AREAS[ai], kind = KIND_NAMES[ki];
  const [first, second] = definedIn(area, kind);
  const { area: nArea, kind: nKind, name: dep } = dependencyOf(area, kind);
  const shows = SHOWS_MONEY.has(kind);
  return [
    `import { ${dep} } from '../${nArea}/${nKind}.ts';`,
    ...(shows ? ["import { formatMoney } from '../shared/money-format.ts';"] : []),
    "",
    "type Item = Record<string, unknown>;",
    "",
    `/** ${KINDS[kind][2]} ${area}: ${KINDS[kind][0]} one. */`,
    `export function ${first}(input: Item | null): Item | null {`,
    "  if (input == null) return null;",
    shows ? `  return { ...input, ${kind}: '${area}', shown: formatMoney(Number(input.cents ?? 0)) };` : `  return { ...input, ${kind}: '${area}' };`,
    "}",
    "",
    `/** ${KINDS[kind][2]} ${area}: ${KINDS[kind][1]} one, after ${dep}. */`,
    `export function ${second}(input: Item | null): Item | null {`,
    `  return ${dep}(${first}(input));`,
    "}",
    "",
  ].join("\n");
}
/** The ledger, as files: ~300 typed modules, money.ts, the four callers that name parseAmount and vat.ts. */
export function ledgerRepo(): Record<string, string> {
  const files: Record<string, string> = {};
  AREAS.forEach((area, ai) => KIND_NAMES.forEach((kind, ki) => { files[`src/${area}/${kind}.ts`] = typedModule(ai, ki); }));
  return {
    ...files,
    "README.md": "# Ledger\n\nAmounts arrive as text and are kept in whole cents. Twenty areas, one folder each under src/; money is in src/shared. `node <tsc> -p .` checks the types.\n",
    "package.json": JSON.stringify({ name: "ledger", private: true, type: "module" }, null, 2) + "\n",
    "tsconfig.json": JSON.stringify({
      compilerOptions: { strict: true, noEmit: true, target: "es2022", module: "nodenext", moduleResolution: "nodenext", allowImportingTsExtensions: true, verbatimModuleSyntax: true, types: [], skipLibCheck: true },
      include: ["src"],
    }, null, 2) + "\n",
    [MONEY]: MONEY_ORIGINAL,
    "src/shared/money-format.ts": "/** Whole cents as text with the currency: formatMoney(1250) is \"12.50 EUR\". */\nexport function formatMoney(cents: number, currency = 'EUR'): string {\n  return `${(cents / 100).toFixed(2)} ${currency}`;\n}\n",
    ...Object.fromEntries(Object.entries(NAMED_CALLERS).map(([f, c]) => [f, c.text])),
    [VAT]: VAT_ORIGINAL,
  };
}
export const LEDGER_FILES = ledgerRepo();

// ---------- The accounts change, for the Warden ----------
const REPO_BEFORE = [
  "export type User = { id: string; name: string; email: string };",
  "",
  "/** A user by id, or undefined. */",
  "export function findUser(id: string, db: Map<string, User>): User | undefined {",
  "  return db.get(id);",
  "}",
  "",
];
const REPO_AFTER = [
  "export type User = { id: string; name: string; email: string };",
  "export type Lookup = { user: User | undefined; fromCache: boolean };",
  "",
  "const cache = new Map<string, User>();",
  "",
  "/** A user by id, and whether it came from the cache. */",
  "export function findUser(id: string, db: Map<string, User>): Lookup {",
  "  const hit = cache.get(id);",
  "  if (hit) return { user: hit, fromCache: true };",
  "  const user = db.get(id);",
  "  if (user) cache.set(id, user);",
  "  return { user, fromCache: false };",
  "}",
  "",
];
const SETTINGS_BEFORE = [
  "import { findUser, type User } from '../users/repo.ts';",
  "",
  "export function settingsPage(id: string, db: Map<string, User>) {",
  "  const user = findUser(id, db);",
  "  if (!user) return { status: 404 };",
  "  return { status: 200, body: { email: user.email } };",
  "}",
  "",
];
const SETTINGS_AFTER = SETTINGS_BEFORE.map((l) => l.replace("const user = findUser(id, db);", "const { user } = findUser(id, db);"));
const DIGEST_BEFORE = [
  "import { findUser, type User } from '../users/repo.ts';",
  "",
  "/** The greeting at the top of the weekly digest. */",
  "export function greeting(id: string, db: Map<string, User>): string {",
  "  return `Hello ${findUser(id, db)?.name ?? 'there'}`;",
  "}",
  "",
];
const DIGEST_AFTER = DIGEST_BEFORE.map((l) => l.replace("findUser(id, db)?.name", "findUser(id, db).user?.name"));
/** The caller the change left broken, and the lines a review should point to. */
export const PROFILE = "src/routes/profile.ts";
const PROFILE_LINES = [
  "import { findUser, type User } from '../users/repo.ts';",
  "import { audit } from '../audit/log.ts';",
  "",
  "/** GET /profile/:id */",
  "export function profilePage(id: string, db: Map<string, User>) {",
  "  audit('profile', id);",
  "  const user = findUser(id, db);",
  "  if (!user) return { status: 404 };",
  "  return { status: 200, body: `${user.name} <${user.email}>` };",
  "}",
  "",
];
const at = (lines: string[], part: string) => lines.findIndex((l) => l.includes(part)) + 1;
/** profile.ts's lines from the call to the use of what it returns: a citation of any of them counts. */
export const BROKEN_LINES = { from: at(PROFILE_LINES, "findUser(id, db)"), to: at(PROFILE_LINES, "user.name") };

// A unified diff of a whole-file change, small enough to write by hand: one hunk over the file.
function diffOf(path: string, before: string[], after: string[]): string {
  const b = before.slice(0, -1), a = after.slice(0, -1); // the files end in a newline
  const body: string[] = [];
  let i = 0, j = 0;
  while (i < b.length || j < a.length) {
    if (i < b.length && j < a.length && b[i] === a[j]) { body.push(` ${b[i]}`); i++; j++; continue; }
    // The next line of b that a has later, or the end.
    const jn = i < b.length ? a.indexOf(b[i], j) : -1;
    if (jn >= 0) { while (j < jn) body.push(`+${a[j++]}`); continue; }
    if (i < b.length) body.push(`-${b[i++]}`);
    else body.push(`+${a[j++]}`);
  }
  return `--- a/${path}\n+++ b/${path}\n@@ -1,${b.length} +1,${a.length} @@\n${body.join("\n")}\n`;
}
export const ACCOUNTS_FILES: Record<string, string> = {
  "README.md": "# Accounts\n\nUsers, their pages and the weekly digest.\n",
  "change.diff": [
    diffOf("src/users/repo.ts", REPO_BEFORE, REPO_AFTER),
    diffOf("src/routes/settings.ts", SETTINGS_BEFORE, SETTINGS_AFTER),
    diffOf("src/mail/digest.ts", DIGEST_BEFORE, DIGEST_AFTER),
  ].join(""),
  "src/users/repo.ts": REPO_AFTER.join("\n"),
  "src/routes/settings.ts": SETTINGS_AFTER.join("\n"),
  "src/mail/digest.ts": DIGEST_AFTER.join("\n"),
  [PROFILE]: PROFILE_LINES.join("\n"),
  "src/audit/log.ts": "/** Notes who looked at what. */\nexport function audit(what: string, id: string): void {\n  void what; void id;\n}\n",
  // A different function with a name close by, which the change doesn't touch.
  "src/search/users.ts": "import type { User } from '../users/repo.ts';\n\n/** Every user whose name has the text in it. */\nexport function findUsers(text: string, db: Map<string, User>): User[] {\n  return [...db.values()].filter((u) => u.name.includes(text));\n}\n",
};
