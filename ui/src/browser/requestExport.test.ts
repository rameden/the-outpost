import { execFileSync } from "node:child_process";
import { expect, test } from "vitest";
import type { BrowserRequestDetails } from "../../../src/shared/browser.ts";
import { curlOf, harName, harOf, shellQuote } from "./requestExport.ts";

const req = (o: Partial<BrowserRequestDetails> = {}): BrowserRequestDetails => ({
  tab: "T1", id: "1", url: "https://example.com/api?q=1&r=two", method: "GET", type: "Fetch", at: Date.UTC(2026, 11, 3, 9, 30), done: true,
  status: 200, statusText: "OK", mimeType: "application/json", size: 120, ms: 42,
  requestHeaders: { accept: "*/*" }, responseHeaders: { "content-type": "application/json" }, ...o,
});

// What a POSIX shell makes of a word: the word given back, unchanged.
const shellSays = (word: string) => execFileSync("/bin/sh", ["-c", `printf %s ${word}`], { encoding: "utf8" });

test("a word is single-quoted, and quotes, newlines and non-ASCII come through a shell unchanged", () => {
  expect(shellQuote("plain")).toBe("'plain'");
  expect(shellQuote("it's")).toBe("'it'\\''s'");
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
  const data = command.split("--data-raw ")[1];
  expect(shellSays(data)).toBe(text);
});

test("a binary body is left out, and the command says so; so is one the server didn't keep", () => {
  const bin = curlOf(req({ method: "POST", postData: "PNG\u0000\u0001�", requestHeaders: { "content-type": "image/png" } }));
  expect(bin.body).toBe("binary");
  expect(bin.command).not.toContain("--data-raw");
  expect(bin.command.split("\n")[0]).toBe("# The request's body is binary, so it's left out.");
  expect(bin.command).toContain("-X 'POST'"); // (without data curl would GET)
  const lost = curlOf(req({ method: "POST", requestHeaders: { "content-length": "2048" } }));
  expect(lost.body).toBe("not kept");
  expect(lost.command.split("\n")[0]).toMatch(/^# .*didn't keep/);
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
  expect(without.secrets).toBe(false);
  expect(without.command).not.toMatch(/cookie|authorization/i);
  expect(without.command).toContain("-H 'accept: */*'");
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
  expect(lost.request.postData?.comment).toMatch(/didn't keep/);
  expect(lost.request.bodySize).toBe(10);
  expect(cut.request.postData?.comment).toMatch(/Cut at 64 KB/);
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
});
