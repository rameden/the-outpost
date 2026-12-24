// Credentials taken out of what the camp keeps: each shape and labelled form is replaced with
// [redacted:<kind>], and the text around it, ordinary code and numbers stay as they were. The
// samples are put together here, so no secret scanner stops on this file.
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { maskStream, maskValue, redact, redactDeep, registerSecret, forgetSecretsForTests } from "./redact.ts";

beforeEach(() => forgetSecretsForTests());

const r = (n: number, s: string) => s.repeat(n);

// [text, what it becomes]
const LEAKS: [string, string, string][] = [
  // the probe that missed all of these before
  ["a token in an env line", "export GITHUB_TOKEN=abcd1234efgh5678ijkl", "export GITHUB_TOKEN=[redacted:secret]"],
  ["a password in YAML", "password: hunter2hunter2", "password: [redacted:secret]"],
  ["curl -u", "curl -u admin:s3cretPassw0rd https://x.io", "curl -u admin:[redacted:curl-password] https://x.io"],
  ["a Cookie header", "Cookie: session=abcdef0123456789abcdef", "Cookie: [redacted:cookie]"],
  ["GitLab", "glpat-" + "ABCDEFGHIJKLMNOPQRST12", "[redacted:gitlab-token]"],
  ["Groq", "gsk_" + r(26, "A1"), "[redacted:groq-key]"],
  ["Hugging Face", "hf_" + r(9, "a1B2"), "[redacted:huggingface-token]"],
  ["npm", "npm_" + r(9, "a1B2"), "[redacted:npm-token]"],
  ["Linear", "lin_api_" + r(10, "a1B2"), "[redacted:linear-key]"],
  ["a short fine-grained GitHub token", "github_pat_" + r(12, "A1"), "[redacted:github-token]"],
  ["a Slack app token", "xapp-" + "1-A0123-4567890123-abcdef", "[redacted:slack-token]"],
  ["Google OAuth", "ya29." + "a0AfB_byC" + r(15, "x1"), "[redacted:google-oauth]"],
  // more shapes
  ["Vault", "hvs." + r(13, "aB"), "[redacted:vault-token]"],
  ["Stripe webhook", "whsec_" + r(16, "a1"), "[redacted:stripe-webhook]"],
  ["AWS ABIA", "ABIA" + "ABCDEFGHIJ012345", "[redacted:aws-key]"],
  ["Docker", "dckr_pat_" + r(14, "a1"), "[redacted:docker-token]"],
  ["SendGrid", "SG." + r(11, "a1") + "." + r(43, "b"), "[redacted:sendgrid-key]"],
  ["Netlify", "nfp_" + r(18, "a1"), "[redacted:netlify-token]"],
  ["Databricks", "dapi" + r(16, "0f"), "[redacted:databricks-token]"],
  ["Perplexity", "pplx-" + r(24, "a1"), "[redacted:perplexity-key]"],
  ["Replicate", "r8_" + r(37, "a"), "[redacted:replicate-token]"],
  ["xAI", "xai-" + r(40, "a1"), "[redacted:xai-key]"],
  ["LangSmith", "lsv2_pt_" + r(16, "0f") + "_" + r(5, "0f"), "[redacted:langsmith-key]"],
  ["Pinecone", "pcsk_" + "ab12c_" + r(63, "a"), "[redacted:pinecone-key]"],
  ["DigitalOcean", "dop_v1_" + r(32, "0f"), "[redacted:digitalocean-token]"],
  ["PyPI", "pypi-AgEIcHlwaS5vcmc" + r(25, "a1"), "[redacted:pypi-token]"],
  ["Shopify", "shpat_" + r(16, "0f"), "[redacted:shopify-token]"],
  ["Doppler", "dp.pt." + r(43, "a"), "[redacted:doppler-token]"],
  ["Postman", "PMAK-" + r(12, "0f") + "-" + r(17, "0f"), "[redacted:postman-key]"],
  ["Supabase", "sbp_" + r(20, "0f"), "[redacted:supabase-key]"],
  // the earlier shapes, pinned
  ["a private key block", "-----BEGIN RSA PRIVATE KEY-----\n" + r(8, "MIIEow") + "\n-----END RSA PRIVATE KEY-----", "[redacted:private-key]"],
  ["an OpenAI project key", "sk-proj-" + r(8, "a1B2"), "[redacted:api-key]"],
  ["a Google API key", "AIza" + r(35, "a"), "[redacted:google-key]"],
  ["Atlassian", "ATATT3" + r(12, "xY"), "[redacted:atlassian-token]"],
  ["Stripe", "sk_live_" + r(8, "a1"), "[redacted:stripe-key]"],
  ["a JWT", "eyJ" + r(6, "hbG") + ".eyJ" + r(6, "zdW") + "." + r(6, "sig"), "[redacted:jwt]"],
  ["Basic auth", "Authorization: Basic " + "dXNlcjpwYXNz", "Authorization: Basic [redacted:basic-auth]"],
  // labelled forms
  ["JSON", '{"api_key": "' + "abcd1234efgh" + '"}', '{"api_key": "[redacted:secret]"}'],
  ["a single-quoted Ruby hash", "{'password' => '" + "correct horse battery" + "'}", "{'password' => '[redacted:secret]'}"],
  ["Go :=", 'clientSecret := "' + "Zx9-long-value" + '"', 'clientSecret := "[redacted:secret]"'],
  ["make ?=", "DB_PASSWORD ?= " + "pa55word!", "DB_PASSWORD ?= [redacted:secret]"],
  ["a URL parameter", "https://a.io/cb?access_token=" + "abc123def456" + "&user=alice", "https://a.io/cb?access_token=[redacted:secret]&user=alice"],
  ["a passphrase in quotes, no digits", 'passphrase: "' + "lazy brown dog jumps" + '"', 'passphrase: "[redacted:secret]"'],
  // pasted commands
  ["curl --user=", "curl --user=ci:" + "t0ken-value" + " https://x", "curl --user=ci:[redacted:curl-password] https://x"],
  ["curl -b, quoted", "curl -b 'sid=" + "abc123; x=1" + "' https://a", "curl -b '[redacted:cookie]' https://a"],
  ["curl --cookie, bare", "curl --cookie sid=" + "abc123" + " https://a", "curl --cookie [redacted:cookie] https://a"],
  ["curl -H Cookie", 'curl -H "Cookie: sid=' + "abc123" + '" https://a', 'curl -H "Cookie: [redacted:cookie]" https://a'],
  ["Set-Cookie", "Set-Cookie: sid=" + "abc123; Path=/; HttpOnly", "Set-Cookie: [redacted:cookie]"],
];

