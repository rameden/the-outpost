// What a recording keeps out of a report, wherever it's made (the in-app recorder, the last five
// minutes' buffer and the recorder extension all go through this code): which fields are masked
// and that they stay so, every value one held, credentials in an address, which steps may have a
// picture and which requests keep their bodies.
import { test } from "node:test";
import assert from "node:assert/strict";
import type { ReportStep } from "./bugreport.ts";
import { addStep, buildReport, forgetSecrets, heardMasked, heardStep, maskBody, maskedCss, maskedField, maskUrl, noMaskedFields, pictured, secretsOf, sensitiveField, worthBodies, type Recorded } from "./reportbuild.ts";

const at = "https://app.example.com/login";
const T0 = 1_800_000_000_000;
const pass = { tag: "input", role: "textbox", label: "Password", css: "#pw" };
const field = (type: string, name = " ", auto = "") => ({ tag: "input", type, auto, name, editable: true });
const typed = (target: object, f: object, text: string, t = T0) => JSON.stringify({ kind: "type", target, field: f, text, url: at, t });
const clicked = (css: string, t = T0) => JSON.stringify({ kind: "click", target: { tag: "button", css }, x: 1, y: 1, url: at, t });

test("a masked step has no picture: none is kept with it, and one taken before the field was known as masked doesn't stay", () => {
  assert.equal(pictured({ kind: "type", masked: true }), false);
  assert.equal(pictured({ kind: "type" }), true);
  assert.equal(pictured({ kind: "click" }), true);
  const steps: ReportStep[] = [];
  addStep(steps, { kind: "type", target: pass, text: "hunter2", at: 10, url: at });
  steps[0].shot = "1.jpg";
  addStep(steps, { kind: "type", target: pass, text: "hunter2!", at: 20, url: at });
  assert.equal(steps[0].shot, "1.jpg", "more typing in the same field keeps the step's picture");
  const kept = addStep(steps, { kind: "type", target: pass, text: "", masked: true, at: 30, url: at })!;
  assert.deepEqual([steps.length, kept.n, kept.shot, (kept as { masked?: true }).masked], [1, 1, undefined, true]);
});

test("a field flipped to type=text by \"show password\" stays masked for the recording", () => {
  const fields = noMaskedFields();
  const hear = (payload: string, now = T0) => heardMasked(heardStep(payload, at, now)!, fields, now);
  const first = hear(typed(pass, field("password"), "hunter2-first"));
  assert.deepEqual([(first.step as any).masked, (first.step as any).text], [true, ""]);
  hear(clicked("#show"));
  // The same field, now saying it's an ordinary text one.
  const flipped = heardStep(typed(pass, field("text"), "hunter2-first-and-more"), at, T0)!;
  assert.equal((flipped.step as any).masked, undefined, "judged on what it says now, it would be kept");
  const second = hear(typed(pass, field("text"), "hunter2-first-and-more"));
  assert.deepEqual([(second.step as any).masked, (second.step as any).text, second.secret?.text], [true, "", "hunter2-first-and-more"]);
  assert.ok(!JSON.stringify(second.step).includes("hunter2"));
  // Another field is judged on its own.
  const other = hear(typed({ tag: "input", css: "#name" }, field("text"), "Ada"));
  assert.equal((other.step as any).text, "Ada");
  assert.deepEqual(maskedCss(fields), ["#pw"]);
});

test("a field named like a credential is masked, though the crew's own rule for a field is no wider than it was", () => {
  for (const name of ["api_key ", "apiKey settings-api-key", " client_secret", "access-token token", "pwd "]) {
    assert.equal(maskedField(field("text", name)), "a field named like a credential", name);
    assert.equal(sensitiveField(field("text", name)), null, `${name}: the crew may still type there`);
  }
  assert.equal(maskedField(field("password")), "a password field");
  assert.equal(maskedField(field("text", "cardnumber ")), "a card details field");
  assert.equal(maskedField(field("text", " ", "one-time-code")), "a password field");
  for (const name of ["name ", "email user-email", "search q", " "]) assert.equal(maskedField(field("text", name)), null, name);
  assert.equal(maskedField(null), null);
  const got = heardStep(typed({ tag: "input", css: 'input[name="api_key"]' }, field("text", "api_key "), "sk-live-0123456789"), at, T0)!;
  assert.deepEqual([(got.step as any).masked, (got.step as any).text, got.secret?.text], [true, "", "sk-live-0123456789"]);
});

