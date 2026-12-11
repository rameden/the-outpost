// Where Slack's tokens are kept: in the secret store (secrets.service.ts), not in camp/slack.json.
// A file written before that has them in it: they're moved the first time it's read, and leave the
// file only once the store has read them back. A store that can't keep them leaves the file as it
// was, and Slack works as before. Every token is known to the redactor, wherever it was found.
// No test here touches a real keychain: the store is one made here that stands in for it.
import { test, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { enterSandbox } from "../../../tests/helpers/sandbox.ts";
import { standInKeychain, type StandInKeychain } from "../../../tests/helpers/keychain.ts";

enterSandbox("slack-secrets");
const { saveSlack, slackStatus, SLACK_PATH, forgetSlackTriesForTests } = await import("./slack.service.ts");
const secrets = await import("../outposts/secrets.service.ts");
const { redact, forgetSecretsForTests } = await import("../../utils/redact.ts");
const { rl } = await import("../../tools/tools.tool.ts");
after(() => { rl.close(); secrets.useSecretBackend(null); });

const APP = "xapp-1-A0-stand-in-app-token-0001", BOT = "xoxb-1-stand-in-bot-token-0002";
const OLD = { appToken: "xapp-1-A0-token-from-before-0003", botToken: "xoxb-1-token-from-before-0004", users: ["U0123ABCD"], on: true };
const has = (text: string, value: string) => text.includes(value);

let keychain: StandInKeychain;
beforeEach(() => {
  keychain = standInKeychain();
  secrets.useSecretBackend(keychain);
  secrets.forgetSecretCacheForTests();
  forgetSlackTriesForTests();
  forgetSecretsForTests();
});

test("a fresh connect keeps both tokens in the store and none in camp/slack.json", () => {
  saveSlack({ appToken: APP, botToken: BOT, users: "U0123ABCD", on: true }, { here: true });
  const file = readFileSync(SLACK_PATH, "utf8");
  assert.ok(!has(file, APP) && !has(file, BOT), "no token in the file");
  assert.deepEqual(JSON.parse(file), { users: ["U0123ABCD"], on: true });
  assert.ok(keychain.has("slack-app-token") === APP && keychain.has("slack-bot-token") === BOT, "both in the store");
  const st = slackStatus();
  assert.equal(st.appToken, true);
  assert.equal(st.botToken, true);
  assert.equal(st.problem, undefined);
  // A new bot token alone replaces that one, and leaves the other as it was.
  const NEW = "xoxb-1-stand-in-bot-token-0005";
  saveSlack({ botToken: NEW }, { here: true });
  assert.ok(keychain.has("slack-bot-token") === NEW && keychain.has("slack-app-token") === APP);
  // Unlinked: gone from the file and the store.
  saveSlack({ disconnect: true }, { here: true });
  assert.equal(existsSync(SLACK_PATH), false);
  assert.equal(keychain.items.size, 0);
});

test("an old camp/slack.json has its tokens moved to the store the first time it's read, and keeps the rest", () => {
  writeFileSync(SLACK_PATH, JSON.stringify(OLD), { mode: 0o600 });
  const st = slackStatus();
  assert.equal(st.appToken, true);
  assert.equal(st.botToken, true);
  assert.equal(st.problem, undefined);
  assert.ok(keychain.has("slack-app-token") === OLD.appToken && keychain.has("slack-bot-token") === OLD.botToken, "both moved to the store");
  const file = readFileSync(SLACK_PATH, "utf8");
  assert.ok(!has(file, OLD.appToken) && !has(file, OLD.botToken), "and out of the file");
  assert.deepEqual(JSON.parse(file), { users: ["U0123ABCD"], on: true });
  // Read again, the tokens come from the store: nobody has to save them again.
  forgetSlackTriesForTests();
  assert.equal(slackStatus().appToken, true);
});

test("a store that won't keep the tokens leaves the old file exactly as it was, and Slack works as before", () => {
  const text = JSON.stringify(OLD, null, 2);
  writeFileSync(SLACK_PATH, text, { mode: 0o600 });
  keychain.refuses = true;
  const st = slackStatus();
  assert.ok(readFileSync(SLACK_PATH, "utf8") === text, "the file is untouched");
  assert.equal(keychain.items.size, 0);
  assert.equal(st.appToken, true); // (the tokens in the file are still used)
  assert.equal(st.state, "off"); // (not started here: no host)
  assert.match(st.problem ?? "", /still in .*slack\.json.*couldn't be moved to the macOS keychain.*tried again/);
  assert.ok(!has(st.problem!, OLD.appToken) && !has(st.problem!, OLD.botToken), "no token in what's said");
  // A change to the settings keeps the tokens that are still in the file.
  saveSlack({ users: "U0123ABCD, U0999ZZZZ" }, { here: true });
  const after = JSON.parse(readFileSync(SLACK_PATH, "utf8"));
  assert.ok(after.appToken === OLD.appToken && after.botToken === OLD.botToken, "still in the file");
  assert.deepEqual(after.users, ["U0123ABCD", "U0999ZZZZ"]);
  // A new token that can't be kept: nothing changes.
  const before = readFileSync(SLACK_PATH, "utf8");
  assert.throws(() => saveSlack({ botToken: BOT }, { here: true }), (e: Error) => /couldn't be kept in the macOS keychain.*Nothing was changed/.test(e.message) && !has(e.message, BOT));
  assert.ok(readFileSync(SLACK_PATH, "utf8") === before, "the file is untouched");
  // Once the store takes them, they move (when it's next tried).
  keychain.refuses = false;
  forgetSlackTriesForTests();
  assert.equal(slackStatus().problem, undefined);
  assert.ok(!has(readFileSync(SLACK_PATH, "utf8"), OLD.botToken));
});

test("a locked store: turned on, Slack says why it can't connect, and it can still be turned off", () => {
  saveSlack({ appToken: APP, botToken: BOT, users: "U0123ABCD", on: true }, { here: true });
  secrets.forgetSecretCacheForTests();
  keychain.locked = true;
  const st = slackStatus();
  assert.equal(st.state, "error");
  assert.match(st.error ?? "", /can't be read from the macOS keychain: the keychain is locked/);
  assert.equal(saveSlack({ on: false }, { here: false }).on, false);
});

test("every token is known to the redactor: from the store, from an old file, and from one that couldn't be moved", () => {
  const masked = (value: string, kind: string) => {
    const out = redact(`seen in a log: ${value}`);
    return !has(out, value) && out.includes(`[redacted:${kind}]`);
  };
  // Read from the store.
  saveSlack({ appToken: APP, botToken: BOT }, { here: true });
  forgetSecretsForTests();
  secrets.forgetSecretCacheForTests();
  slackStatus();
  assert.ok(masked(APP, "slack-app-token") && masked(BOT, "slack-bot-token"), "store tokens masked");
  // Found in an old file the store wouldn't take.
  saveSlack({ disconnect: true }, { here: true });
  forgetSecretsForTests();
  writeFileSync(SLACK_PATH, JSON.stringify(OLD), { mode: 0o600 });
  keychain.refuses = true;
  slackStatus();
  assert.ok(masked(OLD.appToken, "slack-app-token") && masked(OLD.botToken, "slack-bot-token"), "old-file tokens masked");
});
