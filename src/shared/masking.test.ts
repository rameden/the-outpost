// What's masked in an address, a line of text and a body before it leaves the page it was on (masking.ts).
import { test } from "node:test";
import assert from "node:assert/strict";
import { maskBody, maskCards, maskText, maskUrl, siteOf, trimAddress, trimTitle } from "./masking.js";

test("an address by itself is its origin and its path, and nothing that was asked of it", () => {
  for (const [url, is] of [
    ["https://app.example.com/orders/12?tab=2&token=abc#access_token=x", "https://app.example.com/orders/12"],
    ["https://app.example.com/orders#/callback?code=1", "https://app.example.com/orders"],
    ["https://ada:hunter2@app.example.com/a", "https://app.example.com/a"],
    ["https://sk-live-1@app.example.com", "https://app.example.com"],
    ["https://app.example.com/a;jsessionid=9F2C;v=1/b?x", "https://app.example.com/a/b"],
    ["http://localhost:5173/?pin=1234", "http://localhost:5173/"],
    ["https://bucket.s3.amazonaws.com/f.pdf?X-Amz-Signature=dead&X-Amz-Expires=60", "https://bucket.s3.amazonaws.com/f.pdf"],
    ["about:blank", "about:blank"], ["", ""],
    ["file:///Users/ada/notes.html?x=1", "file:///Users/ada/notes.html"],
    ["data:text/html,<p>my secret", "data:text/html…"], ["javascript:alert('x')", "javascript:…"],
    ["blob:https://ada:pw@app.example.com/9f?x", "blob:https://app.example.com/9f"],
    ["view-source:https://app.example.com/a?token=1", "view-source:https://app.example.com/a"],
    ["not an address?token=1", "not an address"],
  ]) assert.equal(trimAddress(url), is, url);
});

test("with its names kept, the values of what's named like a credential are masked, wherever in it they are", () => {
  for (const name of ["code", "token", "pin", "auth", "session", "sid", "csrf", "_csrf", "xsrf", "access_token", "id_token", "refreshToken", "apikey", "api_key", "key", "sig", "Signature", "X-Amz-Signature",
    "X-Amz-Credential", "X-Amz-Security-Token", "X-Goog-Signature", "Policy", "Key-Pair-Id", "PHPSESSID", "JSESSIONID", "otp", "password", "user%5Bpassword%5D", "SAMLResponse", "oobCode", "code_verifier", "_wpnonce", "cvv", "jwt", "client_secret"]) {
    assert.equal(maskUrl(`https://x.test/a?tab=2&${name}=v4lue#top`), `https://x.test/a?tab=2&${name}=[masked]#top`, name);
    assert.equal(maskUrl(`https://x.test/a#${name}=v4lue&tab=2`), `https://x.test/a#${name}=[masked]&tab=2`, name);
    assert.equal(maskUrl(`https://x.test/a#/cb?${name}=v4lue`), `https://x.test/a#/cb?${name}=[masked]`, name);
    assert.equal(maskUrl(`https://x.test/a;${name}=v4lue/b`), `https://x.test/a;${name}=[masked]/b`, name);
    assert.equal(trimAddress(`https://x.test/a?${name}=v4lue#${name}=v4lue`), "https://x.test/a", name);
  }
  for (const url of ["https://x.test/find?postcode=90210&keyword=shoes&design=2&codes=a&author=ada&page=2", "https://x.test/docs#installing", "https://x.test/a?next=/orders", "https://x.test/a?flag", "https://x.test/a?ticket=OUT-12",
    "http://localhost:4747/?view=board&q=a%20b"]) assert.equal(maskUrl(url), url);
  // An address inside an address, encoded once, twice, and in JSON.
  const inner = "https://app.test/cb?token=abc";
  for (const next of [encodeURIComponent(inner), encodeURIComponent(encodeURIComponent(inner)), encodeURIComponent('{"password":"x1"}')]) assert.equal(maskUrl(`https://x.test/in?next=${next}&page=2`), "https://x.test/in?next=[masked]&page=2");
  assert.equal(maskUrl("https://x.test/f?3f9a8b7c6d5e4f3a2b1c0d9e8f7a"), "https://x.test/f?[masked]", "a key with no name to it");
  assert.equal(maskUrl(maskUrl(`https://x.test/in?next=${encodeURIComponent(inner)}&code=1`)), "https://x.test/in?next=[masked]&code=[masked]", "and doing it twice changes nothing");
});

