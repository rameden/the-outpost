import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { SLACK_BOT_EVENTS, SLACK_BOT_SCOPES, slackAppLink, slackAppName, slackManifest, slackManifestText } from "./slackmanifest.ts";

test("the manifest is the app the gateway needs: Socket Mode, a bot that can be written to, its scopes and events", () => {
  const m = slackManifest("Meltwater");
  assert.equal(m.display_information.name, "Meltwater");
  assert.equal(m.features.bot_user.display_name, "Meltwater");
  assert.equal(m.settings.socket_mode_enabled, true);
  assert.equal(m.features.app_home.messages_tab_enabled, true);
  assert.equal(m.features.app_home.messages_tab_read_only_enabled, false);
  assert.deepEqual(m.oauth_config.scopes.bot, [...SLACK_BOT_SCOPES]);
  assert.deepEqual(m.settings.event_subscriptions.bot_events, [...SLACK_BOT_EVENTS]);
  // Nothing that would have Slack call this machine, and no scopes for acting as a person.
  assert.equal("request_url" in m.settings.event_subscriptions, false);
  assert.equal("user" in m.oauth_config.scopes, false);
  assert.equal("redirect_urls" in m.oauth_config, false);
});

test("every event it's sent has the scope Slack wants for it, and it can post", () => {
  const needs: Record<string, string> = { app_mention: "app_mentions:read", "message.channels": "channels:history", "message.groups": "groups:history", "message.im": "im:history" };
  for (const ev of SLACK_BOT_EVENTS) assert.ok((SLACK_BOT_SCOPES as readonly string[]).includes(needs[ev]), ev);
  assert.ok((SLACK_BOT_SCOPES as readonly string[]).includes("chat:write"));
});

test("the gateway calls nothing the manifest's scopes don't cover", () => {
  // auth.test and apps.connections.open need no scope of the bot's; chat.postMessage is chat:write.
  const src = readFileSync(new URL("../services/integrations/slack.service.ts", import.meta.url), "utf8");
  const called = [...src.matchAll(/this\.call\("([a-zA-Z.]+)"/g)].map((m) => m[1]).sort();
  assert.deepEqual([...new Set(called)], ["apps.connections.open", "auth.test", "chat.postMessage"]);
});

test("an outpost's name becomes a name Slack takes", () => {
  assert.equal(slackAppName("  Tosche   Station "), "Tosche Station");
  assert.equal(slackAppName("Mae's <b>camp</b> 🏕"), "Mae's b camp b");
  assert.equal(slackAppName(""), "Outpost");
  assert.equal(slackAppName("🏕"), "Outpost");
  assert.equal(slackAppName("x".repeat(80)).length, 35);
  assert.equal(slackAppName(`${"x".repeat(34)} y`), "x".repeat(34));
});

test("the link is Slack's new-app page carrying the same manifest, and the text is that manifest to paste", () => {
  const link = new URL(slackAppLink("Tosche Station & co"));
  assert.equal(link.origin + link.pathname, "https://api.slack.com/apps");
  assert.equal(link.searchParams.get("new_app"), "1");
  assert.deepEqual(JSON.parse(link.searchParams.get("manifest_json")!), slackManifest("Tosche Station & co"));
  assert.deepEqual(JSON.parse(slackManifestText("Tosche Station & co")), slackManifest("Tosche Station & co"));
});
