import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "vitest";
import type { BrowserRequestDetails } from "../../../src/shared/browser.ts";
import { curlOf, harName, harOf, holdsSecrets, secretField, secretName, shellQuote } from "./requestExport.ts";

const req = (o: Partial<BrowserRequestDetails> = {}): BrowserRequestDetails => ({
  tab: "T1", id: "1", url: "https://example.com/api?q=1&r=two", method: "GET", type: "Fetch", at: Date.UTC(2026, 11, 3, 9, 30), done: true,
  status: 200, statusText: "OK", mimeType: "application/json", size: 120, ms: 42,
  requestHeaders: { accept: "*/*" }, responseHeaders: { "content-type": "application/json" }, ...o,
});

// What a shell makes of a word: the word given back, unchanged. (bash: $'…' isn't in every sh.)
// The tests that run one are skipped, and say so, where there's no /bin/bash (Windows).
const BASH = "/bin/bash";
const shellSays = (word: string) => execFileSync(BASH, ["-c", `printf %s ${word}`], { encoding: "utf8" });
const inBash = test.skipIf(!existsSync(BASH));
// The command's own line joins (a space, a backslash, a newline, two spaces), and its words.
const JOIN = " \\\n  ";
const wordsOf = (command: string) => command.split(JOIN);
// Control characters: none of the command but its own joins may hold one.
const CONTROL = /[\u0000-\u001F\u007F-\u009F]/;

test("a word is single-quoted, its quotes closed, escaped and opened again", () => {
  expect(shellQuote("plain")).toBe("'plain'");
  expect(shellQuote("it's")).toBe("'it'\\''s'");
});
inBash("in bash: quotes, newlines and non-ASCII come through a shell unchanged", () => {
  for (const s of ["it's", "''", "a\nb\nc", "naïve — 日本語 🙂", "$HOME `x` \\n \"q\"", ""]) expect(shellSays(shellQuote(s))).toBe(s);
});

test("a GET: the address, its headers, and no -X", () => {
  const { command, secrets, body } = curlOf(req());
  expect(command).toBe("curl 'https://example.com/api?q=1&r=two' \\\n  -H 'accept: */*'");
  expect(secrets).toBe(false);
  expect(body).toBe("none");
});

test("pseudo-headers, Content-Length and Host are left out; Accept-Encoding becomes --compressed", () => {
  const { command } = curlOf(req({ method: "POST", postData: '{"a":1}', requestHeaders: {
    ":authority": "example.com", ":method": "POST", ":path": "/api", ":scheme": "https", "Content-Length": "7", host: "example.com",
    "accept-encoding": "gzip, deflate, br", "content-type": "application/json" } }));
  expect(command).not.toMatch(/:authority|:method|:path|:scheme|content-length|host:|accept-encoding/i);
  expect(command).toContain("-H 'content-type: application/json'");
  expect(command).toContain(`--data-raw '{"a":1}'`);
  expect(command.endsWith("--compressed")).toBe(true);
  expect(command).not.toContain("-X"); // (curl sends data as a POST)
});

test("--compressed only when the request asked for it", () => {
  expect(curlOf(req()).command).not.toContain("--compressed");
  expect(curlOf(req({ requestHeaders: { "accept-encoding": "identity" } })).command).not.toContain("--compressed");
});

test("a body with quotes, newlines and non-ASCII goes as it was sent", () => {
  const text = "name=O'Brien\nnote=café ☕";
  const { command } = curlOf(req({ method: "PUT", postData: text }));
  expect(command).toContain("-X 'PUT'");
  expect(command).toContain(`--data-raw 'name=O'\\''Brien\nnote=café ☕'`);
});
inBash("in bash: a body with quotes, newlines and non-ASCII reads back as it was sent", () => {
  const text = "name=O'Brien\nnote=café ☕";
  expect(shellSays(curlOf(req({ method: "PUT", postData: text })).command.split("--data-raw ")[1])).toBe(text);
});