// What can't be known: kept here so that nobody takes the function for more than it is.
test("a secret that's part of the path, or under a name nobody would call one, isn't known for one", () => {
  for (const url of ["https://x.test/reset/3f9a8b7c6d5e4f3a", "https://hooks.example.com/services/T0/B0/abcdef"]) { assert.equal(trimAddress(url), url); assert.equal(maskUrl(url), url); }
  assert.equal(maskUrl("https://x.test/a?x=3f9a8b7c"), "https://x.test/a?x=3f9a8b7c");
  assert.equal(trimAddress("https://x.test/a?x=3f9a8b7c"), "https://x.test/a", "though an address by itself never has it");
});

test("addresses in a line of text, and a title that's only an address, are masked as one is", () => {
  assert.equal(maskText("GET https://ada:pw@x.test/cb?token=abc&page=2 failed (see https://x.test/a?sid=9)."), "GET https://x.test/cb?token=[masked]&page=2 failed (see https://x.test/a?sid=[masked]).");
  assert.equal(maskText("GET /cb?token=abc 401"), "GET /cb?token=[masked] 401");
  assert.equal(maskText("at run (https://x.test/app.js?v=3:10:4)"), "at run (https://x.test/app.js?v=3:10:4)");
  assert.equal(maskText('{\\"to\\":\\"https:\\/\\/x.test\\/cb?a=1\\u0026token=abc\\"}'), '{\\"to\\":\\"https:\\/\\/x.test\\/cb?a=1\\u0026token=[masked]\\"}');
  assert.equal(maskText("a plain line, x = 1"), "a plain line, x = 1");
  assert.equal(trimTitle("x.test/cb?token=abc"), "x.test/cb");
  assert.equal(trimTitle("localhost:3000/cb?token=abc"), "localhost:3000/cb");
  assert.equal(trimTitle("Orders: page 2?"), "Orders: page 2?");
});

const KEY = "SEKRET9x8y7z6w5v4u3t2s1r0qponm";
test("a key with no name to it is masked after the # as it is after the ?, by itself, in a hash router's path or beside named ones", () => {
  for (const [url, left] of [
    [`https://a.example/#${KEY}`, "https://a.example/#[masked]"],
    [`https://a.example/#/token/${KEY}`, "https://a.example/#/token/[masked]"],
    [`https://a.example/#/token/${KEY}/next?page=2`, "https://a.example/#/token/[masked]/next?page=2"],
    [`https://a.example/#/reset?${KEY}`, "https://a.example/#/reset?[masked]"],
    [`https://a.example/?page=2&${KEY}`, "https://a.example/?page=2&[masked]"],
    [`https://a.example/#page=2&${KEY}==`, "https://a.example/#page=2&[masked]"],
    ["https://a.example/#c2VjcmV0%2Bc2Vj9cmV0%3D%3D", "https://a.example/#[masked]"],
    ["https://a.example/#3f9a8b7c-6d5e-4f3a-2b1c-0d9e8f7a6b5c", "https://a.example/#[masked]"],
  ]) {
    assert.equal(maskUrl(url), left);
    assert.equal(maskUrl(left), left, "and doing it twice changes nothing");
    assert.equal(maskText(`GET ${url} failed`), `GET ${left} failed`);
    assert.equal(maskText(`GET ${url.slice("https://a.example".length)} failed`), `GET ${left.slice("https://a.example".length)} failed`, "nor when it isn't written whole");
  }
  for (const url of ["https://a.example/docs#step-2-install-the-dependencies", "https://a.example/o/r/pull/7#issuecomment-2345678901", "https://a.example/o/r/pull/7#discussion_r1234567890",
    "https://a.example/o/r/blob/main/a.ts#L1204-L1310", "https://a.example/#/projects/2026/quarterly-report-12", "https://a.example/#InstallingTheDependencies2"]) assert.equal(maskUrl(url), url, "a heading's name, a comment's, a page's");
});

