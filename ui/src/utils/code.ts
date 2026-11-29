// Code's colours, and each file's language.
//
// The colouring itself (highlighter.ts, which is highlight.js and its grammars) is a script of
// its own, a fifth of the page's code, so it isn't part of what the page opens with: it's
// fetched a moment after the page has drawn, or when a code block or a file first asks for it,
// whichever comes first. Until it's here code shows plain, then takes its colours in place:
// the text and its lines are the same either way, so nothing on the page moves.

import { useEffect, useSyncExternalStore } from "react";
import type { LanguageId } from "./highlighter.ts";

type Highlighter = typeof import("./highlighter.ts");
let here: Highlighter | null = null;
let coming: Promise<Highlighter> | null = null;
const watching = new Set<() => void>();

// Fetch the highlighter (once). A fetch that fails is tried again by the next to ask.
export function loadHighlighter(): Promise<Highlighter> {
  coming ??= import("./highlighter.ts").then(
    (h) => { here = h; for (const tell of watching) tell(); return h; },
    (e) => { coming = null; throw e; },
  );
  return coming;
}
const watch = (tell: () => void) => { watching.add(tell); return () => { watching.delete(tell); }; };
const now = () => here;

// The highlighter, once it's here (null until then). `wanted`: there's code to colour, so fetch it.
export function useHighlighter(wanted = true): Highlighter | null {
  const h = useSyncExternalStore(watch, now, now);
  useEffect(() => { if (wanted && !here) loadHighlighter().catch(() => { /* code stays plain */ }); }, [wanted]);
  return h;
}

export type Language = { id: LanguageId; name: string };
const lang = (id: Language["id"], name: string): Language => ({ id, name });

// A file's language, from its name. The first that fits wins.
const BY_NAME: [RegExp, Language][] = [
  [/^dockerfile(\..+)?$|\.dockerfile$/i, lang("dockerfile", "Dockerfile")],
  [/^(gnu)?makefile$|\.mk$/i, lang("makefile", "Makefile")],
  [/^\.(bashrc|zshrc|profile|bash_profile|zprofile|envrc)$|\.(sh|bash|zsh|fish|command)$/i, lang("bash", "Shell")],
  [/\.(ts|tsx|mts|cts)$/i, lang("typescript", "TypeScript")],
  [/\.(js|jsx|mjs|cjs)$/i, lang("javascript", "JavaScript")],
  [/\.(json|jsonc|json5|webmanifest|map|tsbuildinfo)$|^\.(babelrc|eslintrc|prettierrc|oxfmtrc|oxlintrc|swcrc)$/i, lang("json", "JSON")],
  [/\.(md|mdx|markdown)$/i, lang("markdown", "Markdown")],
  [/\.(ya?ml)$|^\.clang-format$/i, lang("yaml", "YAML")],
  [/\.(scss|sass)$/i, lang("scss", "SCSS")],
  [/\.less$/i, lang("less", "Less")],
  [/\.(css|pcss)$/i, lang("css", "CSS")],
  [/\.(html?|xml|svg|vue|svelte|astro|plist|xhtml|xsl)$/i, lang("xml", "HTML")],
  [/\.(py|pyi|pyw)$/i, lang("python", "Python")],
  [/\.go$/i, lang("go", "Go")],
  [/\.rs$/i, lang("rust", "Rust")],
  [/\.(java)$/i, lang("java", "Java")],
  [/\.(kt|kts)$/i, lang("kotlin", "Kotlin")],
  [/\.swift$/i, lang("swift", "Swift")],
  [/\.(c|h)$/i, lang("c", "C")],
  [/\.(cc|cpp|cxx|hpp|hh|hxx|ino)$/i, lang("cpp", "C++")],
  [/\.cs$/i, lang("csharp", "C#")],
  [/\.php$/i, lang("php", "PHP")],
  [/\.(rb|rake|gemspec)$|^(gemfile|rakefile)$/i, lang("ruby", "Ruby")],
  [/\.lua$/i, lang("lua", "Lua")],
  [/\.sql$/i, lang("sql", "SQL")],
  [/\.(graphql|gql)$/i, lang("graphql", "GraphQL")],
  [/\.(diff|patch)$/i, lang("diff", "Diff")],
  [/\.(toml|ini|cfg|conf|properties|editorconfig)$|^\.(editorconfig|gitconfig|npmrc|nvmrc|gitattributes)$/i, lang("ini", "Config")],
];
export function languageOf(fileName: string): Language | null {
  const base = fileName.split("/").pop() ?? fileName;
  return BY_NAME.find(([re]) => re.test(base))?.[1] ?? null;
}
