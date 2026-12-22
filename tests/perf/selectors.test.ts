// The perf run's selectors against the page's source, read as text: no Chrome and no build. It
// reads what each className and id in the JSX can say, so a renamed class or a changed tag fails
// here. It can't tell whether a view opens: the run itself fails, naming the selector, when one doesn't.
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { findCommand } from "../../src/shared/commands.ts";
import { PANEL, SELECTORS, VIEWS } from "./selectors.ts";

const SRC = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "ui", "src");

// Every name an attribute gives: the string itself, or each string inside its {…}. With the tag it's on.
type Named = { tag: string; name: string };
function namesIn(source: string, attr: string): Named[] {
  const out: Named[] = [];
  for (const m of source.matchAll(new RegExp(`\\s${attr}=(?=["{])`, "g"))) {
    const at = m.index + m[0].length;
    let end = at + 1;
    if (source[at] === '"') end = source.indexOf('"', end);
    else for (let depth = 1; depth && end < source.length; end++) depth += source[end] === "{" ? 1 : source[end] === "}" ? -1 : 0;
    const value = source.slice(at, end + 1);
    const strings = source[at] === '"' ? [value.slice(1, -1)] : [...value.matchAll(/"([^"]*)"|'([^']*)'|`([^`]*)`/g)].map((s) => s[1] ?? s[2] ?? s[3]);
    const tag = [...source.slice(Math.max(0, m.index - 600), m.index + 1).matchAll(/<([A-Za-z][\w.]*)(?=\s)/g)].at(-1)?.[1] ?? "";
    for (const name of strings.flatMap((s) => s.split(/\s+/)).filter(Boolean)) out.push({ tag, name });
  }
  return out;
}

const page = readdirSync(SRC, { recursive: true, encoding: "utf8" }).filter((f) => f.endsWith(".tsx") && !f.endsWith(".test.tsx")).map((f) => readFileSync(join(SRC, f), "utf8"));
const classes = page.flatMap((s) => namesIn(s, "className")), ids = page.flatMap((s) => namesIn(s, "id"));

// The parts of a selector the page doesn't have (tag, class, id and attribute: all the run's selectors use).
function missing(sel: string): string[] {
  return sel.replace(/:not\([^)]*\)/g, "").split(/\s+/).filter((part) => {
    const m = /^([a-z]+)?(?:([.#])([\w-]+))?(?:\[([\w-]+)\])?$/.exec(part);
    assert.ok(m, `selectors.test.ts can't read "${part}" of "${sel}": teach it, or write the selector more simply`);
    const [, tag, kind, name, attr] = m;
    const named = !kind || (kind === "." ? classes : ids).some((n) => n.name === name && (!tag || n.tag === tag));
    return !named || (!!attr && !page.some((s) => new RegExp(`\\s${attr}=`, "i").test(s)));
  });
}

test("every selector the perf run looks for is in the page's source", () => {
  for (const sel of SELECTORS) assert.deepEqual(missing(sel), [], `the perf run looks for "${sel}", and nothing in ui/src draws it: fix it in tests/perf/selectors.ts`);
});

test("a selector the page has left behind is told apart", () => {
  for (const sel of [".settings", "section.term", "div.pc-term", "#feeds"]) assert.deepEqual(missing(sel), [sel]);
});

test("every view and pane the perf run opens has its /command on the page", () => {
  for (const { command } of [PANEL, ...VIEWS]) assert.equal(findCommand(command, "ui")?.name, command, `/${command} isn't a command of the page's`);
});
