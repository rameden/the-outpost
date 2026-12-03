// The address bar's rules: what typed text becomes, and what is turned away.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { hostname, tmpdir } from "node:os";
import { join } from "node:path";
import { browserGate, crewRefusal, ipOf, isLocalPage, keepOut, offLimits, toAddress } from "./address.service.ts";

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

test("an IP address is read one way, however it's written", () => {
  assert.equal(ipOf("127.0.0.1"), "127.0.0.1");
  assert.equal(ipOf("[::1]"), "0:0:0:0:0:0:0:1");
  assert.equal(ipOf("::"), "0:0:0:0:0:0:0:0");
  assert.equal(ipOf("[::ffff:7f00:1]"), "127.0.0.1", "an IPv4 address carried in an IPv6 one");
  assert.equal(ipOf("::ffff:169.254.169.254"), "169.254.169.254");
  assert.equal(ipOf("[fd00:ec2::254]"), "fd00:ec2:0:0:0:0:0:254");
  assert.equal(ipOf("FE80::1%en0"), "fe80:0:0:0:0:0:0:1");
  for (const name of ["localhost", "example.com", "1.2.3", "999.1.1.1", "a::b::c", "::g", ""]) assert.equal(ipOf(name), null, name);
});

test("the crew's browser is kept out of the outpost's own doors on this machine, and of link-local addresses", () => {
  const off = { ports: new Map([[4747, "this outpost's own page"], [4700, "the star chart"], [4748, "Outpost Work"], [9222, "the port the browser itself is driven through"]]), here: new Set(["devbox", "devbox.local", "192.168.1.20", "fe80:0:0:0:0:0:0:9"]) };
  const no = (url: string) => crewRefusal(url, off);
  // Every way of naming this machine, for each door.
  for (const host of ["localhost", "LOCALHOST", "localhost.", "app.localhost", "127.0.0.1", "127.9.9.9", "[::1]", "0.0.0.0", "[::]", "[::ffff:127.0.0.1]", "2130706433", "0x7f.1", "devbox", "devbox.local", "192.168.1.20"]) {
    for (const port of [4747, 4700, 4748, 9222]) assert.ok(no(`http://${host}:${port}/x?y#z`), `${host}:${port}`);
  }
  assert.match(no("http://localhost:4747/")!, /^http:\/\/localhost:4747\/ is this outpost's own page\. Your browser is kept out of it/);
  assert.match(no("https://127.0.0.1:4748/#k=abc")!, /is Outpost Work\./);
  assert.match(no("http://user:pw@localhost:9222/json")!, /the port the browser itself is driven through/);
  // Dev servers on this machine, and other machines on the network, are as they were.
  for (const url of ["http://localhost:5173/", "http://127.0.0.1:3000/", "http://[::1]:8080/", "http://localhost/", "http://app.test:4747/", "http://192.168.1.21:4747/",
    "http://10.0.0.5:4700/", "http://172.16.0.9/", "https://example.com:4747/", "https://example.com/", "about:blank", "about:srcdoc", "data:text/html,hi", "chrome-error://chromewebdata/", "", "not an address"]) assert.equal(no(url), null, url);
  // Link-local: a cloud machine's own credentials, and a link's own addresses.
  for (const url of ["http://169.254.169.254/latest/meta-data/", "http://169.254.0.1:8080/", "http://2852039166/", "http://[::ffff:169.254.169.254]/", "http://[fd00:ec2::254]/", "http://[fe80::1]/",
    "http://metadata.google.internal/computeMetadata/v1/", "http://metadata.google.internal./"]) assert.match(no(url) ?? "", /link-local address/, url);
  // Only web pages.
  for (const url of ["file:///etc/passwd", "chrome://settings", "view-source:http://example.com/", "devtools://devtools/bundled/inspector.html"]) assert.match(no(url) ?? "", /isn't a web page/, url);

  // Nothing is free there, whatever the approval level: not looking, not acting.
  for (const level of ["ask", "god"]) for (const action of ["look", "act"] as const) {
    assert.equal(browserGate(action, "http://localhost:4747/", { level, unattended: false, off }), "refuse");
    assert.equal(browserGate(action, "http://169.254.169.254/", { level, unattended: true, off }), "refuse");
  }
  assert.equal(browserGate("act", "http://localhost:5173/", { level: "ask", unattended: true, off }), "free", "a dev server is still theirs to use");
});

test("what's off limits: this outpost's port, the star chart's, every outpost's, and Chrome's own while it runs", () => {
  const home = mkdtempSync(join(tmpdir(), "outposts-"));
  mkdirSync(join(home, "work", "camp"), { recursive: true });
  writeFileSync(join(home, "work", "camp", "outpost.json"), JSON.stringify({ name: "Work", port: 4791 }));
  const was = process.env.OUTPOSTS_DIR;
  process.env.OUTPOSTS_DIR = home;
  try {
    const off = offLimits({ CAMP_PORT: "4790", HUB_PORT: "4792", CAMP_CHART: "http://localhost:4793/" });
    assert.match(off.ports.get(4790) ?? "", /this outpost's own page/);
    assert.equal(off.ports.get(4791), "Outpost Work");
    for (const chart of [4700, 4792, 4793]) assert.match(off.ports.get(chart) ?? "", /the star chart/, String(chart));
    assert.ok(off.ports.has(4747), "the first outpost's, wherever this one runs");
    assert.equal(off.ports.has(5173), false);
    const letIn = keepOut(49222, "the port the browser itself is driven through");
    assert.equal(offLimits({}).ports.get(49222), "the port the browser itself is driven through");
    assert.ok(crewRefusal("http://127.0.0.1:49222/json/list"));
    letIn();
    assert.equal(offLimits({}).ports.has(49222), false);
    assert.equal(crewRefusal("http://127.0.0.1:49222/json/list"), null);
    // This machine's own name and addresses count as here.
    assert.ok(off.here.has(hostname().toLowerCase().replace(/\.local$/, "")));
  } finally { if (was === undefined) delete process.env.OUTPOSTS_DIR; else process.env.OUTPOSTS_DIR = was; }
});