test("a sign-in's one-off value is masked under its own names, and under a word's where it doesn't read as one", () => {
  for (const name of ["state", "RelayState", "relaystate", "oauth_state", "SAMLResponse", "SAMLRequest", "id_token", "access_token", "refresh_token", "assertion", "ticket", "nonce"]) {
    assert.equal(maskUrl(`https://a.example/cb?${name}=${KEY}&page=2`), `https://a.example/cb?${name}=[masked]&page=2`, name);
    assert.equal(maskUrl(`https://a.example/cb#${name}=${KEY}`), `https://a.example/cb#${name}=[masked]`, name);
    assert.equal(maskText(`GET /cb?${name}=${KEY} 401`), `GET /cb?${name}=[masked] 401`, name);
    assert.equal(maskBody(`{"${name}":"${KEY}"}`), `{"${name}":"[masked]"}`, name);
    assert.equal(maskBody(`a=1&${name}=${KEY}`), `a=1&${name}=[masked]`, name);
    assert.equal(maskBody(`{"name":"${name}","value":"${KEY}"}`), `{"name":"${name}","value":"[masked]"}`, name);
    assert.doesNotMatch(maskBody(`<input type="hidden" name="${name}" value="${KEY}">`), /SEKRET/, name);
  }
  assert.equal(maskUrl("https://a.example/cb?ticket=ST-1856339-aA5Yuvrxzpv8Tau1cYQ7&state=%2Fhome%3Fa"), "https://a.example/cb?ticket=[masked]&state=[masked]");
  for (const url of ["https://a.example/issues?state=open", "https://a.example/issues?state=in_progress&ticket=OUT-12", "https://a.example/map?state=New%20York", "https://a.example/map?state=CA&estate=house"]) assert.equal(maskUrl(url), url);
  for (const body of ['{"state":"Ready for review (2 left)"}', '{"state":"running","ticket":"OUT-12"}', '{"state":3}', '{"statement":"3f9a8b7c6d5e4f3a"}']) assert.equal(maskBody(body), body);
});

test("in a line of text, a page in its own address goes, and a sign-in in front of a host, with a scheme or without", () => {
  assert.equal(maskText(`load data:text/html;base64,${KEY.repeat(20)} failed`), "load data:text/html… failed");
  assert.equal(maskText(`load DATA:text/html,<script>go("${KEY}")</script> now\nnext`), "load data:text/html…\nnext", "with its tags as they are there's no telling where it ends");
  assert.equal(maskText(`load data:,${KEY}`), "load data:…");
  assert.equal(maskText("img-src 'self' data: blob:"), "img-src 'self' data: blob:");
  assert.equal(maskText(`GET //ada:${KEY}@app.example.com/a`), "GET //app.example.com/a");
  assert.equal(maskText(`at postgres://ada:${KEY}@db.example/x, redis://:${KEY}@cache:6379`), "at postgres://db.example/x, redis://cache:6379");
  for (const host of ["app.example.com/a", "localhost:3000", "10.0.0.7", "db:5432"]) assert.equal(maskText(`to ada:${KEY}@${host} now`), `to [masked]@${host} now`);
  for (const line of ["mail ada@x.test", "mailto:ada@x.test", "to:ada@x.test", "git@github.com:o/r.git", "npm:react@18.2.0", "image nginx:1.27@sha256:9f86d081", "at 12:30 @ the office"]) assert.equal(maskText(line), line);
  assert.equal(trimAddress(`ada:${KEY}@app.example.com/a?b=1`), "app.example.com/a");
  assert.equal(trimAddress("mailto:ada@x.test"), "mailto:ada@x.test");
});

test("a tab that isn't the asker's is its site and nothing else, whatever kind of address it has", () => {
  for (const [url, site] of [
    [`https://ada:pw@x.test:8443/reset/${KEY}?a=1#b`, "https://x.test:8443"], [`blob:https://x.test/${KEY}`, "blob:https://x.test"], [`view-source:https://x.test/${KEY}`, "view-source:https://x.test"],
    [`data:text/html,${KEY}`, "data:…"], [`file:///Users/ada/${KEY}.txt`, "file:…"], ["about:blank", "about:blank"], [`about:${KEY}`, "about:…"], ["chrome://newtab/", "chrome://newtab"], [`not an address ${KEY}`, "…"], ["", "…"],
  ]) assert.equal(siteOf(url), site, url);
});

