// Connectors: Jira, Linear, Figma, the calendar, Slack and MCP servers, as tiles, the way the plans and keys are on
// Models and the linked folders on their page (settings/FoldersPage.tsx): a tile says how one stands, and pressing it
// opens its card under its group, one at a time across both groups.
// A linked folder's own commands (LinkCommands) are edited on that page and on a project's folders too; they
// share this file so the panel stays in the page's main chunk, as it always was, rather than moving
// into Settings' lazily loaded one with Jira's, the calendar's and Slack's linking.

import { useEffect, useState } from "react";
import { JiraConnection } from "../components/JiraConnection.tsx";
import { linked, type Standing } from "../components/linked.ts";
import { LinearConnection } from "../components/LinearConnection.tsx";
import { FigmaConnection } from "../components/FigmaConnection.tsx";
import { CalendarConnection } from "../components/Calendar.tsx";
import { SlackConnection, slackStanding } from "../components/Slack.tsx";
import { api, errorText } from "../services/api.service.ts";
import { cx } from "../utils/format.ts";
import { Banner, Button, Disclosure, EmptyState, Input, ProviderCard, ProviderTiles, type ProviderTileItem, Select, SettingsActions, SettingsNote, SettingsSub, Tag, TagList, TextArea, Toggle } from "../parts/parts.tsx";
import type { CampState, Link } from "../types/camp.ts";
import { ask } from "../components/Confirm.tsx";
import { complain } from "../components/StatusLine.tsx";
import { ToolChangesDialog } from "./ToolChanges.tsx";

import { w, a as an } from "../utils/words.ts";
import { serverTile } from "../settings/sections.ts";
import type { Panel } from "./types.ts";

// Commands the camp runs by itself in a linked folder: checks after a quest changes files there,
// or setup in each new worktree it creates for it.
const COMMANDS = {
  verify: { title: "Checks after changes", noun: "checks", example: "npm run typecheck",
    get hint() { return `Commands the ${w("camp")} runs by itself after ${an("quest")} changes files here, one per line. Results go into the ${w("quest")}'s report.`; } },
  setup: { title: "Setup for new worktrees", noun: "setup", example: "npm ci",
    get hint() { return `Commands the ${w("camp")} runs once in each new worktree it makes for this repository, before the ${w("crew")} starts there, one per line. They run without the sandbox, since installs need the network. In a scheduled job or a trigger, with nobody here, they run inside it: an install that needs a host you haven't allowed fails there, and on a machine with no sandbox they aren't run.`; } },
} as const;
// A fold that opens by itself when what it holds asks for it (open), as a details element did: it's drawn
// again when that changes, so it follows, and in between it stays as you left it.
function Fold({ open, summary, children }: { open: boolean; summary: string; children: React.ReactNode }) {
  return <div className="checks-edit"><Disclosure key={String(open)} defaultOpen={open} summary={summary}>{children}</Disclosure></div>;
}

export function LinkCommands({ link, kind, refresh, open }: { link: Link; kind: keyof typeof COMMANDS; refresh: () => void; open?: boolean }) {
  const list = link[kind] ?? [];
  const saved = list.join("\n");
  const [text, setText] = useState(saved);
  useEffect(() => setText(saved), [saved]);
  const c = COMMANDS[kind];
  async function save() {
    try { await api(`/api/links/${kind}`, { name: link.name, commands: text.split("\n") }); refresh(); } catch (e) { complain(errorText(e)); }
  }
  return (
    <Fold open={open ?? !!list.length} summary={`${c.title}${list.length ? ` (${list.length})` : ""}`}>
      <div className="meta">{c.hint} For example <code>{c.example}</code>.</div>
      <TextArea spellCheck={false} aria-label={`${c.title} for ${link.name}`} value={text} onChange={(ev) => setText(ev.target.value)} />
      <div><Button small variant="primary" disabled={text.trim() === saved} onClick={save}>Save {c.noun}</Button></div>
    </Fold>
  );
}

