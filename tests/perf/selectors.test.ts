// The perf run's selectors against the page's source, read as text: no Chrome and no build. It
// reads what each className and id in the JSX can say, so a renamed class or a changed tag fails
// here. What it can't see: whether one part of a selector is inside another (each is looked for by
// itself), whether a class is on the component the run means or on an unrelated one, and whether a
// string in className={…} is a class or only something compared with. Nor whether a view opens: the
// run itself fails, naming the selector, when one doesn't. The few things the run finds without a
// class or an id aren't in the list (selectors.ts says which).
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { findCommand } from "../../src/shared/commands.ts";
import { PANEL, SELECTORS, VIEWS } from "./selectors.ts";

const SRC = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "ui", "src");

// The source without its comments, where a class can live on after the page has dropped it. Strings
// are matched first, so the // of an address in one isn't taken for a comment.
const uncommented = (source: string) => source.replace(/"[^"\n]*"|'[^'\n]*'|`(?:\\.|[^`\\])*`|\/\*[\s\S]*?\*\/|\/\/[^\n]*/g, (s) => (s.startsWith("/") ? " " : s));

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

type Page = { sources: string[]; classes: Named[]; ids: Named[] };
function pageOf(files: string[]): Page {
  const sources = files.map(uncommented);
  return { sources, classes: sources.flatMap((s) => namesIn(s, "className")), ids: sources.flatMap((s) => namesIn(s, "id")) };
}
const page = pageOf(readdirSync(SRC, { recursive: true, encoding: "utf8" }).filter((f) => f.endsWith(".tsx") && !f.endsWith(".test.tsx")).map((f) => readFileSync(join(SRC, f), "utf8")));

// The parts of a selector the page doesn't have (tag, class, id and attribute: all the run's selectors use).
function missing(sel: string, { sources, classes, ids }: Page = page): string[] {
  return sel.replace(/:not\([^)]*\)/g, "").split(/\s+/).filter((part) => {
    const m = /^([a-z]+)?(?:([.#])([\w-]+))?(?:\[([\w-]+)\])?$/.exec(part);
    assert.ok(m, `selectors.test.ts can't read "${part}" of "${sel}": teach it, or write the selector more simply`);
    const [, tag, kind, name, attr] = m;
    const named = !kind || (kind === "." ? classes : ids).some((n) => n.name === name && (!tag || n.tag === tag));
    return !named || (!!attr && !sources.some((s) => new RegExp(`\\s${attr}=`, "i").test(s)));
  });
}

test("every class and id the perf run looks for is in the page's source", () => {
  for (const sel of SELECTORS) assert.deepEqual(missing(sel), [], `the perf run looks for "${sel}", and nothing in ui/src draws it: fix it in tests/perf/selectors.ts`);
});

test("a selector the page has left behind is told apart", () => {
  const sample = pageOf([`
    // className="old-line" was here until the redesign
    {/* <section className="old-block" id="old-id"> */}
    <a href="https://example.com/x" className="link" />
    <section className={open ? "new-view is-open" : "new-view"} id="feed" />
  `]);
  for (const sel of ["section.new-view", ".is-open", "a.link", "#feed"]) assert.deepEqual(missing(sel, sample), [], `${sel} is drawn in the sample, and the test's reader (namesIn, uncommented) didn't find it`);
  for (const sel of [".new", "div.new-view", "#feeds", ".old-line", ".old-block", "#old-id"]) assert.deepEqual(missing(sel, sample), [sel], `${sel} isn't drawn in the sample (at most it's in a comment), and the test's reader (namesIn, uncommented) took it for drawn`);
});

test("every view and pane the perf run opens has its /command on the page", () => {
  for (const { command } of [PANEL, ...VIEWS]) assert.equal(findCommand(command, "ui")?.name, command, `/${command} isn't a command of the page's`);
});