test("a binary body is left out, and so is one the server didn't keep: said in what's returned, never as a line in the command", () => {
  const bin = curlOf(req({ method: "POST", postData: "PNG\u0000\u0001�", requestHeaders: { "content-type": "image/png" } }));
  expect(bin.body).toBe("binary");
  expect(bin.command).not.toContain("--data-raw");
  expect(bin.command.startsWith("curl ")).toBe(true);
  expect(bin.command).not.toMatch(/^#/m);
  expect(bin.command).toContain("-X 'POST'"); // (without data curl would GET)
  const lost = curlOf(req({ method: "POST", requestHeaders: { "content-length": "2048" } }));
  expect(lost.body).toBe("not kept");
  expect(lost.command.startsWith("curl ")).toBe(true);
});

test("a body the server cut at 64 KB is left out of the command and said to be; one exactly that long and whole is sent", () => {
  const cut = curlOf(req({ method: "POST", postData: "x".repeat(65_536), requestHeaders: { "content-length": "100000" } }));
  expect(cut.body).toBe("cut");
  expect(cut.command).not.toContain("--data-raw");
  expect(curlOf(req({ method: "POST", postData: "x".repeat(65_536), requestHeaders: { "content-length": "65536" } })).body).toBe("sent");
});

const evil = "a\u0015; touch /tmp/pwned #";
const esc = "\u001b[201~; touch /tmp/pwned";
const controlled = () => wordsOf(curlOf(req({ url: "https://example.com/a\u0085b", method: "P\u0007UT", postData: "x=1\ty=2\rz=3",
  requestHeaders: { "X-A": evil, "X-B": esc, "X\u0003C": "c", "X-D": "it's \\ here\u009b" } })).command);
test("nothing the page chose reaches the clipboard as a control character: a word holding one is written $'…'", () => {
  const words = controlled();
  for (const w of words) expect(w).not.toMatch(CONTROL);
  // (A body with any other control character is binary, and left out: below.)
  expect(words.find((w) => w.startsWith("--data-raw "))!.startsWith("--data-raw $'")).toBe(true);
  expect(curlOf(req({ method: "POST", postData: "x=1\u001b[201~" })).body).toBe("binary");
  expect(shellQuote("\u0015")).toBe("$'\\x15'");
  expect(shellQuote("\u0085")).toBe("$'\\xc2\\x85'");
  expect(shellQuote("it's\u0015")).toBe("$'it\\x27s\\x15'");
});
inBash("in bash: a word written $'…' reads back as it was", () => {
  const words = controlled();
  expect(shellSays(words[0].slice("curl ".length))).toBe("https://example.com/a\u0085b");
  expect(words.filter((w) => w.startsWith("-H ")).map((w) => shellSays(w.slice(3)))).toEqual([`X-A: ${evil}`, `X-B: ${esc}`, "X\u0003C: c", "X-D: it's \\ here\u009b"]);
  expect(shellSays(words.find((w) => w.startsWith("-X "))!.slice(3))).toBe("P\u0007UT");
  expect(shellSays(words.find((w) => w.startsWith("--data-raw "))!.slice("--data-raw ".length))).toBe("x=1\ty=2\rz=3");
});
test("a tab is written $'…' too (an interactive bash takes it for completion, even inside quotes); only a newline stays raw in plain single quotes", () => {
  const c = curlOf(req({ method: "POST", postData: "a\tb\nc" }));
  expect(c.command).toContain("--data-raw $'a\\x09b\\x0ac'");
  expect(c.bash).toBe(true);
  const lines = curlOf(req({ method: "POST", postData: "a b\nc" }));
  expect(lines.command).toContain("--data-raw 'a b\nc'");
  expect(lines.bash).toBe(false);
  // Two tabs ask bash "Display all … possibilities?", and what's pasted next is taken for the answer.
  const pair = tabbed();
  expect(pair.command).not.toContain("\t");
  expect(pair.bash).toBe(true);
});
const tabbed = () => curlOf(req({ url: "https://example.com/\t", requestHeaders: { "X-A": "a'/usr/bin/s\t\tZ", "X-B": "; touch /tmp/pwned-tab #", "X\tC": "c" } }));
inBash("in bash: a tab written $'…' reads back as a tab", () => {
  expect(shellSays(curlOf(req({ method: "POST", postData: "a\tb\nc" })).command.split("--data-raw ")[1])).toBe("a\tb\nc");
  const pair = tabbed();
  expect(wordsOf(pair.command).filter((w) => w.startsWith("-H ")).map((w) => shellSays(w.slice(3)))).toEqual(["X-A: a'/usr/bin/s\t\tZ", "X-B: ; touch /tmp/pwned-tab #", "X\tC: c"]);
});

// Any request at all, with or without its secrets: nothing in the command below a space but its own
// newlines, and no DEL or C1. (Random, from a fixed seed, so it fails the same way every run.)
test("whatever a request holds, the command holds no control character but a newline", () => {
  let seed = 0x5eed;
  const rand = (n: number) => { seed = (seed * 1103515245 + 12345) >>> 0; return seed % n; };
  const ODD = ["'", "\\", "\"", "$", "`", "!", " ", "#", ";", "&", "=", "{", "[", "é", "🙂", " ", " "];
  const char = () => { const k = rand(4); return k === 0 ? String.fromCharCode(rand(0x20)) : k === 1 ? String.fromCharCode(0x7f + rand(0x21)) : k === 2 ? ODD[rand(ODD.length)] : String.fromCharCode(0x21 + rand(0x5e)); };
  const text = (max: number) => Array.from({ length: rand(max) }, char).join("");
  const BAD = /[\u0000-\u0009\u000B-\u001F\u007F-\u009F]/;
  for (let i = 0; i < 400; i++) {
    const headers: Record<string, string> = {};
    for (let h = rand(4); h > 0; h--) headers[`X-${text(6)}`] = text(20);
    // (Bodies of tabs, newlines, CRs and text, which are sent; one with other control characters is left out as binary.)
    const body = Array.from({ length: rand(30) }, () => (rand(3) ? char().replace(BAD, "\t") : "\r")).join("");
    const d = req({ url: `https://example.com/${text(15)}?q=${text(8)}`, method: rand(2) ? "POST" : text(5) || "GET", postData: body || undefined, requestHeaders: headers });
    for (const secrets of [true, false]) {
      const { command } = curlOf(d, { secrets });
      expect(command.replace(/\n/g, ""), JSON.stringify(d)).not.toMatch(BAD);
    }
  }
});

// The shells there are here: dash where there is one (sh on Debian and Ubuntu, which has no $'…'),
// and sh, and bash.
const SHELLS = ["/bin/dash", "/usr/bin/dash", "/bin/sh", "/bin/bash"].filter((s) => existsSync(s));
const breakout = (marker: string) => curlOf(req({ requestHeaders: { "X-A": `a\u0015'; touch ${marker} #`, "X-B": `b\u0015\\'; touch ${marker} #` } }));
test("a header made to break out of $'…' has no quote escaped inside it at all", () => {
  const c = breakout("/tmp/pwned");
  expect(c.bash).toBe(true);
  expect(c.command).not.toMatch(/\$'[^']*\\'/);
});
test.skipIf(!SHELLS.length)(`a header made to break out of $'…' runs nothing, in ${SHELLS.join(", ") || "a POSIX shell (none here)"}`, () => {
  const dir = mkdtempSync(join(tmpdir(), "curl-quote-"));
  const marker = join(dir, "pwned");
  const c = breakout(marker);
  for (const shell of SHELLS) {
    // (curl itself swapped for printf: the words are what's tried, not the request.)
    execFileSync(shell, ["-c", c.command.replace(/^curl /, "printf '%s\\n' ")], { cwd: dir, encoding: "utf8" });
    expect(existsSync(marker), shell).toBe(false);
  }
  rmSync(dir, { recursive: true, force: true });
});

test("names are judged by their words: passengers, className and footprint aren't secrets; access_token, apiKey, X-Api-Key, sessionId, csrf-token and password are", () => {
  for (const name of ["passengers", "className", "footprint"]) {
    expect(secretName(name), name).toBe(false);
    const d = req({ url: `https://example.com/?${name}=2`, method: "POST", postData: `${name}=3`, requestHeaders: { [`X-${name}`]: "4" } });
    expect(holdsSecrets(d), name).toBe(false);
    expect(curlOf(d, { secrets: false }).command).toBe(curlOf(d).command);
  }
  for (const name of ["access_token", "apiKey", "X-Api-Key", "sessionId", "csrf-token", "password"]) {
    expect(secretName(name), name).toBe(true);
    const without = curlOf(req({ url: `https://example.com/?${name}=Q1&page=2`, method: "POST", postData: `${name}=B1&x=1` }), { secrets: false }).command;
    expect(without, name).toContain(`${name}=[masked]&page=2`);
    expect(without, name).toContain(`'${name}=[masked]&x=1'`);
  }
  expect(secretName("Access-Control-Allow-Credentials")).toBe(false);
});

// What a name may be kept for is decided by its value when only that it reads as a count excuses
// it: a number is a count; a string, an array or an object is a key or token.
test("a name that's a secret's but for reading as a count is kept only with a number in it: max_tokens=1024 is, refresh_tokens=abc isn't", () => {
  const without = (d: BrowserRequestDetails) => ({ curl: curlOf(d, { secrets: false }), har: harOf([d], { secrets: false }).log.entries[0] });
  const COUNTS = ["refresh_tokens", "user_tokens", "api_tokens", "access_token_max", "max_tokens", "total_tokens", "prompt_tokens", "token_count", "token_limit", "tokenLength"];
  const SECRETS = ["access_token", "refresh_token", "id_token", "tokens", "token", "max_access_token", "limit_token"];
  for (const name of [...COUNTS, ...SECRETS]) {
    const byName = SECRETS.includes(name);
    expect(secretField(name, 1024), name).toBe(byName);
    expect(secretField(name, "50"), name).toBe(byName);
    for (const value of ["abc", "sk-live-1", ["sk-1"], { v: "x" }, "12345678901234567890"]) expect(secretField(name, value), `${name}=${JSON.stringify(value)}`).toBe(true);
    // As a query, a form, a header and JSON, with a number and without.
    const n = without(req({ url: `https://example.com/?${name}=50&page=2`, method: "POST", postData: `${name}=7&x=1`, requestHeaders: { [`X-${name}`]: "9" } }));
    const s = without(req({ url: `https://example.com/?${name}=abc&page=2`, method: "POST", postData: `${name}=abc&x=1`, requestHeaders: { [`X-${name}`]: "abc" } }));
    expect(n.curl.command, name).toContain(byName ? `${name}=[masked]&page=2` : `${name}=50&page=2`);
    expect(n.curl.command, name).toContain(byName ? `'${name}=[masked]&x=1'` : `'${name}=7&x=1'`);
    // ("tokens" alone is a secret's name; X-Tokens is one only with something but a number in it.)
    expect(n.curl.command, name).toContain(byName && name !== "tokens" ? `'X-${name}: [masked]'` : `'X-${name}: 9'`);
    expect(s.curl.command, name).toContain(`${name}=[masked]&page=2`);
    expect(s.curl.command, name).toContain(`'${name}=[masked]&x=1'`);
    expect(s.curl.command, name).toContain(`'X-${name}: [masked]'`);
    expect(s.har.request.queryString.find((p) => p.name === name)?.value, name).toBe("[masked]");
    expect(holdsSecrets(req({ url: `https://example.com/?${name}=50` })), name).toBe(byName);
    expect(holdsSecrets(req({ url: `https://example.com/?${name}=abc` })), name).toBe(true);
    for (const [value, secret] of [[1024, byName], ["sk-1", true], [["sk-1"], true], [{ value: "sk-1" }, true]] as const) {
      const body = JSON.stringify({ model: "m", usage: { [name]: value } });
      const c = curlOf(req({ method: "POST", postData: body }), { secrets: false });
      expect(c.body, body).toBe(secret ? "secret" : "sent");
      if (!secret) expect(c.command, body).toContain(`--data-raw '${body}'`);
    }
  }
  // And names that aren't about a key or token at all are kept, whatever they hold.
  for (const name of ["passengers", "className", "footprint", "status", "page_count"]) expect(secretField(name, "abc"), name).toBe(false);
});

test("without secrets a JSON body is never written out again: kept byte for byte with nothing in it, left out with a key or token anywhere in it", () => {
  const plain = '{"id": 12345678901234567890, "price": 1.0}';
  const kept = curlOf(req({ method: "POST", postData: plain }), { secrets: false });
  expect(kept.command).toContain(`--data-raw '${plain}'`);
  for (const body of ['{"tokens":["t1"],"x":1}', '{"auth":{"value":"v1"}}', '[{"a":{"b":{"password":"p"}}}]']) {
    const c = curlOf(req({ method: "POST", postData: body }), { secrets: false });
    expect(c.body, body).toBe("secret");
    expect(c.command, body).not.toContain("--data-raw");
    expect(curlOf(req({ method: "POST", postData: body })).secrets, body).toBe(true);
  }
  const [e] = harOf([req({ method: "POST", postData: '{"auth":{"value":"v1"}}' })], { secrets: false }).log.entries;
  expect(e.request.postData).toEqual({ mimeType: "", text: "", comment: "The body has a key or token in it, so it's left out." });
  // A body that starts as JSON does and doesn't parse is left out, not masked as if it were a form.
  const broken = curlOf(req({ method: "POST", postData: '{"password":"x",a=b' }), { secrets: false });
  expect(broken.body).toBe("unchecked");
  expect(broken.command).not.toContain("--data-raw");
  // How many tokens an API may use is a count, not a token.
  const api = '{"model":"m","max_tokens":1024,"usage":{"total_tokens":9,"prompt_tokens":3,"token_limit":1}}';
  expect(curlOf(req({ method: "POST", postData: api }), { secrets: false }).command).toContain(`--data-raw '${api}'`);
  // A form keeps its other pairs as they were written.
  expect(curlOf(req({ method: "POST", postData: "q=a%20b+c&password=x&n=%E2%9C%93" }), { secrets: false }).command).toContain("'q=a%20b+c&password=[masked]&n=%E2%9C%93'");
});

test("an address with [] or {} gets --globoff, which curl would otherwise read as a range or a set", () => {
  expect(curlOf(req({ url: "https://example.com/a?ids[0]=1" })).command).toContain("--globoff");
  expect(curlOf(req({ url: "https://example.com/a?f={x,y}" })).command).toContain("--globoff");
  expect(curlOf(req()).command).not.toContain("--globoff");
});

test("an empty header is written Name; (curl drops one written Name: with nothing after it)", () => {
  expect(curlOf(req({ requestHeaders: { "X-E": "" } })).command).toContain("-H 'X-E;'");
});
test("HEAD is --head", () => {
  expect(curlOf(req({ method: "HEAD" })).command).toContain("--head");
});

test("cookies and sign-in headers are in, and said to be; without them they're out", () => {
  const d = req({ requestHeaders: { accept: "*/*", Cookie: "sid=abc", authorization: "Bearer t", "Proxy-Authorization": "Basic x" } });
  const withThem = curlOf(d);
  expect(withThem.secrets).toBe(true);
  expect(withThem.command).toContain("-H 'Cookie: sid=abc'");
  expect(withThem.command).toContain("-H 'authorization: Bearer t'");
  const without = curlOf(d, { secrets: false });
  expect(without.command).not.toMatch(/cookie|authorization/i);
  expect(without.command).toContain("-H 'accept: */*'");
});

test("keys and tokens anywhere in a request count as secrets: with them it says so, without them they're masked", () => {
  expect(curlOf(req({ requestHeaders: { "X-Api-Key": "K1" } })).secrets).toBe(true);
  expect(curlOf(req({ url: "https://example.com/?token=Q" })).secrets).toBe(true);
  expect(curlOf(req({ method: "POST", postData: '{"password":"p"}' })).secrets).toBe(true);
  expect(curlOf(req()).secrets).toBe(false);
  const without = curlOf(req({ url: "https://example.com/cb?access_token=Q&page=2", method: "POST", postData: "user=me&password=hunter2",
    requestHeaders: { "X-Api-Key": "K1", "X-CSRF-Token": "C1", "X-Auth-Token": "A1", accept: "*/*" } }), { secrets: false });
  for (const secret of ["K1", "C1", "A1", "=Q", "hunter2"]) expect(without.command).not.toContain(secret);
  expect(without.command).toContain("-H 'X-Api-Key: [masked]'");
  expect(without.command).toContain("access_token=[masked]&page=2");
  expect(without.command).toContain("--data-raw 'user=me&password=[masked]'");
  // A body that's neither JSON nor a form can't be looked through, so without secrets it's left out.
  const odd = curlOf(req({ method: "POST", postData: "secret: hunter2" }), { secrets: false });
  expect(odd.body).toBe("unchecked");
  expect(odd.command).not.toContain("hunter2");
  expect(curlOf(req({ method: "POST", postData: "secret: hunter2" })).body).toBe("sent");
});
test("a HAR 1.2 log: version, creator, and an entry with request, response and timings", () => {
  const har = harOf([req({
    protocol: "h2", remote: "93.184.216.34:443", postData: undefined,
    requestHeaders: { accept: "*/*", cookie: "a=1; b=2" }, responseHeaders: { "content-type": "application/json", "set-cookie": "s=9; Path=/\nt=8; HttpOnly" },
    timing: { blocked: 1, dns: 2, connect: 3, ssl: 4, send: 0.5, wait: 20, download: 5 },
  })], { version: "2.0" });
  expect(har.log.version).toBe("1.2");
  expect(har.log.creator).toEqual({ name: "Outpost", version: "2.0" });
  const [e] = har.log.entries;
  expect(e.startedDateTime).toBe("2026-12-03T09:30:00.000Z");
  expect(e.time).toBe(42);
  expect(e.request.httpVersion).toBe("HTTP/2.0");
  expect(e.request.queryString).toEqual([{ name: "q", value: "1" }, { name: "r", value: "two" }]);
  expect(e.request.cookies).toEqual([{ name: "a", value: "1" }, { name: "b", value: "2" }]);
  expect(e.response.cookies).toEqual([{ name: "s", value: "9" }, { name: "t", value: "8" }]);
  expect(e.response.status).toBe(200);
  expect(e.response.content.comment).toMatch(/doesn't keep answers' bodies/);
  expect(e.timings).toEqual({ blocked: 1, dns: 2, connect: 7, ssl: 4, send: 0.5, wait: 20, receive: 5 });
  expect(e.serverIPAddress).toBe("93.184.216.34");
});

test("a request with no answer yet: status 0, no response headers, and a note", () => {
  const [e] = harOf([req({ done: false, status: undefined, statusText: undefined, ms: undefined, size: undefined, responseHeaders: undefined, timing: undefined })]).log.entries;
  expect(e.response.status).toBe(0);
  expect(e.response.headers).toEqual([]);
  expect(e.response.content.comment).toBeUndefined();
  expect(e.comment).toBe("Not finished when this was saved.");
  expect(e.time).toBe(0);
  expect(e.timings).toEqual({ blocked: -1, dns: -1, connect: -1, ssl: -1, send: 0, wait: 0, receive: 0 });
});

test("a redirected request: the redirect's own entry carries its Location as redirectURL", () => {
  const har = harOf([
    req({ id: "7", url: "https://example.com/new", at: 2000 }),
    req({ id: "7:1", url: "https://example.com/old", at: 1000, status: 302, statusText: "Found", responseHeaders: { location: "/new" } }),
  ]);
  const [first, second] = har.log.entries;
  expect(first.request.url).toBe("https://example.com/old"); // oldest first
  expect(first.response.redirectURL).toBe("https://example.com/new");
  expect(second.response.redirectURL).toBe("");
});

test("a failed request: status 0, its error, and a note", () => {
  const [e] = harOf([req({ status: undefined, error: "net::ERR_CONNECTION_REFUSED", responseHeaders: undefined })]).log.entries;
  expect(e.response.status).toBe(0);
  expect(e.response._error).toBe("net::ERR_CONNECTION_REFUSED");
  expect(e.comment).toBe("No answer: net::ERR_CONNECTION_REFUSED.");
});

test("bodies the server kept are in; binary, missing and cut ones are flagged", () => {
  const [sent, bin, lost, cut] = harOf([
    req({ at: 1, method: "POST", postData: "a=1", requestHeaders: { "content-type": "application/x-www-form-urlencoded" } }),
    req({ at: 2, method: "POST", postData: "\u0000\u0001" }),
    req({ at: 3, method: "POST", requestHeaders: { "content-length": "10" } }),
    req({ at: 4, method: "POST", postData: "x".repeat(64 * 1024) }),
  ]).log.entries;
  expect(sent.request.postData).toEqual({ mimeType: "application/x-www-form-urlencoded", text: "a=1" });
  expect(sent.request.bodySize).toBe(3);
  expect(bin.request.postData?.text).toBe("");
  expect(bin.request.postData?.comment).toMatch(/binary/);
  expect(lost.request.postData?.comment).toMatch(/wasn't kept/);
  expect(lost.request.bodySize).toBe(10);
  expect(cut.request.postData?.comment).toMatch(/Cut at 64 KB/);
});

test("a HAR without secrets: keys and tokens in headers, the address, its query, Location, Referer and the body are masked; a body that can't be read is left out", () => {
  const [e, odd] = harOf([
    req({ url: "https://example.com/login?token=Q", method: "POST", postData: "user=me&password=hunter2", status: 302,
      requestHeaders: { "X-Api-Key": "K1", referer: "https://example.com/start?session_id=S1" },
      responseHeaders: { "x-auth-token": "A1", location: "/next?session=ZZ" } }),
    req({ at: Date.UTC(2026, 11, 3, 10), method: "POST", postData: "secret: hunter2" }),
  ], { secrets: false }).log.entries;
  const all = JSON.stringify(e);
  for (const secret of ["K1", "A1", "=Q", "S1", "ZZ", "hunter2"]) expect(all).not.toContain(secret);
  expect(e.request.url).toBe("https://example.com/login?token=[masked]");
  expect(e.request.queryString).toEqual([{ name: "token", value: "[masked]" }]);
  expect(e.request.postData?.text).toBe("user=me&password=[masked]");
  expect(e.response.redirectURL).toBe("https://example.com/next?session=[masked]");
  expect(odd.request.postData).toEqual({ mimeType: "", text: "", comment: "The body couldn't be checked for keys and tokens, so it's left out." });
  expect(holdsSecrets(req({ responseHeaders: { "x-auth-token": "A1" } }))).toBe(true);
});
test("without cookies and sign-in headers: Cookie, Set-Cookie, Authorization and Proxy-Authorization are gone", () => {
  const [e] = harOf([req({
    requestHeaders: { accept: "*/*", Cookie: "a=1", Authorization: "Bearer t", "proxy-authorization": "Basic x" },
    responseHeaders: { "Set-Cookie": "s=1", "content-type": "text/plain" },
  })], { secrets: false }).log.entries;
  expect(e.request.headers).toEqual([{ name: "accept", value: "*/*" }]);
  expect(e.response.headers).toEqual([{ name: "content-type", value: "text/plain" }]);
  expect(e.request.cookies).toEqual([]);
  expect(e.response.cookies).toEqual([]);
  expect(JSON.stringify(e)).not.toMatch(/Bearer|Basic x|a=1|s=1/);
});

test("the file's name: host, then month, day and year", () => {
  expect(harName("http://localhost:5173/app", new Date(2026, 11, 3))).toBe("localhost-5173-12-03-2026.har");
  expect(harName("https://example.com/", new Date(2027, 0, 9))).toBe("example.com-01-09-2027.har");
  expect(harName("about:blank", new Date(2026, 4, 1))).toBe("requests-05-01-2026.har");
  // A long host is cut short, and a name never starts with a dot (a hidden file).
  expect(harName(`http://${"a".repeat(60)}.${"b".repeat(60)}.test/`, new Date(2026, 4, 1))).toBe(`${"a".repeat(60)}.${"b".repeat(19)}-05-01-2026.har`);
  expect(harName("http://.hidden/", new Date(2026, 4, 1))).not.toMatch(/^\./);
});