// Hooks: commands the camp runs on the crew's tool calls in this folder, before or after a tool runs, after
// an edit, when a crew member is done, and before a long run is compacted (src/services/run/hooks.service.ts).
// Saved on this machine only, like the commands above. The camp's own hooks, for every conversation
// (CampHooks, on Settings → Approvals), are edited with the same rows.
type Hook = NonNullable<Link["hooks"]>[number];
type HookEventChoice = { id: Hook["event"]; label: string };
const HOOK_EVENTS: HookEventChoice[] = [
  { id: "PreToolUse", label: "Before a tool runs" },
  { id: "PostToolUse", label: "After a tool runs" },
  { id: "PostEdit", label: "After an edit" },
  { id: "Stop", label: "When it's done" },
  { id: "PreCompact", label: "Before compacting (API runtime only)" },
];
const CAMP_HOOK_EVENTS: HookEventChoice[] = [
  { id: "SessionStart", label: "When a conversation starts" },
  { id: "UserPromptSubmit", label: "When you send a message" },
];
const forTools = (e: Hook["event"]) => e === "PreToolUse" || e === "PostToolUse" || e === "PostEdit";
const sameHooks = (a: Hook[], b: Hook[]) => JSON.stringify(a.map(({ event, matcher, command }) => [event, matcher ?? "", command.trim()])) === JSON.stringify(b.map(({ event, matcher, command }) => [event, matcher ?? "", command.trim()]));

// The rows of a list of hooks: when each runs, the tools it's for (where that means anything), its
// command; and Add and Save. onSave gets the rows with a command, tidied.
export function HookRows({ saved, events, onSave }: { saved: Hook[]; events: HookEventChoice[]; onSave: (hooks: Hook[]) => void }) {
  const [rows, setRows] = useState<Hook[]>(saved);
  const key = JSON.stringify(saved);
  useEffect(() => setRows(JSON.parse(key) as Hook[]), [key]);
  const set = (i: number, change: Partial<Hook>) => setRows((r) => r.map((h, j) => (j === i ? { ...h, ...change } : h)));
  const kept = rows.filter((h) => h.command.trim());
  const tools = events.some((e) => forTools(e.id));
  return (
    <>
      {rows.map((h, i) => (
        <div className={cx("hook-row", !tools && "no-tools")} key={i}>
          <Select aria-label={`When hook ${i + 1} runs`} value={h.event} onChange={(ev) => set(i, { event: ev.target.value as Hook["event"] })}>
            {events.map((e) => <option key={e.id} value={e.id}>{e.label}</option>)}
          </Select>
          {tools && <Input aria-label={`Tools hook ${i + 1} is for`} placeholder={forTools(h.event) ? "every tool" : "no tool"} disabled={!forTools(h.event)} spellCheck={false} value={forTools(h.event) ? h.matcher ?? "" : ""} onChange={(ev) => set(i, { matcher: ev.target.value })} />}
          <Input aria-label={`Command of hook ${i + 1}`} placeholder="command" spellCheck={false} value={h.command} onChange={(ev) => set(i, { command: ev.target.value })} />
          <Button small variant="quiet" aria-label={`Remove hook ${i + 1}`} onClick={() => setRows((r) => r.filter((_, j) => j !== i))}>Remove</Button>
        </div>
      ))}
      <div className="hook-actions">
        <Button small icon="plus" onClick={() => setRows((r) => [...r, { event: events.find((e) => e.id === "PostEdit")?.id ?? events[0].id, command: "" }])}>Add hook</Button>
        <Button small variant="primary" disabled={sameHooks(kept, saved)} onClick={() => onSave(kept.map((h) => ({ ...h, command: h.command.trim(), matcher: (forTools(h.event) && h.matcher?.trim()) || undefined })))}>Save hooks</Button>
      </div>
    </>
  );
}

