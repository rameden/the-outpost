import { test } from "node:test";
import assert from "node:assert/strict";
import { blankWent, chartAddressIn, localPort, navigate, permitted, popup, signInHash } from "./windows.ts";

const CHART = 4700, MAE = 4747;

test("localPort: this machine over http, by either name, and nothing that only looks like it", () => {
  const cases: [string, number | null][] = [
    ["http://localhost:4747/", 4747],
    ["http://127.0.0.1:4747/x?y#k=ab", 4747],
    ["http://LOCALHOST:4700", 4700],
    ["http://localhost/", 80],
    ["https://localhost:4747/", null],          // only plain http is local
    ["ws://localhost:4747/", null],
    ["http://localhost.evil.com:4747/", null],
    ["http://127.0.0.1.nip.io:4747/", null],
    ["http://localhost:4747@evil.com/", null],  // the host is evil.com
    ["http://evil.com/?http://localhost:4747/", null],
    ["http://[::1]:4747/", null],
    ["http://0.0.0.0:4747/", null],
    ["not a url", null],
    ["", null],
  ];
  for (const [url, want] of cases) assert.equal(localPort(url), want, url);
});

test("navigate: where a window may go, and what happens instead", () => {
  const cases: [string, number, string, ReturnType<typeof navigate>][] = [
    // within a window's own origin
    ["chart, its own page", CHART, "http://localhost:4700/?x", { act: "allow" }],
    ["chart, by the other name", CHART, "http://127.0.0.1:4700/", { act: "allow" }],
    ["outpost, its own page", MAE, "http://localhost:4747/#k=ab", { act: "allow" }],
    ["outpost, by the other name", MAE, "http://127.0.0.1:4747/splash", { act: "allow" }],
    // from the chart to an outpost
    ["chart launches an outpost", CHART, "http://localhost:4748/#k=01ff", { act: "outpost", port: 4748, url: "http://localhost:4748/#k=01ff" }],
    ["chart launches one by 127.0.0.1", CHART, "http://127.0.0.1:5173/#k=01", { act: "outpost", port: 5173, url: "http://127.0.0.1:5173/#k=01" }],
    // from an outpost back to the chart
    ["outpost to the chart", MAE, "http://localhost:4700/", { act: "chart" }],
    ["outpost to the chart by 127.0.0.1", MAE, "http://127.0.0.1:4700/", { act: "chart" }],
    // from an outpost to some other local server
    ["outpost to a dev server", MAE, "http://localhost:3000/", { act: "browser", url: "http://localhost:3000/" }],
    ["outpost to port 80", MAE, "http://localhost/", { act: "browser", url: "http://localhost/" }],
    // the rest of the world
    ["https", MAE, "https://github.com/a/b/pull/1", { act: "browser", url: "https://github.com/a/b/pull/1" }],
    ["http", CHART, "http://example.com/", { act: "browser", url: "http://example.com/" }],
    ["mailto", MAE, "mailto:a@example.com", { act: "browser", url: "mailto:a@example.com" }],
    ["https to this machine isn't local", MAE, "https://localhost:4747/", { act: "browser", url: "https://localhost:4747/" }],
    ["look-alike host", CHART, "http://localhost.evil.com:4748/", { act: "browser", url: "http://localhost.evil.com:4748/" }],
    ["look-alike ip", CHART, "http://127.0.0.1.nip.io:4748/", { act: "browser", url: "http://127.0.0.1.nip.io:4748/" }],
    ["user info hiding the host", CHART, "http://localhost:4747@evil.com/", { act: "browser", url: "http://localhost:4747@evil.com/" }],
    // schemes that are never followed
    ["file", MAE, "file:///etc/passwd", { act: "block" }],
    ["javascript", MAE, "javascript:alert(1)", { act: "block" }],
    ["custom", MAE, "vscode://file/x", { act: "block" }],
    ["data", MAE, "data:text/html,hi", { act: "block" }],
    ["about", MAE, "about:blank", { act: "block" }],
    ["malformed", MAE, "http://", { act: "block" }],
    ["not a url", MAE, "nonsense", { act: "block" }],
  ];
  for (const [name, from, to, want] of cases) assert.deepEqual(navigate(from, to, CHART), want, name);
});

test("popup: what a page's new windows become", () => {
  const cases: [string, number, string, ReturnType<typeof popup>][] = [
    ["empty, from window.open('')", MAE, "", { act: "hidden" }],
    ["about:blank", MAE, "about:blank", { act: "hidden" }],
    ["its own page, with the page's key", MAE, "http://localhost:4747/api/files/raw?t=secret", { act: "child" }],
    ["the browser in a window of its own", MAE, "http://localhost:4747/browser", { act: "child" }],
    ["another outpost's browser", MAE, "http://localhost:4748/browser", { act: "browser", url: "http://localhost:4748/browser" }],
    ["its own page, by the other name", MAE, "http://127.0.0.1:4747/splash", { act: "child" }],
    ["chart's own page", CHART, "http://localhost:4700/", { act: "child" }],
    ["chart's Take the Tour (an outpost's /splash)", CHART, "http://localhost:4747/splash", { act: "browser", url: "http://localhost:4747/splash" }],
    ["outpost to another local server", MAE, "http://localhost:3000/", { act: "browser", url: "http://localhost:3000/" }],
    ["outpost to the chart", MAE, "http://localhost:4700/", { act: "browser", url: "http://localhost:4700/" }],
    ["https", MAE, "https://github.com/", { act: "browser", url: "https://github.com/" }],
    ["mailto", MAE, "mailto:a@example.com", { act: "browser", url: "mailto:a@example.com" }],
    ["look-alike", MAE, "http://localhost:4747@evil.com/", { act: "browser", url: "http://localhost:4747@evil.com/" }],
    ["file", MAE, "file:///etc/passwd", { act: "block" }],
    ["javascript", MAE, "javascript:alert(1)", { act: "block" }],
    ["custom", MAE, "slack://open", { act: "block" }],
    ["malformed", MAE, "http://", { act: "block" }],
  ];
  for (const [name, from, to, want] of cases) assert.deepEqual(popup(from, to), want, name);
});

