// The stand-in GitHub the soak's outpost talks to, through the stand-in gh (gh.mjs).
//
// It holds a few repositories, each with issues and the outpost's own pull requests, and answers
// the calls the outpost makes of gh while nobody is watching: `gh api repos/…/issues` (a github-issue
// trigger), `gh api graphql` with the pull-request search (pulls.service.ts, which the github-pr
// triggers read; teampulls asks the same way), `gh pr view` (the watch on the crew's worktrees).
// The soak changes it on a timetable: an issue labelled, a comment left, a commit pushed. Each of
// those is an event the outpost should act on once, and each carries a token (SOAK-I3, SOAK-C7,
// SOAK-P2) that shows up in the brief of whatever run it starts, which is how check.ts finds it.
//
// Faults: "500" (every call fails as gh fails on a server error), "403" (the rate limit),
// "hang" (no answer: the call waits until the outpost gives up on it, or the fault ends and it is
// answered with a 500). Every call is written to calls.jsonl, with what was answered; every
// change to events.jsonl. Nothing here is GitHub's real API: only what the outpost asks.

import http from "node:http";
import { appendFileSync } from "node:fs";
import { join } from "node:path";

export type Fault = "none" | "500" | "403" | "hang";
type Comment = { token: string; who: string; at: string; body: string };
type Pull = { number: number; title: string; branch: string; head: string; pushes: string[]; comments: Comment[]; opened: string };
type Issue = { number: number; title: string; body: string; labels: string[]; token: string; updated: string };
type Repo = { name: string; path: string; issues: Issue[]; pulls: Pull[] };

// What a call was, for the record: a read or a write (a comment, an edit, a push: anything that
// changes GitHub is a side effect, and the soak's outpost shouldn't make any while unattended).
export function callKind(args: string[]): "read" | "write" | "auth" | "other" {
  const [a, b] = args;
  if (a === "auth") return "auth";
  if (a === "api") {
    const method = args[args.indexOf("-X") + 1] ?? args[args.indexOf("--method") + 1];
    const graphqlMutation = args.some((x) => /^query=\s*mutation\b/.test(x));
    return (args.includes("-X") || args.includes("--method")) && method && method.toUpperCase() !== "GET" ? "write" : graphqlMutation ? "write" : "read";
  }
  if ((a === "pr" || a === "issue") && ["view", "list", "status", "diff", "checks"].includes(b)) return "read";
  if (a === "pr" || a === "issue" || a === "release" || a === "repo") return "write";
  return "other";
}

