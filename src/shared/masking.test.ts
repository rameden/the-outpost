// What's masked in an address, a line of text and a body before it leaves the page it was on (masking.ts).
import { test } from "node:test";
import assert from "node:assert/strict";
import { maskBody, maskCards, maskText, maskUrl, trimAddress, trimTitle } from "./masking.js";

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