test("each credential shape and labelled form is redacted", () => {
  for (const [name, text, shown] of LEAKS) assert.equal(redact(text), shown, name);
});

test("a shaped key in a labelled value keeps its own label", () => {
  const key = "ghp_" + r(5, "a1B2c3D4");
  assert.equal(redact(`GITHUB_TOKEN=${key}`), "GITHUB_TOKEN=[redacted:github-token]");
  assert.equal(redact(`token: "${key}"`), 'token: "[redacted:github-token]"');
});

// What isn't a credential comes back as the very same string.
const ORDINARY = [
  "max_tokens=4096 input_tokens: 812",
  "tokens: 3",
  "const token = getToken()",
  "const secret = config.secret;",
  "password: ${PASSWORD}",
  "GITHUB_TOKEN=$GITHUB_TOKEN",
  'token: "{{ secrets.NPM_TOKEN }}"',
  "api_key = process.env.API_KEY",
  'password: "<your-password>"',
  "password: ********",
  "secret: changeme",
  "the token: authentication happens via OAuth",
  "a bearer token is sent with each call",
  "Cookie: they are fine without a session",
  "docker run -u 1000:1000 node:22",
  "curl -b cookies.txt https://a.io",
  "curl -u \"$USER:$PASS\" https://a.io",
  "tokens.map(token => token.id)",
  '{"user":"ada","password":"[masked]"}',
  "password=[masked]&user=ada",
  "Run `npm test -- --test-name-pattern=rules` in src/stores/rules.store.ts",
  "Use the keychain for the token. Password: rotate quarterly.",
  "",
];

test("ordinary text, code and numbers stay exactly as they were", () => {
  for (const text of ORDINARY) assert.equal(redact(text), text, JSON.stringify(text));
});

