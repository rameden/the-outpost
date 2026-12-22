// Where Jira's API token is kept: in the secret store (src/services/outposts/secrets.service.ts: the keychain, where there
// is one), not in camp/jira.json. A link made before that has its token in the file: it's moved
// the first time it's read, and only leaves the file once the store has read it back. A store
// that can't be written, read or reached never breaks anything: the file stays as it was, Jira's
// status says what's wrong in plain words, and two outposts never see each other's token.
// No test here touches a real keychain: the store is the file in this test's own folder, or one
// made here that stands in for a keychain.
import { test, after, beforeEach, mock } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { enterSandbox } from "../helpers/sandbox.ts";
import { listenLocally } from "../helpers/stand-in.ts";
import type { SecretBackend, SecretItem } from "../../src/services/outposts/secrets.service.ts";

const HOME = enterSandbox("jira-token");
process.env.OUTPOST_SECRETS = "file";
process.env.JIRA_ALLOW_ANY_HOST = "1"; // the stand-in Jira below is on this machine
for (const k of ["JIRA_BASE_URL", "JIRA_EMAIL", "JIRA_API_TOKEN"]) delete process.env[k];

const EMAIL = "me@example.com";
const OLD = "fake-jira-token-from-before-0001", ONE = "fake-jira-token-outpost-one-0002", TWO = "fake-jira-token-outpost-two-0003";
const basic = (token: string) => `Basic ${Buffer.from(`${EMAIL}:${token}`).toString("base64")}`;
const ACCEPTED = new Set([OLD, ONE, TWO].map(basic));
const ISSUE = { id: "1", key: "MP-1", fields: { summary: "A ticket", status: { name: "To Do" }, issuetype: { name: "Task" }, comment: { total: 0, comments: [] } } };
const seen: string[] = []; // the authorization of each call Jira got
const jira = http.createServer((req, res) => {
  req.resume();
  req.on("end", () => {
    seen.push(req.headers.authorization ?? "");
    const json = (status: number, data: unknown) => { res.writeHead(status, { "content-type": "application/json" }); res.end(JSON.stringify(data)); };
    if (!ACCEPTED.has(req.headers.authorization ?? "")) return json(401, { errorMessages: [] });
    if (req.url === "/rest/api/3/myself") return json(200, { accountId: "abc", displayName: "Ryley A" });
    if (req.url!.startsWith("/rest/api/3/issue/MP-1")) return json(200, ISSUE);
    json(404, {});
  });
});
const SITE = await listenLocally(jira);

const j = await import("../../src/services/integrations/jira.service.ts");
const secrets = await import("../../src/services/outposts/secrets.service.ts");
const { redact } = await import("../../src/utils/redact.ts");

// A stand-in for the machine's keychain: one for every outpost on it, as the real one is. It can
// be locked (nothing reads or writes), refuse to keep anything, keep something other than it was
// given, take what it's given and then not answer, or refuse to forget.
function keychain() {
  const items = new Map<string, string>();
  const id = (i: SecretItem) => `${i.service} / ${i.name}`;
  const k = {
    items, sets: 0, gets: 0, removes: 0,
    locked: false, refuses: false, garbles: false, deaf: false, clings: false,
    store: "keychain" as const, cached: false,
    get(i: SecretItem) {
      k.gets++;
      if (k.locked) return { state: "unreachable" as const, why: "the keychain is locked (as it is over ssh, or before you've logged in at the Mac)" };
      if (k.deaf) return { state: "unreachable" as const, why: "the keychain didn't answer (it may be waiting to be unlocked)", slow: true as const };
      const value = items.get(id(i));
      return value === undefined ? { state: "missing" as const } : { state: "found" as const, value };
    },
    set(i: SecretItem, value: string) {
      k.sets++;
      if (k.locked || k.refuses) throw new Error("the keychain is locked (as it is over ssh, or before you've logged in at the Mac)");
      items.set(id(i), k.garbles ? `${value.slice(0, -4)}????` : value);
    },
    remove(i: SecretItem) {
      k.removes++;
      if (k.locked || k.clings) throw new Error("the keychain wouldn't let it go");
      items.delete(id(i));
    },
  };
  return k satisfies SecretBackend;
}

