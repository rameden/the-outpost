// Thin pins for the connectors (Jira, Google Calendar, Slack, MCP, other model providers, ElevenLabs):
// status and top-level keys as they are today. Nothing here gets out: each is disconnected, or
// turned down before the call it would make, or (Google's link) answers with an address and
// calls no one. The server's Jira, Google, ElevenLabs and providers point nowhere besides
// (tests/helpers/route-server.ts), so a call that did get out would fail, not reach anyone.
import { test } from "node:test";
import { enterSandbox } from "../helpers/sandbox.ts";
import { pins, startRouteServer } from "../helpers/route-server.ts";

const camp = enterSandbox("routes-connectors");
const s = await startRouteServer(camp);

test("Jira: disconnected, a link turned down, and each read asked of it while it isn't linked", async () => {
  await pins(s, [
    ["POST", "/api/jira", { disconnect: true }, 200, ["connected", "displayName", "email", "filter", "siteUrl", "source", "tokenPlace", "tokenStore"]],
    ["POST", "/api/jira", { siteUrl: "", email: "", apiToken: "" }, 400, ["error"]],
    ["POST", "/api/jira", { siteUrl: "https://x.atlassian.net", email: "a@b.co", apiToken: "" }, 400, ["error"]],
    ["GET", "/api/jira/issues", null, 400, ["error"]],
    ["GET", "/api/jira/tickets", null, 400, ["error"]],
    ["GET", "/api/jira/ticket?key=APP-1", null, 400, ["error"]],
    ["GET", "/api/jira/ticket?key=bad", null, 400, ["error"]],
    ["POST", "/api/jira/filter", { jql: "" }, 400, ["error"]],
    ["POST", "/api/jira/crew-write", { on: true }, 200, ["on"]],
    ["POST", "/api/jira/crew-write", { on: false }, 200, ["on"]],
    ["POST", "/api/jira/attach", { key: "bad" }, 400, ["error"]],
    ["POST", "/api/jira/attach", { key: "APP-1" }, 400, ["error"]],
  ]);
});

test("Google Calendar: unlinked, a link begun or turned down, the week and calendars while it isn't linked", async () => {
  await pins(s, [
    ["POST", "/api/gcal", { disconnect: true }, 200, ["broken", "connected", "email", "timeZone", "write"]],
    ["POST", "/api/gcal", { clientId: "nope" }, 400, ["error"]],
    ["POST", "/api/gcal", { clientId: "123-abc.apps.googleusercontent.com", clientSecret: "" }, 400, ["error"]],
    // The address to send you to Google with: made here, nothing asked of Google yet.
    ["POST", "/api/gcal", { clientId: "123-abc.apps.googleusercontent.com", clientSecret: "shh", origin: s.at }, 200, ["url"]],
    ["GET", "/api/gcal/week", null, 400, ["error"]],
    ["GET", "/api/gcal/calendars", null, 200, ["calendars", "picked"]],
    ["POST", "/api/gcal/calendars", { ids: null }, 400, ["error"]],
  ]);
});

test("Slack: disconnected, and tokens or members that aren't Slack's", async () => {
  await pins(s, [
    ["POST", "/api/slack", { disconnect: true }, 200, ["appToken", "bot", "botToken", "channel", "error", "on", "project", "state", "team", "users"]],
    ["POST", "/api/slack", { appToken: "nope" }, 400, ["error"]],
    ["POST", "/api/slack", { botToken: "nope" }, 400, ["error"]],
    ["POST", "/api/slack", { users: ["nope"] }, 400, ["error"]],
  ]);
});

test("MCP: reconnecting a server that isn't in camp/mcp.json", async () => {
  await pins(s, [
    ["POST", "/api/mcp/reconnect", { name: "nope" }, 404, ["error"]],
    ["POST", "/api/mcp/accept", { name: "nope", tools: [{ name: "read_page", hash: "0".repeat(64) }] }, 404, ["error"]],
    ["POST", "/api/mcp/accept", { name: "nope" }, 400, ["error"]], // which tools, each by the hash you were shown
    ["GET", "/api/mcp/changes?name=nope", undefined, 404, ["error"]],
    ["POST", "/api/mcp/reconnect", {}, 404, ["error"]],
    ["POST", "/api/mcp/signin", { name: "nope" }, 404, ["error"]],
    ["POST", "/api/mcp/signout", { name: "nope" }, 404, ["error"]],
  ]);
});

