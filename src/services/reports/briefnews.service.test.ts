// AI news in the morning brief: off unless you turn it on, links checked and not repeated, the
// day's news kept when the brief is written again, and a failed search noted rather than fatal.
// With a stand-in for the model: no network, no API.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { enterSandbox } from "../../../tests/helpers/sandbox.ts";

enterSandbox("briefnews");
const N = await import("./briefnews.service.ts");
const B = await import("./brief.service.ts");
const { setDrive, drive } = await import("../outposts/settings.service.ts");
const { rl } = await import("../../tools/tools.tool.ts");
after(() => rl.close());

const noPulls = async () => ({ fetched: new Date().toISOString(), login: "me", pulls: [] });
const read = (news: (since: string, seen: string[]) => Promise<any[]>) => ({ pulls: noPulls, tickets: async () => null, jobs: () => [], notes: () => [], news });

test("parseNews keeps well-formed items with real links, drops repeats and what's been seen", () => {
  const text = `Here you go:\n[
    {"kind":"feature","title":"Prompt caching for tools","url":"https://example.com/caching","says":"Tool definitions can be cached.","why":"Cuts the crew's cost."},
    {"kind":"bogus","title":"A trend","url":"https://example.com/trend/","says":"x","why":"y"},
    {"title":"No link","url":"javascript:alert(1)"},
    {"title":"Seen","url":"https://example.com/old"},
    {"title":"Repeat","url":"https://example.com/caching#again"}
  ]`;
  const items = N.parseNews(text, ["https://example.com/old/"]);
  assert.deepEqual(items.map((i) => i.title), ["Prompt caching for tools", "A trend"]);
  assert.equal(items[1].kind, "news"); // an unknown kind reads as news
  assert.deepEqual(N.parseNews("no json here"), []);
});

test("the prompt names what's already been reported", () => {
  const p = N.newsPrompt({ since: "2026-11-18T00:00:00Z", seen: ["https://example.com/a"] });
  assert.match(p, /2026-11-18/);
  assert.match(p, /https:\/\/example\.com\/a/);
});

test("the news is about the product, Outpost, whatever this outpost is called", async () => {
  const { OUTPOST } = await import("../../config/outpost.ts");
  const was = OUTPOST.name;
  OUTPOST.name = "Acme";
  try {
    const p = N.newsPrompt({ since: "2026-11-18T00:00:00Z", seen: [] });
    assert.match(p, /^Outpost is a multi-agent harness/);
    assert.doesNotMatch(p, /Acme/);
    const item = { kind: "news" as const, title: "T", url: "https://example.com/t", says: "s", why: "w" };
    const text = B.briefText({ ...(await B.writeBrief({ now: new Date(2026, 10, 15, 8, 0), read: read(async () => []) })), news: [item] });
    assert.match(text, /\*\*AI news for Outpost \(1\)\*\*/);
  } finally { OUTPOST.name = was; }
});

test("the brief has no news unless it's turned on", async () => {
  assert.equal(drive().briefNews, false);
  let asked = 0;
  const b = await B.writeBrief({ now: new Date(2026, 10, 16, 8, 0), read: read(async () => { asked++; return []; }) });
  assert.equal(asked, 0);
  assert.equal(b.news, undefined);
});

test("turned on, the brief lists the news, keeps it for the day, and doesn't repeat links", async () => {
  setDrive({ briefNews: true });
  assert.equal(drive().briefNews, true);
  const item = { kind: "practice", title: "Evals for agents", url: "https://example.com/evals", says: "How to grade runs.", why: "The evals/ runner could use it." };
  let asked = 0, seenLast: string[] = [];
  const news = async (_since: string, seen: string[]) => { asked++; seenLast = seen; return [item]; };
  const b = await B.writeBrief({ now: new Date(2026, 10, 17, 8, 0), read: read(news) });
  assert.deepEqual(b.news, [item]);
  assert.match(B.briefText(b), /AI news for Outpost \(1\)[\s\S]*\[Evals for agents\]\(https:\/\/example\.com\/evals\)/);

  await B.writeBrief({ now: new Date(2026, 10, 17, 9, 0), read: read(news) }); // the same day: no second search
  assert.equal(asked, 1);

  await B.writeBrief({ now: new Date(2026, 10, 18, 8, 0), read: read(news) }); // the next day: yesterday's links are passed as seen
  assert.equal(asked, 2);
  assert.ok(seenLast.includes("https://example.com/evals"));
});