test("blankWent: a hidden empty window waits on the empty page, then goes by the popup rules", () => {
  assert.equal(blankWent(MAE, "about:blank"), null);
  assert.equal(blankWent(MAE, ""), null);
  assert.deepEqual(blankWent(MAE, "https://accounts.google.com/o/oauth2/v2/auth?x=1"), { act: "browser", url: "https://accounts.google.com/o/oauth2/v2/auth?x=1" });
  assert.deepEqual(blankWent(MAE, "http://localhost:4747/x"), { act: "child" });
  assert.deepEqual(blankWent(MAE, "http://localhost:9999/"), { act: "browser", url: "http://localhost:9999/" });
  assert.deepEqual(blankWent(MAE, "javascript:alert(1)"), { act: "block" });
  assert.deepEqual(blankWent(MAE, "file:///etc/passwd"), { act: "block" });
});

test("permitted: notifications, the clipboard and full screen, for local pages only", () => {
  assert.equal(permitted("notifications", "http://localhost:4747/"), true);
  assert.equal(permitted("notifications", "http://127.0.0.1:4700/"), true);
  assert.equal(permitted("clipboard-sanitized-write", "http://localhost:4747/"), true);
  assert.equal(permitted("clipboard-read", "http://localhost:4747/"), true);
  assert.equal(permitted("fullscreen", "http://localhost:4747/"), true);
  assert.equal(permitted("clipboard-read", "https://example.com/"), false);
  assert.equal(permitted("notifications", "https://example.com/"), false);
  assert.equal(permitted("notifications", "http://localhost.evil.com/"), false);
  assert.equal(permitted("notifications", ""), false);
  for (const p of ["geolocation", "background-sync", "openExternal", "pointerLock", "unknown"]) assert.equal(permitted(p, "http://localhost:4747/"), false, p);
});

test("permitted: the microphone, sound only, for local pages only", () => {
  assert.equal(permitted("media", "http://localhost:4747/", ["audio"]), true);
  assert.equal(permitted("media", "http://127.0.0.1:4700/", ["audio"]), true);
  assert.equal(permitted("media", "http://localhost:4747/", ["video"]), false);
  assert.equal(permitted("media", "http://localhost:4747/", ["audio", "video"]), false);
  assert.equal(permitted("media", "http://localhost:4747/", ["unknown"]), false); // a check that names no kind
  assert.equal(permitted("media", "http://localhost:4747/", []), false);
  assert.equal(permitted("media", "http://localhost:4747/"), false);
  assert.equal(permitted("media", "https://example.com/", ["audio"]), false);
  assert.equal(permitted("media", "http://localhost.evil.com:4747/", ["audio"]), false);
  assert.equal(permitted("media", "", ["audio"]), false);
  // Kinds only ever go with "media": they don't open up any other permission.
  for (const p of ["display-capture", "geolocation", "unknown"]) assert.equal(permitted(p, "http://localhost:4747/", ["audio"]), false, p);
});

test("chartAddressIn: the address in the line the chart prints when it's up", () => {
  assert.equal(chartAddressIn("🔭 The star chart is up: http://localhost:4700/"), "http://localhost:4700/");
  assert.equal(chartAddressIn("🔭 The star chart is up: http://localhost:4790/ (outposts run the production build)"), "http://localhost:4790/");
  assert.equal(chartAddressIn("\x1b[1m🔭 The star chart is up: http://localhost:4700/\x1b[0m"), "http://localhost:4700/");
  assert.equal(chartAddressIn("[Mae] 🔭 The star chart is up: https://evil.com/"), null);
  assert.equal(chartAddressIn("   Pick an outpost there to launch it."), null);
});

test("signInHash: the sign-in code in a link, for a window that's already open", () => {
  assert.equal(signInHash("http://localhost:4748/#k=0a1b2c"), "k=0a1b2c");
  assert.equal(signInHash("http://127.0.0.1:5174/some/place?x=1#k=ff"), "k=ff");
  for (const none of ["http://localhost:4748/", "http://localhost:4748/#", "http://localhost:4748/#k=", "http://localhost:4748/#k=xyz", "http://localhost:4748/#k=ab&x=1", "http://localhost:4748/#x=1&k=ab", "http://localhost:4748/#k=ab\";alert(1)//", "not a url", ""]) assert.equal(signInHash(none), null, none);
});