test("MCP: resources and prompts for a crew member with no servers, and a read or a prompt from none", async () => {
  await pins(s, [
    ["GET", "/api/mcp/context?agent=warden", null, 200, ["prompts", "resources"]],
    ["GET", "/api/mcp/context", null, 200, ["prompts", "resources"]],
    ["POST", "/api/mcp/resource", { agent: "warden", server: "nope", uri: "things://readme" }, 400, ["error"]],
    ["POST", "/api/mcp/prompt", { agent: "warden", server: "nope", name: "summarize", args: { topic: "x" } }, 400, ["error"]],
  ]);
});

test("other providers: a key turned down, the local switches, the model guide", async () => {
  await pins(s, [
    ["POST", "/api/providers/connect", { id: "nope" }, 400, ["error"]],
    ["POST", "/api/providers/connect", { id: "openai", key: "short" }, 400, ["error"]],
    // A provider that isn't one is let go of, or approved, without a word.
    ["POST", "/api/providers/disconnect", { id: "nope" }, 200, ["ok"]],
    ["POST", "/api/providers/approve", { id: "nope", on: true }, 200, ["ok"]],
    ["POST", "/api/providers/small", { model: null }, 200, ["ok", "smallModel"]],
    ["POST", "/api/providers/small", { model: "no-such-model" }, 400, ["error"]],
    ["POST", "/api/providers/auto-exclude", {}, 400, ["error"]],
    ["POST", "/api/providers/auto-exclude", { model: "claude-x", on: false }, 200, ["autoExclude", "ok"]],
    // A price: two numbers for another provider's model, or null to take it back.
    ["POST", "/api/providers/price", { model: "groq:", input: 0, output: 0 }, 200, ["modelPrices", "ok"]],
    ["POST", "/api/providers/price", { model: "groq:", input: null }, 200, ["modelPrices", "ok"]],
    ["POST", "/api/providers/price", { model: "groq:kimi" }, 400, ["error"]],
    ["POST", "/api/providers/price", { model: "groq:kimi", input: -1, output: 2 }, 400, ["error"]],
    ["POST", "/api/providers/price", { model: "groq:kimi", input: "", output: 2 }, 400, ["error"]],
    ["POST", "/api/providers/price", { model: "claude-opus-5-5", input: 0, output: 0 }, 400, ["error"]],
    ["POST", "/api/providers/price", { model: "nope:x", input: 0, output: 0 }, 400, ["error"]],
    ["POST", "/api/providers/guide", {}, 200, ["ok", "path"]],
    // Runners: listed off (nothing is looked for), and an unknown one is refused.
    ["GET", "/api/runners", undefined, 200, ["runners"]],
    ["POST", "/api/runners/set", { id: "nope", on: true }, 400, ["error"]],
    ["POST", "/api/runners/set", { id: "copilot", connect: "groq" }, 400, ["error"]],
    ["POST", "/api/runners/set", { id: "copilot", model: "openai:gpt-6", auto: true }, 400, ["error"]],
    ["POST", "/api/runners/set", { id: "copilot", on: false }, 200, ["ok", "runner"]],
    ["POST", "/api/runners/check", { id: "nope" }, 400, ["error"]],
    // A path under /api/providers/ it doesn't know goes on to the last 404.
    ["POST", "/api/providers/nothing", {}, 404, ["error"]],
  ]);
});

test("voice: a key turned down, disconnected, the voice chosen, nothing to read", async () => {
  await pins(s, [
    ["POST", "/api/voice/connect", { key: "short" }, 400, ["error"]],
    ["POST", "/api/voice/disconnect", {}, 200, ["ok", "voice"]],
    ["POST", "/api/voice/voices", {}, 400, ["error"]],
    ["POST", "/api/voice/set", {}, 200, ["ok", "voice"]],
    ["POST", "/api/voice/set", { model: "nope" }, 400, ["error"]],
    ["POST", "/api/voice/set", { voice: "bad id!" }, 400, ["error"]],
    ["POST", "/api/voice/speak", { text: "" }, 400, ["error"]],
    // Under /api/voice/ an unknown path is answered inside the group.
    ["POST", "/api/voice/nothing", {}, 404, ["error"]],
  ]);
});
