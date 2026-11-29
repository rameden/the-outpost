// One real server in the test's own camp, signed in the way the page is, for the tests that pin
// what each route answers (tests/server/route-auth.test.ts, tests/routes-*.test.ts). It's started the way
// tests/server/signals-server.test.ts starts one (startServer, so it goes when the test does) and stopped
// in after(). Nothing it's given reaches past this machine: the model, GitHub, Google Calendar,
// ElevenLabs and other providers all point at a port nothing listens on (or a stand-in), and
// other outposts, new projects and launchd agents at folders in the camp.
//
// Call enterSandbox first, as every test does, and hand its folder here.
import { after } from "node:test";
import assert from "node:assert/strict";
import type { ChildProcess } from "node:child_process";
import { mkdirSync } from "node:fs";
import { createServer } from "node:net";
import { join } from "node:path";
import { REPO } from "./sandbox.ts";
import { startServer } from "./server.ts";

export const NOWHERE = "http://127.0.0.1:9"; // nothing listens there: a call that gets out fails at once
export const GATE = { error: "Missing or wrong camp token" }; // what the key's gate answers

export type Reply = { status: number; type: string; json: any; text: string };
export type Shape = { status: number; keys?: string[] };
export interface RouteServer {
  at: string;
  camp: string;
  token: string;
  child: ChildProcess;
  printed: () => string;
  // A request as the page makes it (with the key), or with another key, or none (null).
  get: (path: string, key?: string | null) => Promise<Reply>;
  post: (path: string, body?: unknown, key?: string | null) => Promise<Reply>;
  send: (method: string, path: string, init?: { body?: string; key?: string | null; headers?: Record<string, string> }) => Promise<Reply>;
}

const freePort = () => new Promise<number>((ok) => {
  const s = createServer();
  s.listen(0, "127.0.0.1", () => { const { port } = s.address() as { port: number }; s.close(() => ok(port)); });
});

// What a reply is pinned by: its status, and the top-level keys of its JSON (sorted), if it has any.
export function shape(r: Reply): Shape {
  return r.json && typeof r.json === "object" && !Array.isArray(r.json) ? { status: r.status, keys: Object.keys(r.json).sort() } : { status: r.status };
}

// A row of a thin pin: the request (a POST's body; a GET has none) and the status and top-level
// keys it's answered with today. Rows run in order, so one can rely on what the one before made.
export type Pin = [method: "GET" | "POST", path: string, body: unknown, status: number, keys?: string[]];
export async function pins(s: RouteServer, rows: Pin[]): Promise<void> {
  for (const [method, path, body, status, keys] of rows) {
    const got = method === "GET" ? await s.get(path) : await s.post(path, body);
    assert.deepEqual(shape(got), keys ? { status, keys } : { status }, `${method} ${path} ${method === "POST" ? JSON.stringify(body) : ""} answered ${got.text.slice(0, 300)}`);
  }
}

export async function startRouteServer(camp: string, env: Record<string, string> = {}): Promise<RouteServer> {
  const port = await freePort();
  for (const dir of ["outposts", "projects", "launch-agents"]) mkdirSync(join(camp, "elsewhere", dir), { recursive: true });
  const child = startServer(camp, {
    ...process.env,
    CAMP_SIGN_IN_LINK: "1", CAMP_PORT: String(port),
    OUTPOST_SECRETS: "file", // a key kept or forgotten is a file in the camp, never your keychain
    CAMP_RUNTIME: "api", ANTHROPIC_API_KEY: "test-key-not-real", ANTHROPIC_BASE_URL: NOWHERE,
    // gh is the stand-in (tests/fixtures/fake-gh.sh), signed in as one account, with no token of yours.
    CAMP_GH: join(REPO, "tests", "fixtures", "fake-gh.sh"), FAKE_GH_STATE: join(camp, "elsewhere", "gh-state"), FAKE_GH_LOG: join(camp, "elsewhere", "gh.log"), FAKE_GH_ACCOUNTS: "tester",
    GH_TOKEN: "", GITHUB_TOKEN: "",
    CLAUDE_CODE_EXECUTABLE: join(camp, "elsewhere", "no-claude-here"),
    GCAL_TEST_BASE: NOWHERE, ELEVENLABS_BASE_URL: NOWHERE, ELEVENLABS_API_KEY: "",
    // Every other provider (src/providers/providers.provider.ts PRESETS) at the same nowhere, with no key from your shell.
    ...Object.fromEntries(["DEEPSEEK", "GEMINI", "GROQ", "OPENAI", "OPENROUTER"].flatMap((p) => [[`PROVIDER_BASE_URL_${p}`, NOWHERE], [`${p}_API_KEY`, ""]])),
    // Jira linked from the environment would be used before the camp's own link: never in a test.
    JIRA_BASE_URL: "", JIRA_EMAIL: "", JIRA_API_TOKEN: "",
    OUTPOSTS_DIR: join(camp, "elsewhere", "outposts"), OUTPOST_PROJECTS_DIR: join(camp, "elsewhere", "projects"), CAMP_LAUNCH_AGENTS: join(camp, "elsewhere", "launch-agents"),
    ...env,
  });
  after(() => { if (child.exitCode === null) child.kill("SIGKILL"); });
  let printed = "";
  child.stderr!.on("data", (d) => (printed += d));
  const code = await new Promise<string>((ok, no) => {
    const giveUp = setTimeout(() => no(new Error(`the camp didn't start:\n${printed}`)), 30_000);
    child.stdout!.on("data", (d) => {
      printed += d;
      const m = printed.match(/\/#k=([0-9a-f]+)/);
      if (m) { clearTimeout(giveUp); ok(m[1]); }
    });
    child.on("exit", () => { clearTimeout(giveUp); no(new Error(`the camp exited before it was up:\n${printed}`)); });
  });
  const at = `http://127.0.0.1:${port}`;
  const login = await fetch(`${at}/api/login`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ code }) });
  const token = ((await login.json()) as { token: string }).token;

  const send: RouteServer["send"] = async (method, path, init = {}) => {
    const key = init.key === undefined ? token : init.key;
    const r = await fetch(`${at}${path}`, {
      method,
      headers: { ...(init.body !== undefined ? { "content-type": "application/json" } : {}), ...(key ? { "x-camp-token": key } : {}), ...init.headers },
      ...(init.body !== undefined ? { body: init.body } : {}),
    });
    const type = r.headers.get("content-type") ?? "";
    // A stream (/events, a terminal's) never ends by itself: its status and type are the answer.
    if (type.startsWith("text/event-stream")) { await r.body?.cancel(); return { status: r.status, type, json: null, text: "" }; }
    const text = type.startsWith("audio/") || type.startsWith("image/") ? "" : await r.text();
    let json: any = null;
    if (type.includes("json")) { try { json = JSON.parse(text); } catch { /* not JSON after all */ } }
    return { status: r.status, type, json, text };
  };
  return {
    at, camp, token, child, printed: () => printed, send,
    get: (path, key) => send("GET", path, { key }),
    post: (path, body = {}, key) => send("POST", path, { body: typeof body === "string" ? body : JSON.stringify(body), key }),
  };
}
