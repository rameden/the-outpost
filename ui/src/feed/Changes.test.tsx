import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { Changes, fileParts } from "./Changes.tsx";

const DIFF = [
  "--- src/a.ts", "+++ src/a.ts", "@@ -1,2 +1,2 @@", " keep", "-old", "+new",
  "--- /dev/null", "+++ notes/new.md", "@@ -0,0 +1 @@", "+hello",
  "--- big.bin", "(too large to keep a copy; no diff or undo for this file)", "",
  "# Changed by shell commands in links/web", "--- links/web/x.css", "+++ /dev/null", "@@ -1 +0,0 @@", "-gone", "",
].join("\n");

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });
beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({
    undone: false, diff: DIFF,
    files: [{ path: "src/a.ts", change: "modified" }, { path: "notes/new.md", change: "created" }, { path: "big.bin", change: "modified" }, { path: "links/web/x.css", change: "deleted" }],
  }), { headers: { "content-type": "application/json" } })));
});

test("the one text the server sends is cut into a part per file, with what is said in place of a diff", () => {
  const parts = fileParts(DIFF);
  expect(parts.map((p) => p.path)).toEqual(["src/a.ts", "notes/new.md", "big.bin", "links/web/x.css"]);
  expect(parts[0].text).toBe("@@ -1,2 +1,2 @@\n keep\n-old\n+new\n");
  expect(parts[2].note).toBe("(too large to keep a copy; no diff or undo for this file)");
  expect(parts[3].heading).toBe("Changed by shell commands in links/web");
});

test("a run's changes are its files, each with its letter and counts, a diff per file, and Undo", async () => {
  render(<Changes expId="exp-1" />);
  const row = await screen.findByRole("button", { name: "src/a.ts, changed" });
  expect(row.textContent).toContain("M");
  expect(row.textContent).toContain("+1");
  expect(screen.getByRole("button", { name: "notes/new.md, created" }).textContent).toContain("A");
  expect(screen.getByRole("button", { name: "links/web/x.css, deleted" }).textContent).toContain("D");
  expect(screen.getByRole("table", { name: "What changed in src/a.ts" }).textContent).toContain("new");
  expect(screen.getByText("(too large to keep a copy; no diff or undo for this file)")).toBeTruthy();
  expect(screen.getByText("Changed by shell commands in links/web")).toBeTruthy();
  fireEvent.click(row);
  expect(row.getAttribute("aria-current")).toBe("true");
  expect(screen.getByRole("button", { name: "Undo these changes" })).toBeTruthy();
});
