// @vitest-environment jsdom
// A file's language is told from its name; the highlighter that colours it comes when it's asked for.
import { expect, test } from "vitest";
import { renderHook, waitFor } from "@testing-library/react";
import { languageOf, useHighlighter } from "./code.ts";

test("a file's language is told from its name", () => {
  const name = (f: string) => languageOf(f)?.name ?? null;
  expect([name("apps/root/custom.d.ts"), name("App.tsx"), name("index.mjs"), name("package.json"), name(".oxfmtrc"), name("README.md")])
    .toEqual(["TypeScript", "TypeScript", "JavaScript", "JSON", "JSON", "Markdown"]);
  expect([name("ci.yml"), name("a.module.scss"), name("page.html"), name("logo.svg"), name("run.sh"), name(".zshrc"), name("Dockerfile"), name("Makefile")])
    .toEqual(["YAML", "SCSS", "HTML", "HTML", "Shell", "Shell", "Dockerfile", "Makefile"]);
  expect([name("main.py"), name("main.go"), name("lib.rs"), name("query.sql"), name("schema.graphql"), name("fix.patch"), name("pyproject.toml"), name(".editorconfig")])
    .toEqual(["Python", "Go", "Rust", "SQL", "GraphQL", "Diff", "Config", "Config"]);
  expect([name("notes.txt"), name("LICENSE"), name("archive.bin")]).toEqual([null, null, null]);
});

test("the highlighter isn't here until something asks for it, and then it is for everyone", async () => {
  const idle = renderHook(() => useHighlighter(false));
  expect(idle.result.current).toBeNull();
  const asking = renderHook(() => useHighlighter());
  expect(asking.result.current).toBeNull(); // code shows plain meanwhile
  await waitFor(() => expect(asking.result.current).not.toBeNull());
  expect(idle.result.current).toBe(asking.result.current); // one that didn't ask has it too
  expect(asking.result.current!.colourSnippet("const a = 1;", "ts")).toContain("hljs-keyword");
});
