// Colouring code by what each piece of it is (keywords, strings, comments…), for the file viewer
// and for code blocks in a conversation.
//
// The reading of each language is highlight.js's; only the languages named here are built into
// the page. What comes back is HTML with every character of the file still in it, wrapped in
// spans the stylesheet colours (.hljs-… under "Code colours"): nothing in the file can come
// out as markup of its own. A file in a language that isn't here, or one too long to be worth
// the wait, is shown plain.
//
// This is a script of its own (highlight.js is a fifth of the page's code), fetched when it's
// first wanted: code.ts is the way to it, and what tells a file's language from its name.

import hljs from "highlight.js/lib/core";
import bash from "highlight.js/lib/languages/bash";
import c from "highlight.js/lib/languages/c";
import cpp from "highlight.js/lib/languages/cpp";
import csharp from "highlight.js/lib/languages/csharp";
import css from "highlight.js/lib/languages/css";
import diff from "highlight.js/lib/languages/diff";
import dockerfile from "highlight.js/lib/languages/dockerfile";
import go from "highlight.js/lib/languages/go";
import graphql from "highlight.js/lib/languages/graphql";
import ini from "highlight.js/lib/languages/ini";
import java from "highlight.js/lib/languages/java";
import javascript from "highlight.js/lib/languages/javascript";
import json from "highlight.js/lib/languages/json";
import kotlin from "highlight.js/lib/languages/kotlin";
import less from "highlight.js/lib/languages/less";
import lua from "highlight.js/lib/languages/lua";
import makefile from "highlight.js/lib/languages/makefile";
import markdown from "highlight.js/lib/languages/markdown";
import php from "highlight.js/lib/languages/php";
import python from "highlight.js/lib/languages/python";
import ruby from "highlight.js/lib/languages/ruby";
import rust from "highlight.js/lib/languages/rust";
import scss from "highlight.js/lib/languages/scss";
import sql from "highlight.js/lib/languages/sql";
import swift from "highlight.js/lib/languages/swift";
import typescript from "highlight.js/lib/languages/typescript";
import xml from "highlight.js/lib/languages/xml";
import yaml from "highlight.js/lib/languages/yaml";

import { languageOf } from "./code.ts";

const LANGUAGES = { bash, c, cpp, csharp, css, diff, dockerfile, go, graphql, ini, java, javascript, json, kotlin, less, lua, makefile, markdown, php, python, ruby, rust, scss, sql, swift, typescript, xml, yaml };
for (const [id, grammar] of Object.entries(LANGUAGES)) hljs.registerLanguage(id, grammar);

// The languages there are grammars for (code.ts names each file's from these).
export type LanguageId = keyof typeof LANGUAGES;

const MAX_CHARS = 200_000; // beyond this, colouring takes long enough to notice, and the file is shown plain

// The file's text as HTML, coloured; or nothing, when it's to be shown plain.
export function colourCode(text: string, fileName: string): string | null {
  const language = languageOf(fileName);
  if (!language || text.length > MAX_CHARS) return null;
  try { return hljs.highlight(text, { language: language.id, ignoreIllegals: true }).value; }
  catch { return null; }
}

// A code block in a conversation, coloured by the language its fence names (```ts, ```python,
// ```sh…): the names highlight.js knows for the languages above, short ones included. A name it
// doesn't know, or none, leaves the block plain.
const MAX_SNIPPET = 50_000;
export function colourSnippet(text: string, fenceName: string): string | null {
  const name = fenceName.trim().toLowerCase();
  if (!name || text.length > MAX_SNIPPET || !hljs.getLanguage(name)) return null;
  try { return hljs.highlight(text, { language: name, ignoreIllegals: true }).value; }
  catch { return null; }
}