const LONG = "x".repeat(70_000);
test("a body has the values of its credentials masked, whole or cut short, in whatever it's written", () => {
  for (const name of ["pin", "code", "auth", "session", "sid", "csrf", "password", "otp", "cvv", "cardNumber", "apiKey"]) {
    const says = (body: string) => { const now = maskBody(body); assert.ok(!now.includes("493021") && now.includes("[masked]"), `${name}: ${body.slice(0, 80)} → ${now.slice(0, 120)}`); };
    says(JSON.stringify({ user: "ada", [name]: "493021" }));
    says(JSON.stringify({ user: "ada", [name]: 493021 }));
    says(JSON.stringify({ list: [{ deep: { [name]: "493021" } }] }));
    says(JSON.stringify({ body: JSON.stringify({ [name]: "493021" }) })); // JSON in a string
    says(JSON.stringify([{ name, value: "493021" }]));
    const cut = (o: unknown) => JSON.stringify(o).slice(0, 64 * 1024);
    says(cut({ [name]: "493021", note: LONG }));
    says(cut({ body: JSON.stringify({ [name]: "493021", note: LONG }) }));
    says(cut({ body: JSON.stringify({ inner: JSON.stringify({ [name]: "493021" }) }), note: LONG }));
    says(JSON.stringify({ a: 1, [name]: "493021" }).slice(0, -3) + "1"); // cut inside the value
    says(`{"a":1}\n{"${name}":"493021"}\n`); // a line each
    says(`data: {"${name}": "493021"}\n\n`); // a stream of events
    says(`)]}',\n{"${name}":493021}`); // with something in front
    says(`user=ada&${name}=493021`);
    says(`user=ada&${name}=493021&remember`);
    says(`user=ada\r\n${name}=493021`); // text/plain
    says(`--b\r\nContent-Disposition: form-data; name="${name}"\r\n\r\n493021\r\n--b--`);
    says(`--b\r\nContent-Disposition: form-data; name="${name}"\r\nContent-Type: text/plain\r\n\r\n493021`);
    says(`<login><user>ada</user><${name}>493021</${name}></login>`);
    says(`<a:login><a:${name} x="1"><![CDATA[493021]]></a:${name}></a:login>`);
    says(`<login user="ada" ${name}="493021"/>`);
    says(`<form><input type="hidden" name="${name}" value="493021"></form>`);
    says(`<input value='493021' name='${name}'>`);
  }
  for (const body of ['{"passengers":[{"name":"ada"}],"count":2}', '{"error":{"code":"not_found"}}', '{"code":404,"message":"Invalid password: must be longer"}', '{"code":"auth/user-not-found"}', '{ "key": "ArrowDown",  "ok": true }',
    "just some text", "", "abc=", '{"key":"OUT-12","done":false}', "status code: 404", '{"token":null}']) assert.equal(maskBody(body), body);
  // Lists and objects under such a name go whole.
  assert.equal(maskBody('{"tokens":["a","b"],"credentials":{"user":"ada","n":1},"ok":true}'), '{"tokens":["[masked]","[masked]"],"credentials":{"user":"[masked]","n":"[masked]"},"ok":true}');
  assert.equal(maskBody(`{"tokens":["a","b"],"ok":true,"x":"${"y".repeat(9)}`), '{"tokens":"[masked]","ok":true,"x":"yyyyyyyyy');
  assert.equal(maskBody('{"to":"https://x.test/cb?token=abc&page=2"}'), '{"to":"https://x.test/cb?token=[masked]&page=2"}');
});

test("a card's number is masked wherever it is, and a number that isn't one is left", () => {
  for (const card of ["4111111111111111", "4111 1111 1111 1111", "5555-5555-5555-4444", "378282246310005", "4111+1111+1111+1111", "4111%201111%201111%201111"]) assert.equal(maskCards(`n=${card}&x`), "n=[masked]&x", card);
  for (const no of ["1766400000000", "4111111111111112", "v4111111111111111x", "12", "0.4111111111111111"]) assert.equal(maskCards(no), no);
  assert.equal(maskBody('{"n":4111111111111111,"at":1766400000000}'), '{"n":"[masked]","at":1766400000000}');
  assert.ok(!maskBody(`{"n":"4111 1111 1111 1111","x":"${LONG}`).includes("4111"));
});

test("doing it twice changes nothing, and a long body that's nearly one doesn't hold things up", () => {
  for (const body of ['{"pin":"1"', "a=1&pin=2&x", '<pin>1</pin>', '{"tokens":["a"', 'pin: 12\ncode="77"']) assert.equal(maskBody(maskBody(body)), maskBody(body));
  for (const body of ['{"'.repeat(30_000), "name=\n".repeat(10_000), '\\"'.repeat(30_000), "[".repeat(60_000), '"tokens":['.repeat(6_000), "<input name=".repeat(5_000), "a=".repeat(30_000)]) maskBody(body);
});