export function LinkHooks({ link, refresh, open }: { link: Link; refresh: () => void; open?: boolean }) {
  const saved = link.hooks ?? [];
  async function save(hooks: Hook[]) {
    try { await api("/api/links/hooks", { name: link.name, hooks }); refresh(); } catch (e) { complain(errorText(e)); }
  }
  return (
    <>
    <LinkLsp link={link} refresh={refresh} />
    {link.repoHooks && <RepoHooksTrust link={link} repo={link.repoHooks} refresh={refresh} open={open} />}
    {link.claudeHooks && <RepoHooksTrust link={link} repo={link.claudeHooks} from="claude" refresh={refresh} open={open} />}
    <Fold open={open ?? !!saved.length} summary={`Hooks on the ${w("crew")}'s tool calls${saved.length ? ` (${saved.length})` : ""}`}>
      <div className="meta">
        Commands the {w("camp")} runs by itself when the {w("crew")} works in this folder: before a tool runs (exit 2 blocks it, and what it prints to stderr is why), after write_file or edit_file changes a file (what it prints goes back to the {w("crew")}; a formatter that changes the file is noticed), or when a {w("crew")} member is done with changes here (it runs with the checks: exit 2 sends them back to fix what it says).
        Before a long run's conversation is made smaller, what a hook prints (or gives as additionalContext) goes to the summary as something to keep; that's on the API runtime only, since Claude Code compacts on its own.
        They get the call as JSON on stdin, as Claude Code's hooks do. Tools are matched by name, for example <code>bash</code> or <code>write_file|edit_file</code>; leave it empty for every tool.
        For example <code>npx prettier --write "$OUTPOST_FILES"</code> after an edit.
      </div>
      <HookRows saved={saved} events={HOOK_EVENTS} onSave={save} />
    </Fold>
    </>
  );
}

