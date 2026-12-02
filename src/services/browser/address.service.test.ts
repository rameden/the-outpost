// The address bar's rules: what typed text becomes, and what is turned away.
import { test } from "node:test";
import assert from "node:assert/strict";
import { browserGate, isLocalPage, toAddress } from "./address.service.ts";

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

test("local pages: localhost and names under it, loopback, *.test, and a blank page", () => {
  for (const u of ["http://localhost:5173/", "https://localhost/", "http://app.localhost:3000/x", "http://127.0.0.1:8080/", "http://127.4.5.6/",
    "http://[::1]:5173/", "http://shop.test/", "https://a.b.test/c", "about:blank", "http://LOCALHOST./"]) assert.equal(isLocalPage(u), true, u);
  for (const u of ["https://example.com/", "http://192.168.1.20/", "http://devbox:8000/", "https://localhost.example.com/", "https://test.com/",
    "https://example.test.com/", "file:///etc/passwd", "chrome-error://chromewebdata/", "not a url", ""]) assert.equal(isLocalPage(u), false, u);
});

test("the crew may look anywhere, act freely on local pages, and elsewhere as the approval level says", () => {
  const at = (level: string, unattended = false) => ({ level, unattended });
  for (const level of ["ask", "safe", "sandbox", "god"]) {
    assert.equal(browserGate("look", "https://example.com/", at(level)), "free");
    assert.equal(browserGate("look", "https://example.com/", at(level, true)), "free", "a scheduled job may still read the web");
    assert.equal(browserGate("act", "http://localhost:5173/", at(level)), "free");
    assert.equal(browserGate("act", "http://localhost:5173/", at(level, true)), "free");
  }
  assert.equal(browserGate("act", "https://example.com/", at("ask")), "ask");
  assert.equal(browserGate("act", "https://example.com/", at("safe")), "ask");
  assert.equal(browserGate("act", "https://example.com/", at("sandbox")), "ask", "the sandbox is for commands: a site is still asked about");
  assert.equal(browserGate("act", "https://example.com/", at("god")), "free");
  assert.equal(browserGate("act", "https://example.com/", at("god", true)), "refuse", "nobody is there to approve in a scheduled job");
  assert.equal(browserGate("act", "https://example.com/", at("ask", true)), "refuse");
});