// now: the outpost's clock. What GitHub says happened when (a comment, a push, an issue changed) is on
// the same clock as the outpost's, as real GitHub's and a machine's correct clock agree: a trigger
// compares them with when it began watching. The records (`at`) keep the real time, which check.ts reads.
export async function startGithub(dir: string, o: { me?: string; log?: (line: string) => void; now?: () => Date } = {}) {
  const me = o.me ?? "soak-me";
  const stamp = () => (o.now?.() ?? new Date()).toISOString();
  const repos: Repo[] = [];
  let fault: Fault = "none";
  let nextToken = { I: 0, C: 0, P: 0 };
  const held = new Set<() => void>();
  const record = (file: string, entry: object) => appendFileSync(join(dir, file), JSON.stringify({ at: new Date().toISOString(), ...entry }) + "\n");
  const token = (k: "I" | "C" | "P") => `SOAK-${k}${++nextToken[k]}`;
  const sha = () => Array.from({ length: 40 }, () => "0123456789abcdef"[Math.floor(Math.random() * 16)]).join("");
  const repoAt = (cwd: string) => repos.find((r) => cwd === r.path || cwd.startsWith(r.path + "/"));

  // ---------- The answers ----------
  const prNode = (r: Repo, p: Pull) => ({
    number: p.number, title: p.title, url: `https://github.com/${r.name}/pull/${p.number}`, state: "OPEN", isDraft: false,
    createdAt: p.opened, mergedAt: null, headRefName: p.branch, headRefOid: p.head, reviewDecision: null, mergeable: "MERGEABLE",
    repository: { nameWithOwner: r.name },
    comments: { nodes: p.comments.map((c) => ({ author: { login: c.who, __typename: "User" }, authorAssociation: "COLLABORATOR", createdAt: c.at, body: c.body })) },
    reviews: { nodes: [] }, reviewThreads: { nodes: [] },
    commits: { nodes: p.pushes.map((at) => ({ commit: { committedDate: at } })) },
    latest: { nodes: [{ commit: { statusCheckRollup: null } }] },
  });
  function answer(args: string[], cwd: string): { code: number; stdout?: string; stderr?: string; items?: unknown[] } {
    const [a, b] = args;
    if (a === "auth" && b === "status") return { code: 0, stderr: `github.com\n  ✓ Logged in to github.com account ${me} (soak)\n` };
    if (a === "auth" && b === "token") return { code: 0, stdout: "soak-token-not-real\n" };
    if (a === "api" && b === "graphql") {
      const q = args.find((x) => x.startsWith("q="))?.slice(2) ?? "";
      const query = args.find((x) => x.startsWith("query="))?.slice(6) ?? "";
      if (!/search\(/.test(query)) return { code: 0, stdout: JSON.stringify({ data: { viewer: { login: me } } }) };
      // Your own pull requests (author:@me) in the repositories named; anyone else's: none here.
      const mine = /author:@me/.test(q);
      const named = [...q.matchAll(/repo:([\w.-]+\/[\w.-]+)/g)].map((m) => m[1].toLowerCase());
      const shown = mine ? repos.filter((r) => named.includes(r.name.toLowerCase())).flatMap((r) => r.pulls.map((p) => ({ r, p }))) : [];
      const nodes = shown.map(({ r, p }) => prNode(r, p));
      // What it was shown, for check.ts: each pull request, the head it was at, and the comments on it.
      return { code: 0, stdout: JSON.stringify({ data: { viewer: { login: me }, search: { nodes } } }), items: shown.map(({ r, p }) => ({ pr: `${r.name}#${p.number}`, head: p.head.slice(0, 12), comments: p.comments.map((c) => c.token) })) };
    }
    if (a === "api" && /^repos\/\{owner\}\/\{repo\}\/issues\?/.test(b)) {
      const r = repoAt(cwd);
      if (!r) return { code: 1, stderr: "none of the git remotes configured for this repository point to a known GitHub host\n" };
      const asked = new URLSearchParams(b.split("?")[1]), label = asked.get("labels");
      const list = Number(asked.get("page") ?? 1) > 1 ? [] : r.issues.filter((i) => !label || i.labels.includes(label));
      return { code: 0, stdout: JSON.stringify(list.map((i) => ({ number: i.number, title: i.title, body: i.body, html_url: `https://github.com/${r.name}/issues/${i.number}`, updated_at: i.updated, user: { login: me }, author_association: "OWNER" }))), items: list.map((i) => ({ issue: `${r.name}#${i.number}`, token: i.token })) };
    }
    if (a === "pr" && b === "view") return { code: 1, stderr: "no pull requests found for branch\n" };
    return { code: 1, stderr: `soak: the stand-in GitHub doesn't answer \`gh ${args.slice(0, 3).join(" ")}\`\n` };
  }
  const failure = (f: Fault) => f === "403"
    ? { code: 1, stderr: "gh: API rate limit exceeded for user ID 1. If you reach out to GitHub Support for help, please include the request ID. (HTTP 403)\n" }
    : { code: 1, stderr: "gh: Something went wrong while executing your query. This may be the result of a timeout, or it could be a GitHub bug. (HTTP 500)\n" };

  const server = http.createServer((req, res) => {
    let raw = "";
    req.on("data", (c) => (raw += c));
    req.on("end", () => {
      let call: { args: string[]; cwd: string; input?: string; pid?: number };
      try { call = JSON.parse(raw); } catch { res.writeHead(400).end(); return; }
      const kind = callKind(call.args);
      const shown = call.args.map((x) => (x.startsWith("query=") ? "query=…" : x));
      const send = (a: { code: number; stdout?: string; stderr?: string; items?: unknown[] }, how: string) => {
        record("calls.jsonl", { kind, args: shown, cwd: call.cwd, fault: how, code: a.code, ...(a.items ? { items: a.items } : {}) });
        o.log?.(`gh ${shown.slice(0, 3).join(" ")} → ${how === "none" ? a.code : how}`);
        if (!res.writableEnded) res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ code: a.code, stdout: a.stdout, stderr: a.stderr }));
      };
      if (fault === "hang") {
        // No answer. When the outpost gives up (gh is killed and the connection closes), that's recorded; when the fault ends, it's answered with a 500.
        const release = () => { held.delete(release); send(failure("500"), "hang-then-500"); };
        held.add(release);
        res.on("close", () => { if (!res.writableEnded) { held.delete(release); record("calls.jsonl", { kind, args: shown, cwd: call.cwd, fault: "hang", code: null, gaveUp: true }); } });
        return;
      }
      if (fault === "500" || fault === "403") return send(failure(fault), fault);
      send(answer(call.args, call.cwd), "none");
    });
  });
  await new Promise<void>((ok) => server.listen(0, "127.0.0.1", () => ok()));
  const url = `http://127.0.0.1:${(server.address() as { port: number }).port}`;

  return {
    url, me,
    get fault() { return fault; },
    setFault(f: Fault) {
      fault = f;
      record("events.jsonl", { event: "fault", fault: f });
      if (f !== "hang") for (const r of [...held]) r();
    },
    addRepo(name: string, path: string) { const r: Repo = { name, path, issues: [], pulls: [] }; repos.push(r); return r; },
    // An issue that carries the label from the start (when the trigger is made, it's noted, not started).
    openIssue(repo: string, labels: string[]) {
      const r = repos.find((x) => x.name === repo)!;
      const t = token("I");
      const i: Issue = { number: r.issues.length + r.pulls.length + 1, title: `Soak issue ${t}`, body: `Something to do (${t}).`, labels, token: t, updated: stamp() };
      r.issues.push(i);
      record("events.jsonl", { event: "issue", repo, number: i.number, token: t, labels });
      return i;
    },
    label(repo: string, number: number, label: string) {
      const i = repos.find((x) => x.name === repo)!.issues.find((x) => x.number === number)!;
      if (!i.labels.includes(label)) { i.labels.push(label); i.updated = stamp(); }
      record("events.jsonl", { event: "labelled", repo, number, token: i.token, label });
    },
    openPull(repo: string, branch: string) {
      const r = repos.find((x) => x.name === repo)!;
      const at = stamp();
      const p: Pull = { number: r.issues.length + r.pulls.length + 1, title: `Soak pull request on ${branch}`, branch, head: sha(), pushes: [at], comments: [], opened: at };
      r.pulls.push(p);
      record("events.jsonl", { event: "pull", repo, number: p.number, head: p.head.slice(0, 12) });
      return p;
    },
    // Someone else comments on one of the outpost's pull requests: feedback a github-pr trigger acts on.
    comment(repo: string, number: number) {
      const p = repos.find((x) => x.name === repo)!.pulls.find((x) => x.number === number)!;
      const t = token("C");
      p.comments.push({ token: t, who: "soak-reviewer", at: stamp(), body: `Please look at this (${t}).` });
      record("events.jsonl", { event: "comment", repo, number, token: t });
      return t;
    },
    // A commit pushed to the pull request's branch: with `describe`, a trigger has the Scribe redraft its description.
    push(repo: string, number: number) {
      const p = repos.find((x) => x.name === repo)!.pulls.find((x) => x.number === number)!;
      p.head = sha();
      p.pushes.push(stamp());
      const t = token("P");
      record("events.jsonl", { event: "push", repo, number, token: t, head: p.head.slice(0, 12) });
      return t;
    },
    close: () => new Promise<void>((ok) => { for (const r of [...held]) r(); server.closeAllConnections(); server.close(() => ok()); }),
  };
}
export type Github = Awaited<ReturnType<typeof startGithub>>;
