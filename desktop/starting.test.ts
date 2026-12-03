import assert from "node:assert/strict";
import { test } from "node:test";
import { startingBackground, startingPage } from "./starting.ts";

test("the starting page says what it's told, with nothing in the words read as markup", () => {
  const page = startingPage(`Restarting <b>Outpost</b> & "co"…`);
  assert.match(page, /<p role="status">Restarting &#60;b&#62;Outpost&#60;\/b&#62; &#38; &#34;co&#34;…<\/p>/);
  assert.ok(!page.includes("<b>"));
});

test("the starting page asks for nothing: no addresses, and a policy that allows only what's in it", () => {
  const page = startingPage("Starting the star chart…");
  assert.match(page, /Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'"/);
  assert.ok(!/https?:|\bsrc=|\bhref=|@import|url\(/.test(page));
});

test("the starting page carries the script it's given, and nothing in it can end the script early", () => {
  const page = startingPage("x", `var a = "</script><p>out</p>"; var b = "</SCRIPT>";`);
  assert.equal(page.match(/<\/script>/gi)?.length, 1);
  assert.ok(page.includes(String.raw`var a = "<\/script><p>out</p>"; var b = "<\/SCRIPT>";`));
  assert.match(startingPage("x"), /<script><\/script>/);
});

test("the window is the page's colour before the page has drawn", () => {
  const page = startingPage("x");
  assert.ok(page.includes(`background:${startingBackground(false)}`));
  assert.ok(page.includes(`background:${startingBackground(true)}`));
});