test("a value seen twice is redacted both times", () => {
  const key = "glpat-" + "ABCDEFGHIJKLMNOPQRST12";
  assert.equal(redact(`${key} and again ${key}`), "[redacted:gitlab-token] and again [redacted:gitlab-token]");
  assert.equal(redact("a=1 token=abc123xyz789 b=2 token=def456uvw000"), "a=1 token=[redacted:secret] b=2 token=[redacted:secret]");
});

test("a line of JSON still parses after redaction, with nothing past its strings touched", () => {
  const records = [
    { text: "export GITHUB_TOKEN=abcd1234efgh5678ijkl\nnext line", n: 1 },
    { text: 'password: "hunter2hunter2" and then', token: "abc123def456ghi" },
    { cmd: "curl -u admin:s3cretPassw0rd -H 'Cookie: sid=abc123' https://x.io" },
    { api_key: "abcd1234efgh5678", other: "kept" },
  ];
  for (const rec of records) {
    const line = JSON.stringify(rec);
    const out = redact(line);
    assert.notEqual(out, line);
    const back = JSON.parse(out);
    assert.deepEqual(Object.keys(back), Object.keys(rec));
    assert.ok(!/hunter2hunter2|abcd1234efgh|s3cretPassw0rd|abc123def456/.test(out), out);
  }
  assert.equal(JSON.parse(redact(JSON.stringify({ api_key: "abcd1234efgh5678", other: "kept" }))).other, "kept");
});

test("the earlier shapes still hold", () => {
  assert.equal(redact("sk-ant-" + r(3, "a1B2c3D4")), "[redacted:anthropic-key]");
  assert.equal(redact("ghp_" + r(5, "a1B2c3D4")), "[redacted:github-token]");
  assert.equal(redact("Authorization: Bearer " + "x9Y8z7W6v5U4t3S2r1Q0p"), "Authorization: Bearer [redacted:bearer]");
  assert.equal(redact("postgres://user:hunter2pass@db.example.com/app"), "postgres://user:[redacted:password]@db.example.com/app");
  assert.equal(redact("AKIA" + "ABCDEFGHIJ012345"), "[redacted:aws-key]");
});

test("a secret this process knows is redacted wherever it shows up, and its label is kept", () => {
  const value = "plain-looking-value-" + "7f3a9c";
  registerSecret(value, "settings-key");
  assert.equal(redact(`saw ${value} in a log`), "saw [redacted:settings-key] in a log");
  assert.equal(redact(`token=${value}`), "token=[redacted:settings-key]");
});

test("redactDeep reaches every string and leaves keys alone", () => {
  const out = redactDeep({ password: "password: hunter2hunter2", list: ["glpat-" + "ABCDEFGHIJKLMNOPQRST12"], n: 3 });
  assert.deepEqual(out, { password: "password: [redacted:secret]", list: ["[redacted:gitlab-token]"], n: 3 });
});

test("one secret masked in output that comes in pieces, wherever the pieces are cut, and nothing else touched", () => {
  const secret = "plain-looking-value-7f3a9c";
  const text = `a p plain ${secret}${secret} plain-looking-value-7f3 and the end p`;
  const clean = `a p plain [redacted:x][redacted:x] plain-looking-value-7f3 and the end p`;
  assert.equal(maskValue(text, secret, "x"), clean);
  for (let size = 1; size <= text.length; size++) {
    const m = maskStream(secret, "x");
    let out = "";
    for (let at = 0; at < text.length; at += size) out += m.push(text.slice(at, at + size));
    assert.equal(out + m.end(), clean, `in pieces of ${size}`);
  }
});

test("what could be the start of a secret is held back: a few characters are let go when nothing follows, more never are", () => {
  const m = maskStream("plain-looking-value-7f3a9c", "x");
  assert.equal(m.push("Your name: pl"), "Your name: ");
  assert.ok(m.holding());
  assert.equal(m.pause(), "pl");
  assert.ok(!m.holding());
  assert.equal(m.push("plain-looking-val"), "");
  assert.equal(m.pause(), "", "most of it: still held");
  assert.equal(m.end(), "[redacted:x]", "and masked when the output ends there");
  const none = maskStream(undefined);
  assert.equal(none.push("plain") + none.end(), "plain");
});