const LEGACY = { siteUrl: SITE, email: EMAIL, apiToken: OLD, accountId: "abc", displayName: "Ryley A", connected: "2026-10-01T09:00:00.000Z" };
// camp/jira.json as the camp wrote it before tokens went to the store.
function legacyFile(): string {
  const text = JSON.stringify(LEGACY, null, 2);
  writeFileSync(j.JIRA_PATH, text);
  chmodSync(j.JIRA_PATH, 0o644); // (worse than it was ever written, to see the rewrite put it right)
  return text;
}
const savedFile = () => readFileSync(j.JIRA_PATH, "utf8");
const MINUTES = 60_000;

beforeEach(() => {
  mock.timers.reset();
  process.chdir(HOME);
  rmSync("camp", { recursive: true, force: true });
  mkdirSync("camp", { recursive: true });
  secrets.useSecretBackend(null);
  secrets.forgetSecretCacheForTests();
  j.forgetJiraTriesForTests();
  seen.length = 0;
});
after(async () => { mock.timers.reset(); secrets.useSecretBackend(null); await new Promise((ok) => jira.close(ok)); });

test("a token left in camp/jira.json moves to the secret store the first time it's read", async () => {
  legacyFile();
  const status = j.jiraStatus();
  assert.deepEqual(status, {
    connected: true, siteUrl: SITE, email: EMAIL, displayName: "Ryley A", source: "saved", filter: status.filter,
    tokenStore: "file", tokenPlace: "camp/.env.secrets.json, a file only you can read",
  });
  const { apiToken: _gone, ...who } = LEGACY;
  assert.deepEqual(JSON.parse(savedFile()), who, "who's linked is kept as it was; the token has left the file");
  assert.ok(!savedFile().includes(OLD));
  assert.equal(statSync(j.JIRA_PATH).mode & 0o777, 0o600);
  assert.deepEqual(secrets.readSecret("jira-token"), { state: "found", value: OLD });
  assert.equal(secrets.getSecret("jira-token"), OLD);

  // Still linked, and the same token is what Jira is called with.
  assert.equal(j.jiraConnected(), true);
  assert.equal((await j.readIssue("MP-1")).summary, "A ticket");
  assert.deepEqual(seen, [basic(OLD)]);
  // The records never show it, nor the form it's sent in.
  assert.equal(redact(`token ${OLD} sent as ${basic(OLD)}`), "token [redacted:jira-token] sent as Basic [redacted:jira-token]");

  // Asked again, nothing more is done to the file.
  const before = savedFile(), written = statSync(j.JIRA_PATH).mtimeMs;
  assert.equal(j.jiraStatus().problem, undefined);
  assert.equal(savedFile(), before);
  assert.equal(statSync(j.JIRA_PATH).mtimeMs, written);
});

test("the move is into the keychain where there is one, under this outpost's own name", () => {
  const k = keychain();
  secrets.useSecretBackend(k);
  legacyFile();
  const status = j.jiraStatus();
  assert.equal(status.connected, true);
  assert.equal(status.tokenStore, "keychain");
  assert.equal(status.tokenPlace, "the macOS keychain");
  assert.equal(status.problem, undefined);
  assert.deepEqual([...k.items], [[`${secrets.secretService()} / jira-token`, OLD]]);
  assert.match(secrets.secretService(), /^outpost.outpost-jira-token-[a-z0-9_-]+\.[0-9a-f]{10}$/i);
  assert.ok(!savedFile().includes(OLD));
  assert.equal(existsSync(secrets.SECRETS_FILE), false, "nothing is written to a file when there's a keychain");
});

