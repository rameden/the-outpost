// The camp's own secrets never reach its records in the clear: mission control's token (camp/.token,
// a plain hex string no credential pattern knows) and the keys saved in camp/providers.json, both
// those already on disk when the camp starts and those saved while it runs.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { enterSandbox } from "../helpers/sandbox.ts";

enterSandbox("camp-secrets-redact");
for (const k of ["GROQ_API_KEY", "DEEPSEEK_API_KEY", "ELEVENLABS_API_KEY", "CAMP_NEW_TOKEN"]) delete process.env[k];
mkdirSync("camp", { recursive: true });
const ON_DISK = "plainsavedgroqkey0123456789";
const ANTHROPIC_SAVED = "plainanthropicsaved9876543210";
writeFileSync("camp/providers.json", JSON.stringify({ groq: { key: ON_DISK, connected: "2026-12-01" }, anthropic: { key: ANTHROPIC_SAVED, connected: "2026-12-01" } }));

const { redact } = await import("../../src/utils/redact.ts");
const { TOKEN } = await import("../../src/services/outposts/key.service.ts");
const { keepSideKey } = await import("../../src/providers/providers.provider.ts");
const { saveToFeed, FEED_PATH } = await import("../../src/stores/feed.store.ts");

test("the camp token is redacted wherever it shows up, in plain text and in a line of JSON", () => {
  assert.match(TOKEN, /^[0-9a-f]{48}$/);
  assert.equal(redact(`open http://127.0.0.1:4747/?key=${TOKEN} now`), "open http://127.0.0.1:4747/?key=[redacted:camp-token] now");
  assert.doesNotMatch(redact(JSON.stringify({ out: `token=${TOKEN}` })), new RegExp(TOKEN));
});

test("keys already saved in camp/providers.json are known from the start, without anything asking for them", () => {
  assert.equal(redact(`key is ${ON_DISK}`), "key is [redacted:groq-key]");
  assert.equal(redact(ANTHROPIC_SAVED), "[redacted:anthropic-key]");
});

test("a key saved while the camp runs is redacted from then on", () => {
  const fresh = "elevenlabsfreshkey55555555";
  assert.equal(redact(fresh), fresh, "unknown before it's saved (control)");
  keepSideKey("elevenlabs", fresh);
  assert.equal(redact(fresh), "[redacted:elevenlabs-key]");
});

test("none of them reaches feed.jsonl in plain text", () => {
  saveToFeed({ type: "tool_result", text: `${TOKEN} ${ON_DISK} elevenlabsfreshkey55555555` } as any);
  const saved = readFileSync(FEED_PATH, "utf8");
  for (const secret of [TOKEN, ON_DISK, "elevenlabsfreshkey55555555"]) assert.ok(!saved.includes(secret), secret);
  assert.match(saved, /\[redacted:camp-token\]/);
});