test("a failed search is a note on the brief, not a failed brief", async () => {
  const b = await B.writeBrief({ now: new Date(2026, 10, 19, 8, 0), read: read(async () => { throw new Error("search is down"); }) });
  assert.equal(b.news, undefined);
  assert.ok(b.notes.some((n) => /AI news couldn't be gathered: search is down/.test(n)));
  setDrive({ briefNews: false });
  assert.equal(drive().briefNews, false);
});

// ---------- What the morning brief may say away from the outpost ----------
test("the morning brief says on its event what a phone may be sent: all of it, or only the counts while a project is marked confidential", async () => {
  const { onEvent } = await import("../run/events.service.ts");
  const { addProject, updateProject } = await import("../projects/conversations.service.ts");
  setDrive({ ...drive(), briefNews: false });
  const pulls = async () => ({ fetched: new Date().toISOString(), login: "me", pulls: [{ number: 7, title: "Payroll export", url: "https://example.com/pull/7", repo: "acme/books", link: "", branch: "payroll", head: "abc", state: "OPEN", draft: false, created: new Date().toISOString(),
    review: null, conflicts: false, failing: [], pending: 1, said: [], unresolved: 0, earlier: 0, heard: [], rounds: 0, mark: "" }] });
  const announced = async (now: Date) => {
    const seen: any[] = [];
    const off = onEvent((e) => { if (e.type === "job" && e.name === "morning-brief") seen.push(e); });
    try { await B.writeBrief({ now, announce: true, read: { ...read(async () => []), pulls: pulls as any } }); } finally { off(); }
    return seen[0];
  };
  const open = await announced(new Date(2026, 10, 20, 8, 0));
  assert.equal(open.away, true, "no project is confidential: the brief may go as it is");
  const sealed = addProject("Sealed books");
  assert.ok(updateProject(sealed.id, { settings: { web: "off" } }));
  const kept = await announced(new Date(2026, 10, 21, 8, 0));
  assert.equal(typeof kept.away, "string");
  assert.match(kept.away, /waiting on you/, "the counts");
  assert.match(kept.away, /A project here is marked confidential, so the brief itself stays in /);
  assert.equal(kept.away.includes("Payroll") || kept.away.includes("example.com"), false, "and none of its lines");
  assert.match(kept.text, /Payroll export/, "the page's own copy is whole");
});

test("the search is asked with thinking off, and once more with room for it by a model that won't take that", async () => {
  const { startFakeApi } = await import("../../../tests/helpers/fake-api.ts");
  const { THINKING_ROOM } = await import("../../providers/small.provider.ts");
  const was = { url: process.env.ANTHROPIC_BASE_URL, key: process.env.ANTHROPIC_API_KEY, runtime: process.env.CAMP_RUNTIME };
  let takesIt = true;
  const api = await startFakeApi((b) => (b.thinking && !takesIt ? { status: 400, message: "thinking.type: disabled isn't supported on this model" } : { whole: true, text: "[]" }));
  Object.assign(process.env, { ANTHROPIC_BASE_URL: api.url, ANTHROPIC_API_KEY: "test-key", CAMP_RUNTIME: "api" });
  try {
    assert.equal(await N.askWithWeb("Anything new?"), "[]");
    assert.deepEqual(api.seen.map((s) => [s.body.max_tokens, s.body.thinking]), [[3000, { type: "disabled" }]]);
    takesIt = false; api.seen.length = 0;
    assert.equal(await N.askWithWeb("Anything new?"), "[]");
    assert.deepEqual(api.seen.map((s) => [s.body.max_tokens, s.body.thinking]), [[3000, { type: "disabled" }], [3000 + THINKING_ROOM, undefined]]);
  } finally {
    for (const [k, v] of [["ANTHROPIC_BASE_URL", was.url], ["ANTHROPIC_API_KEY", was.key], ["CAMP_RUNTIME", was.runtime]] as const) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
    await api.close();
  }
});
