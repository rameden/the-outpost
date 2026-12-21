// The browser's bookmarks: kept in camp/browser/bookmarks.json, in your order, each address once.
import { test } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, readFileSync, utimesSync, writeFileSync } from "node:fs";
import { enterSandbox } from "../../tests/helpers/sandbox.ts";

enterSandbox("bookmarks");
const { addBookmark, loadBookmarks, moveBookmark, removeBookmark, renameBookmark, shownBookmarks, BOOKMARKS_PATH, MAX_BOOKMARKS } = await import("./bookmarks.store.ts");

const urls = () => loadBookmarks().map((b) => b.url);
const refused = (fn: () => unknown, status: number, message: RegExp) =>
  assert.throws(fn, (e: any) => e.status === status && message.test(e.message));

test("a page is added at the end, named by its title or else its address, and an address already kept isn't added twice", () => {
  assert.deepEqual(loadBookmarks(), []);
  addBookmark({ url: "http://localhost:5173/", title: "  My   app " });
  addBookmark({ url: "https://example.com/docs/", title: "" });
  const again = addBookmark({ url: "http://localhost:5173/", title: "Another name" });
  assert.deepEqual(again.map((b) => [b.url, b.title]), [["http://localhost:5173/", "My app"], ["https://example.com/docs/", "example.com/docs"]]);
  assert.match(again[0].id, /^[a-z0-9]{12}$/);
  assert.ok(!Number.isNaN(Date.parse(again[0].added)));
  assert.deepEqual(JSON.parse(readFileSync(BOOKMARKS_PATH, "utf8")), again, "kept on disk as answered");
});

test("only web pages can be bookmarked", () => {
  for (const url of ["javascript:alert(1)", "file:///etc/passwd", "about:blank", "localhost:5173", "", `https://example.com/${"x".repeat(5000)}`]) {
    refused(() => addBookmark({ url }), 400, /Only web pages/);
  }
});

test("renaming, moving and removing; an empty name goes back to the address, and a bookmark that has gone is a 404", () => {
  const [app, docs] = loadBookmarks();
  addBookmark({ url: "https://third.example/", title: "Third" });
  assert.equal(renameBookmark(app.id, "  Web  ").find((b) => b.id === app.id)?.title, "Web");
  assert.equal(renameBookmark(docs.id, "   ").find((b) => b.id === docs.id)?.title, "example.com/docs");
  assert.deepEqual(moveBookmark(app.id, 2).map((b) => b.url), ["https://example.com/docs/", "https://third.example/", "http://localhost:5173/"]);
  assert.deepEqual(moveBookmark(app.id, 0).map((b) => b.url), ["http://localhost:5173/", "https://example.com/docs/", "https://third.example/"]);
  assert.deepEqual(moveBookmark(app.id, 99).map((b) => b.url)[2], "http://localhost:5173/", "past the end is last");
  assert.deepEqual(moveBookmark(app.id, -3).map((b) => b.url)[0], "http://localhost:5173/", "before the start is first");
  refused(() => moveBookmark(app.id, "1"), 400, /counted from 0/);
  refused(() => moveBookmark(app.id, 1.5), 400, /counted from 0/);
  assert.deepEqual(removeBookmark(docs.id).map((b) => b.url), ["http://localhost:5173/", "https://third.example/"]);
  refused(() => removeBookmark(docs.id), 404, /has gone/);
  refused(() => renameBookmark("nope", "x"), 404, /has gone/);
  refused(() => moveBookmark(undefined, 0), 404, /has gone/);
});

test("a file changed on disk is read again, and what isn't a bookmark in it is left out", () => {
  writeFileSync(BOOKMARKS_PATH, JSON.stringify([
    { id: "abcdef123456", url: "https://kept.example/", title: "Kept", added: "2026-12-01T00:00:00.000Z" },
    { id: "abcdef123457", url: "https://kept.example/", title: "Same address", added: "2026-12-01T00:00:00.000Z" },
    { id: "abcdef123458", url: "javascript:alert(1)", title: "Script", added: "2026-12-01T00:00:00.000Z" },
    { id: "../../x", url: "https://bad-id.example/", title: "Bad id", added: "2026-12-01T00:00:00.000Z" },
    "not a bookmark",
  ]));
  assert.deepEqual(urls(), ["https://kept.example/"]);
  writeFileSync(BOOKMARKS_PATH, "{ torn");
  assert.deepEqual(urls(), [], "an unreadable file is no bookmarks (and is set aside)");
});

test(`no more than ${MAX_BOOKMARKS}`, () => {
  writeFileSync(BOOKMARKS_PATH, JSON.stringify(Array.from({ length: MAX_BOOKMARKS }, (_, i) =>
    ({ id: `abcdef${String(i).padStart(6, "0")}`, url: `https://example.com/${i}`, title: `${i}`, added: "2026-12-01T00:00:00.000Z" }))));
  refused(() => addBookmark({ url: "https://one-more.example/" }), 400, /200 bookmarks already/);
  assert.equal(addBookmark({ url: "https://example.com/5" }).length, MAX_BOOKMARKS, "one that's kept already is still answered");
});

test("a file that can't be opened: the browser's state keeps the bookmarks last read, and a change to them says what's wrong", async () => {
  writeFileSync(BOOKMARKS_PATH, "[]");
  addBookmark({ url: "https://example.com/kept", title: "Kept" });
  const was = readFileSync(BOOKMARKS_PATH, "utf8");
  const { browserState } = await import("../services/browser/browser.service.ts");
  const fresh: typeof import("./bookmarks.store.ts") = await import(`${"./bookmarks.store.ts"}?fresh`);
  utimesSync(BOOKMARKS_PATH, new Date(), new Date(Date.now() + 5000)); // changed since it was read, so it's read again
  chmodSync(BOOKMARKS_PATH, 0o000);
  try {
    assert.deepEqual(browserState().bookmarks.map((b) => b.title), ["Kept"]);
    assert.deepEqual(shownBookmarks().map((b) => b.title), ["Kept"]);
    assert.deepEqual(fresh.shownBookmarks(), [], "none read yet");
    assert.throws(() => addBookmark({ url: "https://example.com/new", title: "New" }), /bookmarks\.json couldn't be read/);
  } finally { chmodSync(BOOKMARKS_PATH, 0o600); }
  assert.equal(readFileSync(BOOKMARKS_PATH, "utf8"), was);
});