// Four ways a store fails to take the token. In each, camp/jira.json must be left byte for byte.
// (unsure: the store may have a copy it can't show; everywhere else nothing half-kept is left in it.)
const FAILURES: { name: string; breakIt: (k: ReturnType<typeof keychain>) => void; mend: (k: ReturnType<typeof keychain>) => void; why: RegExp; unsure?: true }[] = [
  { name: "it refuses the write", breakIt: (k) => { k.refuses = true; }, mend: (k) => { k.refuses = false; }, why: /the keychain is locked/ },
  { name: "what it kept isn't what it was given", breakIt: (k) => { k.garbles = true; }, mend: (k) => { k.garbles = false; }, why: /it didn't read back as it was written/ },
  { name: "it can't be reached at all", breakIt: (k) => { k.locked = true; }, mend: (k) => { k.locked = false; }, why: /the keychain is locked/ },
  { name: "it takes the token and then can't be read", breakIt: (k) => { k.deaf = true; }, mend: (k) => { k.deaf = false; }, why: /it couldn't be read back \(the keychain didn't answer/, unsure: true },
];
for (const failure of FAILURES) {
  test(`a store that can't keep the token (${failure.name}) leaves camp/jira.json as it was, and Jira keeps working`, async () => {
    mock.timers.enable({ apis: ["Date"], now: Date.parse("2026-11-28T10:00:00Z") });
    const k = keychain();
    failure.breakIt(k);
    secrets.useSecretBackend(k);
    const before = legacyFile(), mode = statSync(j.JIRA_PATH).mode;

    const status = j.jiraStatus();
    assert.equal(status.connected, true, "the link still works: the token is where it always was");
    assert.equal(status.source, "saved");
    assert.match(status.problem ?? "", /^Jira's API token is still in camp\/jira\.json: it couldn't be moved to the macOS keychain \(.+\)\. Jira works as before, and the move is tried again every few minutes\.$/);
    assert.match(status.problem ?? "", failure.why);
    assert.ok(!status.problem!.includes(OLD), "what's said never has the token in it");
    assert.equal(savedFile(), before, "not a byte of the file has changed");
    assert.equal(statSync(j.JIRA_PATH).mode, mode);
    if (!failure.unsure) assert.equal(k.items.size, 0, "and nothing half-kept is left in the store");
    assert.equal(existsSync(secrets.SECRETS_FILE), false, "nor quietly put in a file instead");

    assert.equal(j.jiraConnected(), true);
    assert.equal((await j.readIssue("MP-1")).key, "MP-1");
    assert.equal(seen.at(-1), basic(OLD));

    // A store that said no isn't asked again on every request…
    const asked = k.sets;
    assert.equal(asked, 1);
    for (let i = 0; i < 5; i++) assert.equal(j.jiraStatus().problem, status.problem);
    await j.readIssue("MP-1");
    assert.equal(k.sets, asked);
    // …but it is a while later, and while it still says no the file still stays.
    mock.timers.tick(11 * MINUTES);
    assert.match(j.jiraStatus().problem ?? "", /still in camp\/jira\.json/);
    assert.equal(k.sets, asked + 1);
    assert.equal(savedFile(), before);

    // Once the store works, the next try moves it.
    failure.mend(k);
    assert.match(j.jiraStatus().problem ?? "", /still in camp\/jira\.json/, "(not before its time)");
    mock.timers.tick(11 * MINUTES);
    const moved = j.jiraStatus();
    assert.equal(moved.connected, true);
    assert.equal(moved.problem, undefined);
    assert.ok(!savedFile().includes(OLD));
    assert.equal(JSON.parse(savedFile()).apiToken, undefined);
    assert.deepEqual([...k.items.values()], [OLD]);
    assert.equal((await j.readIssue("MP-1")).key, "MP-1");
    assert.equal(seen.at(-1), basic(OLD));
  });
}

test("a file that can't be rewritten keeps its token too", { skip: process.getuid?.() === 0 ? "needs a folder that can be made read-only" : false }, () => {
  const k = keychain();
  secrets.useSecretBackend(k);
  const before = legacyFile();
  chmodSync("camp", 0o555); // (the rewrite is a new file put in place of the old one, which this stops)
  try {
    const status = j.jiraStatus();
    assert.equal(status.connected, true);
    assert.match(status.problem ?? "", /still in camp\/jira\.json: it couldn't be moved to the macOS keychain \(camp\/jira\.json couldn't be rewritten \(E[A-Z]+\)\)/);
    assert.equal(savedFile(), before);
  } finally { chmodSync("camp", 0o755); }
});

