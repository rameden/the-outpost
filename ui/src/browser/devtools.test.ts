// What the devtools make of the lines and requests: folding, filters, kinds, names, sizes, bodies.
import { expect, test } from "vitest";
import type { BrowserRequest } from "../../../src/shared/browser.ts";
import { type ConsoleLine, bytes, errorCount, filterLines, foldRepeats, isBad, isSecretHeader, kindOf, millis, readableBody, requestName, shortSource, statusText, upsertRows, visibleRows } from "./devtools.ts";

let seq = 0;
const line = (text: string, over: Partial<ConsoleLine> = {}): ConsoleLine => ({ tab: "t", level: "log", text, at: 1, seq: ++seq, ...over });
const req = (id: string, at: number, over: Partial<BrowserRequest> = {}): BrowserRequest => ({ tab: "t", id, url: `http://x/${id}`, method: "GET", type: "Fetch", at, done: true, ...over });

test("repeats one after another fold into one line with a count; what you ran never does", () => {
  const folded = foldRepeats([line("a"), line("a"), line("b"), line("a"), line("a", { level: "warn" }), line("1+1", { kind: "input" }), line("1+1", { kind: "input" })]);
  expect(folded.map((f) => [f.line.text, f.line.level, f.count])).toEqual([["a", "log", 2], ["b", "log", 1], ["a", "log", 1], ["a", "warn", 1], ["1+1", "log", 1], ["1+1", "log", 1]]);
});

test("a row keeps its key when older lines are trimmed off the front, so an open stack stays open", () => {
  const lines = [line("a"), line("b"), line("b"), line("c")];
  const before = foldRepeats(lines).map((f) => [f.line.text, f.key]);
  const after = foldRepeats([...lines.slice(1), line("d")]).map((f) => [f.line.text, f.key]);
  expect(after.slice(0, 2)).toEqual(before.slice(1));
});

test("the console's filters: levels shown, text in the line or its source; what you ran shows whatever the levels", () => {
  const lines = [line("hello"), line("bad", { level: "error", source: "http://x/app.js:3" }), line("2", { kind: "result" })];
  expect(filterLines(lines, new Set(["error"]), "").map((l) => l.text)).toEqual(["bad", "2"]);
  expect(filterLines(lines, new Set(["log", "error"]), "APP.JS").map((l) => l.text)).toEqual(["bad"]);
  expect(errorCount([...lines, line("x", { level: "error", kind: "result" })])).toBe(1);
});

test("a source, short", () => {
  expect(shortSource("http://localhost:5173/src/main.tsx:12")).toBe("main.tsx:12");
  expect(shortSource("http://localhost:5173/")).toBe("localhost:5173");
  expect(shortSource("<anonymous>")).toBe("<anonymous>");
});

test("rows: a known id changes in place, a new one goes on the end, only the newest are kept", () => {
  const rows = upsertRows([req("1", 1), req("2", 2)], [req("2", 2, { status: 200 }), req("3", 3)], 10);
  expect(rows.map((r) => [r.id, r.status])).toEqual([["1", undefined], ["2", 200], ["3", undefined]]);
  expect(upsertRows(rows, [req("4", 4)], 2).map((r) => r.id)).toEqual(["3", "4"]);
});

test("the rows shown: in the order they started, from the last new page unless kept, by kind and text", () => {
  const rows = [req("1", 1, { type: "Document", nav: true }), req("2", 3, { type: "Script" }), req("1:1", 0, { status: 302 }), req("3", 4, { type: "Document", nav: true }), req("4", 5, { type: "Image", url: "http://x/logo.png" })];
  expect(visibleRows(rows, { preserve: true, kind: "all", text: "" }).map((r) => r.id)).toEqual(["1:1", "1", "2", "3", "4"]);
  expect(visibleRows(rows, { preserve: false, kind: "all", text: "" }).map((r) => r.id)).toEqual(["3", "4"]);
  expect(visibleRows(rows, { preserve: true, kind: "img", text: "" }).map((r) => r.id)).toEqual(["4"]);
  expect(visibleRows(rows, { preserve: true, kind: "all", text: "LOGO" }).map((r) => r.id)).toEqual(["4"]);
});

test("kinds, names, statuses, sizes and times in words", () => {
  expect(["XHR", "Fetch", "Document", "Script", "Stylesheet", "Image", "Font", "Other"].map((type) => kindOf({ type }))).toEqual(["fetch", "fetch", "doc", "js", "css", "img", "other", "other"]);
  expect(requestName("http://x/a/b/c.js?v=2")).toBe("c.js?v=2");
  expect(requestName("http://localhost:5173/")).toBe("localhost:5173");
  expect(requestName("http://x/with%20space")).toBe("with space");
  expect(statusText(req("1", 1, { status: 404 }))).toBe("404");
  expect(statusText(req("1", 1, { done: false }))).toBe("(pending)");
  expect(statusText(req("1", 1, { error: "net::ERR_ABORTED", canceled: true }))).toBe("(canceled)");
  expect(isBad(req("1", 1, { status: 500 }))).toBe(true);
  expect(isBad(req("1", 1, { error: "x", canceled: true }))).toBe(false);
  expect([bytes(512), bytes(1500), bytes(52_000), bytes(3_400_000), bytes(undefined)]).toEqual(["512 B", "1.5 kB", "52 kB", "3.4 MB", ""]);
  expect([millis(0.42), millis(12.4), millis(1500)]).toEqual(["0.4 ms", "12 ms", "1.50 s"]);
});

test("the headers kept out of sight, and a body made readable", () => {
  expect(["Cookie", "set-cookie", "Authorization", "proxy-authorization", "Accept"].map(isSecretHeader)).toEqual([true, true, true, true, false]);
  expect(readableBody('{"a":[1]}', "application/json")).toEqual({ text: '{\n  "a": [\n    1\n  ]\n}', json: true });
  expect(readableBody("[1,2]", "text/plain").json).toBe(true);
  expect(readableBody("{not json", "application/json")).toEqual({ text: "{not json", json: false });
  expect(readableBody("<p>hi</p>", "text/html")).toEqual({ text: "<p>hi</p>", json: false });
});