// The camp's own hooks, for every conversation: when one starts, and when you send a message (before
// it's queued). Added or changed on this machine only; from elsewhere they can be taken away.
export function CampHooks({ hooks = [], refresh, away }: { hooks?: Hook[]; refresh: () => void; away?: boolean }) {
  async function save(next: Hook[]) {
    try { await api("/api/camp-hooks", { hooks: next }); refresh(); } catch (e) { complain(errorText(e)); }
  }
  return (
    <div className="checks-edit">
      <HookRows saved={hooks} events={CAMP_HOOK_EVENTS} onSave={save} />
      {away && <div className="meta" role="note">Hooks are added or changed only on the {w("camp")}'s own machine. From here you can take them away.</div>}
    </div>
  );
}

// The folder's language servers (src/services/code/lsp.service.ts): errors after an edit, navigation by type; on
// by default only for a TypeScript folder with TypeScript 5 or 6 of its own (lspDecide), and the folder's own
// setting wins; they run in the sandbox, or without it only if you say so. Turned on on this machine only.
export function LinkLsp({ link, refresh }: { link: Link; refresh: () => void }) {
  const [busy, setBusy] = useState(false);
  const found = link.lspFound;
  const on = link.lsp ? !!link.lsp.on : !!found?.onByDefault;
  async function save(next: { on: boolean; withoutSandbox?: boolean }) {
    setBusy(true);
    try { await api("/api/links/lsp", { name: link.name, ...next }); refresh(); } catch (e) { complain(errorText(e)); }
    finally { setBusy(false); }
  }
  const servers = found ? [found.typescript && `TypeScript: ${found.typescript}`, found.python && `Python: ${found.python}`, found.go && `Go: ${found.go}`, found.rust && `Rust: ${found.rust}`].filter(Boolean) : [];
  return (
    <Fold open={on} summary={`Language servers${on ? " (on)" : ""}`}>
      <div className="meta">
        After write_file or edit_file changes a TypeScript, JavaScript, Python, Go or Rust file here, the folder's language server is asked for errors, and the {w("crew")} is told of new ones in that file and the files that import it (it waits at most 1.5 seconds). With them on, find_references follows types rather than names, symbols shows types, and the Warden can ask for a file's errors. The {w("camp")} only uses servers it finds in the folder (node_modules/.bin, .venv/bin), on your PATH or in Go's and Cargo's bin folders, and never downloads one: typescript-language-server, pyright or pylsp, gopls, and rust-analyzer (with build scripts and proc macros off).
        They run the project's own code (tsconfig plugins, the Python environment), so they run inside the sandbox, unable to change the folder or reach the network.
        They're on by default for a TypeScript folder (a tsconfig.json at its root) whose own node_modules has TypeScript 5 or 6, and off for every other folder until you turn them on; once you set this here, your choice holds. A server starts only when a run works in the folder and stops after a while unused; each can take 0.5 to 1.5 GB of memory.
      </div>
      {!link.lsp && <div className="meta">{found?.onByDefault ? "On by default here (TypeScript with TypeScript 5 or 6 of its own)." : "Off by default here."}</div>}
      {found && <div className="meta">{servers.length ? `Found here: ${servers.join(", ")}.` : "None found here yet."}</div>}
      <Toggle kind="switch" label="Check edits here for errors" checked={on} disabled={busy} onChange={(ev) => save({ on: ev.target.checked, withoutSandbox: !!link.lsp?.withoutSandbox })} />
      {on && found && !found.sandbox && (
        <Toggle label="Run them without the sandbox (this machine has none, so they don't run otherwise)" checked={!!link.lsp?.withoutSandbox} disabled={busy}
          onChange={(ev) => save({ on: true, withoutSandbox: ev.target.checked })} />
      )}
    </Fold>
  );
}

// The hooks a repository declares in its own .outpost/hooks.json: off until you trust the file as it
// is now (its sha256), and off again once it changes. Trusting is done on this machine only.
// from "claude": the Claude Code hooks in its .claude/settings.json and settings.local.json instead,
// as the camp's hooks they translate to (claudehooks.service.ts), with what was left out and why.
// They're opt-in, so the prompt opens by itself only once they've changed.
type RepoHooks = NonNullable<Link["repoHooks"]> & { skipped?: string[] };
const REPO_STATE: Record<RepoHooks["state"], string> = { untrusted: "not trusted", trusted: "trusted", changed: "changed since you trusted it", unreadable: "can't be used" };
export function RepoHooksTrust({ link, repo, from, refresh, open }: { link: Link; repo: RepoHooks; from?: "claude"; refresh: () => void; open?: boolean }) {
  const [busy, setBusy] = useState(false);
  const needs = repo.state === "untrusted" || repo.state === "changed";
  const claude = from === "claude";
  const trusted = claude ? link.trustedClaudeHooks : link.trustedHooks;
  async function trust(sha256: string | null) {
    setBusy(true);
    try { await api("/api/links/hooks/trust", { name: link.name, sha256, ...(claude ? { from } : {}) }); refresh(); } catch (e) { complain(errorText(e)); }
    finally { setBusy(false); }
  }
  const label = (e: Hook["event"]) => HOOK_EVENTS.find((x) => x.id === e)?.label ?? e;
  return (
    <Fold open={(claude ? repo.state === "changed" : needs) || (open ?? false)}
      summary={`${claude ? "Claude Code hooks in the repository's .claude/settings.json" : "Hooks in the repository's .outpost/hooks.json"} (${REPO_STATE[repo.state]})`}>
      <div className="meta">
        {claude && <>Claude Code doesn't run these here. The {w("camp")} can run them as its own hooks instead: PreToolUse, Stop and PreCompact as they are, PostToolUse on Edit, Write or MultiEdit after edits, with Claude Code's tool names as the {w("camp")}'s (Bash is bash, Edit is edit_file). Settings.local.json counts too. Only the hooks are pinned, so the permissions Claude Code writes there don't turn them off.{" "}</>}
        {repo.state === "untrusted" && <>This repository declares hooks of its own. They're off until you trust the file as it is now. Then they run by themselves on the {w("crew")}'s tool calls here, always inside the sandbox (never on a machine without one), and they turn off again if the file changes (another branch, someone's edit).</>}
        {repo.state === "changed" && <>The file has changed since you trusted it, so its hooks are off. Look at what it says now, and trust it again to turn them back on.</>}
        {repo.state === "trusted" && <>They run by themselves on the {w("crew")}'s tool calls here, inside the sandbox, as long as the file stays as it is.</>}
        {repo.state === "unreadable" && <>Its hooks are off: {repo.why}.</>}
        {" "}It's read from the folder you linked, never from a worktree the {w("crew")} is working in.
      </div>
      {!!repo.hooks.length && (
        <ul className="repo-hooks-list">
          {repo.hooks.map((h, i) => (
            <li key={i}><span className="meta">{label(h.event)}{h.matcher ? ` · ${h.matcher}` : ""}{h.timeout ? ` · ${h.timeout}s` : ""}</span> <code>{h.command}</code></li>
          ))}
        </ul>
      )}
      {!!repo.skipped?.length && (
        <>
          <div className="meta">Left out, since the {w("camp")} has nothing they translate to:</div>
          <ul className="repo-hooks-list">{repo.skipped.map((t, i) => <li key={i} className="meta">{t}</li>)}</ul>
        </>
      )}
      {!claude && repo.dropped > 0 && <div className="meta">{repo.dropped} {repo.dropped === 1 ? "entry isn't a hook" : "entries aren't hooks"} the {w("camp")} knows, and {repo.dropped === 1 ? "is" : "are"} left out.</div>}
      {repo.sha256 && <div className="meta">sha256 <code>{repo.sha256.slice(0, 12)}</code></div>}
      <div className="hook-actions">
        {needs && <Button small variant="primary" disabled={busy} onClick={() => trust(repo.sha256!)}>{repo.state === "changed" ? "Trust it as it is now" : "Trust these hooks"}</Button>}
        {!!trusted && <Button small disabled={busy} onClick={() => trust(null)}>Stop trusting</Button>}
      </div>
    </Fold>
  );
}

// What an MCP server's tile says. One that's connected and has tools held back is one to look at, so it says that.
// So is one with tools left out (what they'd put in a prompt is too long), or whose lists weren't read to their
// end: the crew works without something it has, which its card says in full.
type Server = CampState["connectors"][number];
export function serverStanding(c: Server): Standing {
  if (c.state === "error") return { status: "Error", tone: "bad" };
  if (c.state === "signin") return { status: "Sign in needed", tone: "live" };
  if (c.changes?.length) return { status: "Tools changed", tone: "live" };
  if (c.state === "connected" && c.refused?.length) return { status: "Tools left out", tone: "live" };
  if (c.state === "connected" && c.cut?.length) return { status: "Not all read", tone: "live" };
  return c.state === "connected" ? { status: "Connected", ok: true } : { status: "Not started" };
}

// at: the tile a way in means (Jira's from Standup, Slack's server from the Slack view), which is open on
// arrival, and opens if another is asked for while the page is up. One that isn't here opens nothing.
export function Connectors({ S, refresh, at = "" }: Panel & { at?: string }) {
  const [open, setOpen] = useState(at);
  useEffect(() => { if (at) setOpen(at); }, [at]);
  const [reconnecting, setReconnecting] = useState<string | null>(null);
  // Start an MCP server again, with its entry in camp/mcp.json as it is now. What it says (connected,
  // or the error) comes back in the next refresh.
  async function reconnect(name: string) {
    setReconnecting(name);
    try { await api("/api/mcp/reconnect", { name }); refresh(); } catch (e) { complain(errorText(e)); }
    finally { setReconnecting(null); }
  }
  // Sign in to a remote server that uses OAuth: its own sign-in page opens in a new tab, and comes
  // back to this outpost (GET /oauth/mcp), which connects the server and refreshes this page. Or sign out.
  const [signing, setSigning] = useState<string | null>(null);
  async function signIn(name: string) {
    setSigning(name);
    // (Opened before the request, while the click still allows it; pointed at the sign-in page after.)
    const tab = window.open("", "_blank");
    try {
      const { url } = await api<{ url: string }>("/api/mcp/signin", { name, origin: window.location.origin });
      if (!tab) { window.location.href = url; return; } // no new tab allowed: sign in here, and the server brings you back
      tab.opener = null;
      tab.location.href = url;
    } catch (e) { tab?.close(); complain(errorText(e)); }
    finally { setSigning(null); }
  }
  // A server's changed tools, looked at (and on this machine, accepted) in a dialog of their own.
  const [reviewing, setReviewing] = useState<string | null>(null);
  const here = S.here !== false;
  // The confidential projects that switch a remote server on in their own settings, by name: as it's reached now.
  const usedIn = (c: { name: string; host?: string }) => (S.history?.projects ?? []).filter((p) => p.settings?.web === "careful" && !!c.host && p.settings.connectors?.[c.name] === c.host).map((p) => p.name);
  async function signOut(name: string) {
    setSigning(name);
    try { await api("/api/mcp/signout", { name }); refresh(); } catch (e) { complain(errorText(e)); }
    finally { setSigning(null); }
  }

  const accounts: ProviderTileItem[] = [
    { id: "jira", name: "Jira", ...linked(S.jira), panel: <JiraConnection S={S} refresh={refresh} /> },
    { id: "linear", name: "Linear", ...linked(S.linear), panel: <LinearConnection S={S} refresh={refresh} /> },
    { id: "figma", name: "Figma", ...linked(S.figma), panel: <FigmaConnection S={S} refresh={refresh} /> },
    { id: "gcal", name: "Google Calendar", ...linked(S.gcal), panel: <CalendarConnection S={S} refresh={refresh} /> },
    { id: "slack", name: "Slack", ...slackStanding(S.slack), panel: <SlackConnection S={S} refresh={refresh} /> },
  ];
  // (A server may be named for an account above, Slack's own for one, so its tile's id says it's a server.)
  const servers = S.connectors.map((c): ProviderTileItem => {
    const remote = c.kind === "remote";
    const oauth = remote && c.auth === "oauth";
    const wantsSignIn = c.state === "signin";
    const agents = c.agents.map((a) => S.characters.find((x) => x.id === a)).filter((x) => !!x).map((x) => x.name).join(", ") || "nobody yet";
    return {
      id: serverTile(c.name), name: c.name, ...serverStanding(c),
      panel: (
        <ProviderCard name={c.name} {...serverStanding(c)} note={c.description}>
          <div className="conn-body">
            <div><Tag title={remote ? `A server the ${w("camp")} reaches over the network` : `A server the ${w("camp")} starts on this machine`}>{remote ? "Remote" : "Local"}</Tag></div>
            {remote && c.host && <div className="meta">At <code>{c.host}</code></div>}
            <div className="meta">For: {agents} · {c.allowWrite ? "can make changes (asks first)" : "read-only"}</div>
            {remote && <div className="meta">{c.confidentialOk
              ? <>Used in every confidential project whose web access is “On, confidential” (<code>"confidentialOk": true</code> in its entry), not in ones with the web off.</>
              : <>Left out of confidential projects: what the {w("crew")} sends it leaves this machine. {usedIn(c).length ? <>Switched on in {usedIn(c).join(", ")}. </> : ""}A project whose web access is “On, confidential” has a switch for it in its settings, under Defaults for this project.</>}</div>}
            {c.notForTriggers && <div className="meta">Not given to a run a trigger started with nobody watching: {c.notForTriggers === "Slack" ? "anyone in the workspace can write in Slack" : "anyone can write on GitHub"}.</div>}
            {!remote && <div className="meta">{c.noWeb
              ? <>Used in projects with the web off too: its entry says it doesn't use the web (<code>"noWeb": true</code>).</>
              : <>Not used in projects with the web off: it runs outside the sandbox, so nothing here stops it reading the web. Add <code>"noWeb": true</code> to its entry if it doesn't use it.</>}</div>}
            {oauth && <div className="meta">Signs you in with OAuth · {c.signedIn ? "signed in" : "not signed in"}{c.signedIn && c.scope ? <> · allowed: <code>{c.scope}</code></> : null}</div>}
            {wantsSignIn
              ? <div className="meta" role="status">{c.wantsScope !== undefined ? <>It needs more access than you granted{c.wantsScope ? <>: signing in again asks for <code>{c.wantsScope}</code></> : null}.</> : c.signedIn ? "The sign-in has run out and couldn't be renewed." : "You haven't signed in to it yet."} Until you sign in, the {w("crew")} works without its tools. Signing in happens in a browser on the {w("camp")}'s own machine.</div>
              : c.error && <Banner tone="bad" title={c.error} />}
            {!!c.changes?.length && (
              <div className="mcp-changes" role="status">
                <div className="meta">Its tools changed since you accepted them. Until you accept, the {w("crew")} works without {c.changes.length === 1 ? "this one" : "these"}:</div>
                <TagList label="Tools held back">{c.changes.map((t) => <Tag key={t.name} color="var(--bad)" title={t.change === "new" ? "A tool it didn't have before" : t.asksNoMore ? "Changed so that it would run without asking you" : "Its description, input or hints changed"}>{t.name} · {t.change === "new" ? "new" : "changed"}{t.asksNoMore ? " · would stop asking" : ""}</Tag>)}</TagList>
                {!here && <div className="meta">See what changed with Review; accepting happens in a browser on the {w("camp")}'s own machine.</div>}
              </div>
            )}
            {c.cut?.map((l) => (
              <div key={l.what} className="meta" role="status">Not all its {l.what} are here: {l.read.toLocaleString("en-US")} {l.read === 1 ? "was" : "were"} read, and it was left there because {l.why}. {l.what === "tools" ? "Reconnect to try again." : "They're read again the next time they're listed."}</div>
            ))}
            {!!c.refused?.length && (
              <div className="meta" role="status">Left out: {c.refused.map((r) => <span key={r.name}><code>{r.name}</code> ({r.why}) </span>)}</div>
            )}
            <SettingsActions>
              <Button small disabled={reconnecting === c.name} onClick={() => reconnect(c.name)}
                title="Start this server again, with its entry in camp/mcp.json as it is now">{reconnecting === c.name ? "Reconnecting…" : "Reconnect"}</Button>
              {!!c.changes?.length && <Button small variant="primary" onClick={() => setReviewing(c.name)}
                title={here ? "See what each tool said then and says now, and accept the ones you want" : "See what each tool said then and says now"}>Review changes</Button>}
              {oauth && (!c.signedIn || wantsSignIn) && <Button small variant="primary" disabled={signing === c.name} onClick={() => signIn(c.name)}
                title="Opens the server's own sign-in page in a new tab">{c.signedIn ? "Sign in again" : "Sign in"}</Button>}
              {oauth && c.signedIn && <Button small disabled={signing === c.name} onClick={() => signOut(c.name)}
                title="Deletes this server's tokens from this outpost, and revokes them where the server can">Sign out</Button>}
            </SettingsActions>
            {!!c.tools.length && <TagList label="Its tools">{c.tools.map((t) => <Tag key={t.name} color={t.write ? "var(--accent)" : undefined} title={t.write ? "Makes changes: asks you first" : "Read-only"}>{t.name}</Tag>)}</TagList>}
          </div>
        </ProviderCard>
      ),
    };
  });
  return (
    <>
      <ProviderTiles label="Accounts" tiles={accounts} open={open} onOpen={setOpen}
        note={<>Your own accounts, for the {w("crew")} to read from. Open one to link it or to change what it may do. Its key or token is kept on this machine and never shown again.</>} />
      {servers.length
        ? <ProviderTiles label="MCP connectors" tiles={servers} open={open} onOpen={setOpen}
            note={<>Servers from camp/mcp.json: local ones the {w("camp")} starts, and remote ones it reaches over the network. Read-only unless a server allows writes, and then each write asks you first. Open one to start it again, sign in or see its tools.</>} />
        : <>
            <div className="wiki-group">
              <SettingsSub>MCP connectors</SettingsSub>
              <SettingsNote>Servers from camp/mcp.json: local ones the {w("camp")} starts, and remote ones it reaches over the network. Read-only unless a server allows writes, and then each write asks you first.</SettingsNote>
            </div>
            <EmptyState no="MCP 00" title="No connectors yet">Copy mcp.example.json (in the app's folder) to camp/mcp.json inside this outpost's folder, fill in a server (GitHub, a notes folder…) and list which {w("crew")} members may use it. A new server shows up here on the next refresh and is used on the {w("crew")}'s next run. If you change one that's already connected, press Reconnect on it.</EmptyState>
          </>}
      {reviewing && <ToolChangesDialog server={reviewing} here={here} onClose={() => setReviewing(null)} onAccepted={refresh} />}
    </>
  );
}