test("a locked keychain: the status says so in plain words, nothing throws, and Jira is back once it opens", async () => {
  const k = keychain();
  secrets.useSecretBackend(k);
  assert.equal((await j.connectJira({ siteUrl: SITE, email: EMAIL, apiToken: ONE })).connected, true);
  const file = savedFile();
  assert.ok(!file.includes(ONE));

  k.locked = true;
  const status = j.jiraStatus();
  assert.deepEqual(status, {
    connected: false, siteUrl: SITE, email: EMAIL, displayName: "Ryley A", source: "saved", filter: status.filter,
    tokenStore: "keychain", tokenPlace: "the macOS keychain",
    problem: "Jira is linked, but its API token can't be read from the macOS keychain: the keychain is locked (as it is over ssh, or before you've logged in at the Mac). "
      + "Once that's put right Jira works again by itself, within a few minutes; or link Jira again in Settings → Connectors.",
  });
  assert.equal(j.jiraConnected(), false);
  seen.length = 0;
  await assert.rejects(j.readIssue("MP-1"), (e: unknown) => e instanceof j.JiraError && e.fixable && e.message === status.problem);
  await assert.rejects(j.findIssues("anything"), /can't be read from the macOS keychain/);
  assert.deepEqual(seen, [], "Jira isn't called without a token");
  assert.equal(savedFile(), file, "who's linked is not forgotten");

  k.locked = false;
  assert.equal(j.jiraStatus().connected, true);
  assert.equal(j.jiraStatus().problem, undefined);
  assert.equal((await j.readIssue("MP-1")).key, "MP-1");
  assert.equal(seen.at(-1), basic(ONE));
});

test("a token that's gone from the store (the folder was moved, the item deleted): the status says to link again", async () => {
  const k = keychain();
  secrets.useSecretBackend(k);
  await j.connectJira({ siteUrl: SITE, email: EMAIL, apiToken: ONE });
  k.items.clear();
  const status = j.jiraStatus();
  assert.equal(status.connected, false);
  assert.equal(status.siteUrl, SITE);
  assert.match(status.problem ?? "", /^Jira was linked, but its API token isn't in the macOS keychain any more\. .*Link Jira again in Settings → Connectors\.$/);
  await assert.rejects(j.readIssue("MP-1"), /isn't in the macOS keychain any more/);
  const again = await j.connectJira({ siteUrl: SITE, email: EMAIL, apiToken: ONE });
  assert.equal(again.connected, true);
  assert.equal(again.problem, undefined);
});

test("linking when the store can't keep the token: it says so, and nothing is linked", async () => {
  const k = keychain();
  k.refuses = true;
  secrets.useSecretBackend(k);
  await assert.rejects(j.connectJira({ siteUrl: SITE, email: EMAIL, apiToken: ONE }), (e: unknown) => {
    assert.ok(e instanceof j.JiraError && e.fixable);
    assert.match(e.message, /^Jira accepted that token, but it couldn't be kept in the macOS keychain: the keychain is locked .*Nothing was linked\. \(To keep it in a file only you can read instead, start the camp with OUTPOST_SECRETS=file\.\)$/);
    assert.ok(!e.message.includes(ONE));
    return true;
  });
  assert.equal(existsSync(j.JIRA_PATH), false);
  assert.equal(k.items.size, 0);
  assert.equal(j.jiraStatus().connected, false);
  assert.equal(j.jiraStatus().problem, undefined);
});

test("unlinking when the store can't forget the token: said until it's gone", async () => {
  mock.timers.enable({ apis: ["Date"], now: Date.parse("2026-11-28T10:00:00Z") });
  const k = keychain();
  secrets.useSecretBackend(k);
  await j.connectJira({ siteUrl: SITE, email: EMAIL, apiToken: ONE });
  k.clings = true;
  const status = j.disconnectJira();
  assert.equal(status.connected, false);
  assert.equal(status.siteUrl, null);
  assert.equal(existsSync(j.JIRA_PATH), false, "the link itself is forgotten");
  assert.equal(status.problem, `Jira is unlinked, but its API token couldn't be removed from the macOS keychain: the keychain wouldn't let it go. It's tried again every few minutes; you can also remove it there yourself (the item "${secrets.secretService()}").`);
  assert.equal(j.jiraConnected(), false, "a token with no link isn't used");
  await assert.rejects(j.readIssue("MP-1"), /Jira isn't connected/);

  const tries = k.removes;
  assert.equal(j.jiraStatus().problem, status.problem);
  assert.equal(k.removes, tries, "not tried again on every request");
  k.clings = false;
  mock.timers.tick(11 * MINUTES);
  assert.equal(j.jiraStatus().problem, undefined);
  assert.equal(k.items.size, 0);
});

test("two outposts on one machine each keep their own token", async () => {
  const k = keychain(); // one keychain: both outposts are the same user's
  secrets.useSecretBackend(k);
  const one = HOME, two = realpathSync.native(mkdtempSync(join(tmpdir(), "outpost-jira-token-")));
  mkdirSync(join(two, "camp"));
  try {
    await j.connectJira({ siteUrl: SITE, email: EMAIL, apiToken: ONE });
    const first = secrets.secretService();

    process.chdir(two);
    assert.equal(j.jiraStatus().connected, false, "the second outpost has no link, and doesn't see the first one's");
    assert.equal(j.jiraConnected(), false);
    await assert.rejects(j.readIssue("MP-1"), /Jira isn't connected/);
    await j.connectJira({ siteUrl: SITE, email: EMAIL, apiToken: TWO });
    const second = secrets.secretService();
    assert.notEqual(first, second);
    assert.deepEqual(new Map(k.items), new Map([[`${first} / jira-token`, ONE], [`${second} / jira-token`, TWO]]), "one item each: neither wrote over the other");

    // Each calls Jira with its own.
    seen.length = 0;
    await j.readIssue("MP-1");
    process.chdir(one);
    await j.readIssue("MP-1");
    assert.deepEqual(seen, [basic(TWO), basic(ONE)]);

    // Unlinking one leaves the other's token where it is.
    process.chdir(two);
    assert.equal(j.disconnectJira().connected, false);
    assert.deepEqual([...k.items], [[`${first} / jira-token`, ONE]]);
    process.chdir(one);
    assert.equal(j.jiraStatus().connected, true);
    assert.equal((await j.readIssue("MP-1")).key, "MP-1");
    assert.equal(seen.at(-1), basic(ONE));
  } finally {
    process.chdir(one);
    rmSync(two, { recursive: true, force: true });
  }
});

test("two outposts with no keychain: each has its own file, and a token of its own in it", async () => {
  const one = HOME, two = realpathSync.native(mkdtempSync(join(tmpdir(), "outpost-jira-token-")));
  mkdirSync(join(two, "camp"));
  try {
    await j.connectJira({ siteUrl: SITE, email: EMAIL, apiToken: ONE });
    process.chdir(two);
    assert.equal(j.jiraStatus().connected, false);
    await j.connectJira({ siteUrl: SITE, email: EMAIL, apiToken: TWO });
    assert.ok(readFileSync(join(one, secrets.SECRETS_FILE), "utf8").includes(ONE));
    assert.ok(!readFileSync(join(one, secrets.SECRETS_FILE), "utf8").includes(TWO));
    assert.ok(readFileSync(join(two, secrets.SECRETS_FILE), "utf8").includes(TWO));
    assert.ok(!readFileSync(join(two, secrets.SECRETS_FILE), "utf8").includes(ONE));
    j.disconnectJira();
    process.chdir(one);
    assert.equal(secrets.getSecret("jira-token"), ONE);
  } finally {
    process.chdir(one);
    rmSync(two, { recursive: true, force: true });
  }
});

test("set in the environment, that token is used and the store isn't asked for one", async () => {
  const k = keychain();
  secrets.useSecretBackend(k);
  Object.assign(process.env, { JIRA_BASE_URL: SITE, JIRA_EMAIL: EMAIL, JIRA_API_TOKEN: TWO });
  try {
    assert.equal(j.jiraStatus().source, "environment");
    assert.equal((await j.readIssue("MP-1")).key, "MP-1");
    // (Every call, the one that asks Jira who you are included: whose words are whose is said in what's read.)
    assert.deepEqual([...new Set(seen)], [basic(TWO)]);
    assert.equal(k.gets + k.sets, 0);
    assert.equal(redact(`sent ${TWO}`), "sent [redacted:jira-token]");
  } finally { for (const name of ["JIRA_BASE_URL", "JIRA_EMAIL", "JIRA_API_TOKEN"]) delete process.env[name]; }
});
