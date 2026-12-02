// The address bar's rules: what typed text becomes, and what is turned away.
import { test } from "node:test";
import assert from "node:assert/strict";
import { toAddress } from "./address.service.ts";

test("text with a scheme is taken as it is", () => {
  assert.equal(toAddress("https://example.com/a?b=c#d"), "https://example.com/a?b=c#d");
  assert.equal(toAddress("http://example.com"), "http://example.com/");
  assert.equal(toAddress("  HTTPS://Example.com  "), "https://example.com/");
  assert.equal(toAddress("about:blank"), "about:blank");
});

test("localhost, an IP address or host:port without a scheme is http", () => {
  assert.equal(toAddress("localhost"), "http://localhost/");
  assert.equal(toAddress("localhost:4747/c/1"), "http://localhost:4747/c/1");
  assert.equal(toAddress("app.localhost:3000"), "http://app.localhost:3000/");
  assert.equal(toAddress("127.0.0.1:8080"), "http://127.0.0.1:8080/");
  assert.equal(toAddress("192.168.1.20"), "http://192.168.1.20/");
  assert.equal(toAddress("[::1]:5173"), "http://[::1]:5173/");
  assert.equal(toAddress("devbox:8000"), "http://devbox:8000/");
});

test("other bare hosts with a dot are https", () => {
  assert.equal(toAddress("example.com"), "https://example.com/");
  assert.equal(toAddress("docs.github.com/en/rest?x=1"), "https://docs.github.com/en/rest?x=1");
});

test("anything that isn't a web page is not an address", () => {
  for (const t of ["file:///etc/passwd", "chrome://settings", "javascript:alert(1)", "JavaScript:alert(1)", "data:text/html,<b>hi</b>",
    "view-source:https://example.com", "ftp://example.com", "about:settings", "mailto:a@b.c", "how do I cook rice", "hello", "", "   ", "https://", "http://exa mple.com"]) {
    assert.equal(toAddress(t), null, t);
  }
});