test("a token in a fragment is masked as one in a query is, and the names a sign-in or a signed link uses are known", () => {
  assert.equal(maskUrl("https://app.example.com/cb#access_token=abc123&token_type=bearer&expires_in=3600&state=xyz"),
    "https://app.example.com/cb#access_token=[masked]&token_type=[masked]&expires_in=3600&state=xyz");
  assert.equal(maskUrl("https://app.example.com/#/callback?code=4/0Afg&tab=2"), "https://app.example.com/#/callback?code=[masked]&tab=2", "a hash router's own query");
  assert.equal(maskUrl("https://app.example.com/a?page=2#id_token=eyJhbGciOi.x.y"), "https://app.example.com/a?page=2#id_token=[masked]");
  assert.equal(maskUrl("https://app.example.com/docs#installing"), "https://app.example.com/docs#installing", "an ordinary fragment is left alone");
  assert.equal(maskUrl("https://app.example.com/docs?q=a#b?c"), "https://app.example.com/docs?q=a#b?c");
  assert.equal(maskUrl("https://x.test/cb?code=abc&key=k1&sig=s1&signature=s2&pwd=p&X-Amz-Signature=deadbeef&X-Amz-Credential=AKIA%2Fx&sessionid=9&auth=t"),
    `https://x.test/cb?${["code", "key", "sig", "signature", "pwd", "X-Amz-Signature", "X-Amz-Credential", "sessionid", "auth"].map((k) => `${k}=[masked]`).join("&")}`);
  assert.equal(maskUrl("https://x.test/find?postcode=90210&keyword=shoes&design=2&codes=a"), "https://x.test/find?postcode=90210&keyword=shoes&design=2&codes=a", "a short name is matched whole, not inside a longer one");
  assert.equal(maskBody("grant_type=authorization_code&code=4%2F0Afg&client_id=web"), "grant_type=authorization_code&code=[masked]&client_id=web", "a posted form is read as a query is");
  assert.equal(maskBody('{"error":{"code":"not_found"},"pwd":"x1"}'), '{"error":{"code":"not_found"},"pwd":"[masked]"}', "but a JSON body's code is usually an error's");
});

test("every value a masked field held is taken out of the report: the one that was posted and then corrected too", () => {
  const fields = noMaskedFields();
  const steps: ReportStep[] = [];
  const hear = (payload: string, now: number) => { const h = heardMasked(heardStep(payload, at, now)!, fields, now); addStep(steps, { ...h.step, at: now - T0 }); };
  for (const [i, text] of ["w", "wr", "wrong-pass-1"].entries()) hear(typed(pass, field("password"), text), T0 + i);
  hear(clicked("#sign-in"), T0 + 100);
  for (const [i, text] of ["wrong-pass-", "right-pass-2"].entries()) hear(typed(pass, field("password"), text), T0 + 200 + i);
  hear(clicked("#sign-in"), T0 + 300);
  assert.deepEqual(secretsOf(fields), ["wrong-pass-1", "right-pass-2"], "what it held each time something else was done, not every keystroke");

  const recorded: Recorded = {
    started: T0, ended: T0 + 1000, start: { url: at, title: "" }, end: { url: at, title: "" }, viewport: { width: 800, height: 600, scale: 1 }, scheme: "auto", userAgent: "UA",
    steps, secrets: secretsOf(fields),
    console: [{ tab: "", at: T0 + 150, level: "error", text: "sign-in failed for wrong-pass-1" }],
    requests: [
      { tab: "", id: "1", done: true, at: T0 + 110, method: "POST", url: `${at}?p=wrong-pass-1`, type: "Fetch", status: 401, requestBody: '{"user":"ada","p":"wrong-pass-1"}' },
      { tab: "", id: "2", done: true, at: T0 + 310, method: "POST", url: at, type: "Fetch", status: 200, requestBody: '{"user":"ada","p":"right-pass-2"}' },
    ],
  };
  const report = buildReport(recorded, { id: "br-test0001" });
  assert.ok(!/wrong-pass|right-pass/.test(JSON.stringify(report)), JSON.stringify(report.network));
  assert.deepEqual(report.network.map((r) => r.requestBody), ['{"user":"ada","p":"[masked]"}', '{"user":"ada","p":"[masked]"}']);

  // The buffer forgets a value once it's as old as its window, and keeps the field known.
  assert.deepEqual(forgetSecrets(fields, T0 + 100), { gone: true, oldest: T0 + 201 });
  assert.deepEqual([secretsOf(fields), maskedCss(fields)], [["right-pass-2"], ["#pw"]]);
  assert.deepEqual(forgetSecrets(fields, T0 + 10_000), { gone: true });
  assert.deepEqual([secretsOf(fields), maskedCss(fields)], [[], ["#pw"]]);
  assert.equal((heardMasked(heardStep(typed(pass, field("text"), "typed-later"), at, T0)!, fields, T0 + 20_000).step as any).masked, true);
});

test("bodies are kept for what failed first, then the newest, so a chatty page's early calls don't use them up", () => {
  const calls = Array.from({ length: 100 }, (_, i) => ({ id: i, at: T0 + i, status: 200 }));
  const early = { id: "early-failure", at: T0 - 5, status: 500 }, dropped = { id: "dropped", at: T0 + 50.5, error: "net::ERR_FAILED" };
  const worth = worthBodies([early, ...calls, dropped], 40);
  assert.equal(worth.size, 40);
  assert.ok(worth.has(early) && worth.has(dropped), "what failed, however early");
  assert.deepEqual(calls.filter((c) => worth.has(c)).map((c) => c.id), Array.from({ length: 38 }, (_, i) => 62 + i), "then the newest");
  assert.equal(worthBodies(calls.slice(0, 3), 40).size, 3);
});
