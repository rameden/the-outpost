// Connectors: Jira, Linear, the calendar, Slack and MCP servers. (Linked folders have their own page: settings/FoldersPage.tsx.)
// A linked folder's own commands (LinkCommands) are edited on that page and on a project's folders too; they
// share this file so the panel stays in the page's main chunk, as it always was, rather than moving
// into Settings' lazily loaded one with Jira's, the calendar's and Slack's linking.

import { useEffect, useState } from "react";
import { JiraConnection } from "../components/JiraConnection.tsx";
import { LinearConnection } from "../components/LinearConnection.tsx";
import { FigmaConnection } from "../components/FigmaConnection.tsx";
import { CalendarConnection } from "../components/Calendar.tsx";
import { SlackConnection } from "../components/Slack.tsx";
import { api, errorText } from "../services/api.service.ts";
import { Empty, Icon } from "../components/bits.tsx";
import { cx } from "../utils/format.ts";
import type { Link } from "../types/camp.ts";
import { ask } from "../components/Confirm.tsx";
import { complain } from "../components/StatusLine.tsx";

import { w, a as an } from "../utils/words.ts";
import type { Panel } from "./types.ts";

// Commands the camp runs by itself in a linked folder: checks after a quest changes files there,
// or setup in each new worktree it creates for it.
const COMMANDS = {
  verify: { title: "Checks after changes", noun: "checks", example: "npm run typecheck",
    get hint() { return `Commands the ${w("camp")} runs by itself after ${an("quest")} changes files here, one per line. Results go into the ${w("quest")}'s report.`; } },
  setup: { title: "Setup for new worktrees", noun: "setup", example: "npm ci",
    get hint() { return `Commands the ${w("camp")} runs once in each new worktree it makes for this repository, before the ${w("crew")} starts there, one per line. They run without the sandbox, since installs need the network.`; } },
} as const;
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
    <details className="checks-edit" open={open ?? !!list.length}>
      <summary>{c.title}{list.length ? ` (${list.length})` : ""}</summary>
      <div className="meta">{c.hint} For example <code>{c.example}</code>.</div>
      <textarea spellCheck={false} aria-label={`${c.title} for ${link.name}`} value={text} onChange={(ev) => setText(ev.target.value)} />
      <div><button type="button" className="btn small primary" disabled={text.trim() === saved} onClick={save}>Save {c.noun}</button></div>
    </details>
  );
}

// Hooks: commands the camp runs on the crew's tool calls in this folder, before a tool runs or after
// an edit, and when a crew member is done (src/services/run/hooks.service.ts). Saved on this machine only, like the commands above.
type Hook = NonNullable<Link["hooks"]>[number];
const HOOK_EVENTS: { id: Hook["event"]; label: string }[] = [
  { id: "PreToolUse", label: "Before a tool runs" },
  { id: "PostEdit", label: "After an edit" },
  { id: "Stop", label: "When it's done" },
];
const blankHook = (): Hook => ({ event: "PostEdit", command: "" });
const sameHooks = (a: Hook[], b: Hook[]) => JSON.stringify(a.map(({ event, matcher, command }) => [event, matcher ?? "", command.trim()])) === JSON.stringify(b.map(({ event, matcher, command }) => [event, matcher ?? "", command.trim()]));
export function LinkHooks({ link, refresh, open }: { link: Link; refresh: () => void; open?: boolean }) {
  const saved = link.hooks ?? [];
  const [rows, setRows] = useState<Hook[]>(saved);
  const key = JSON.stringify(saved);
  useEffect(() => setRows(JSON.parse(key) as Hook[]), [key]);
  const set = (i: number, change: Partial<Hook>) => setRows((r) => r.map((h, j) => (j === i ? { ...h, ...change } : h)));
  const kept = rows.filter((h) => h.command.trim());
  async function save() {
    try { await api("/api/links/hooks", { name: link.name, hooks: kept.map((h) => ({ ...h, command: h.command.trim(), matcher: (h.event !== "Stop" && h.matcher?.trim()) || undefined })) }); refresh(); } catch (e) { complain(errorText(e)); }
  }
  return (
    <details className="checks-edit" open={open ?? !!saved.length}>
      <summary>Hooks on the {w("crew")}'s tool calls{saved.length ? ` (${saved.length})` : ""}</summary>
      <div className="meta">
        Commands the {w("camp")} runs by itself when the {w("crew")} works in this folder: before a tool runs (exit 2 blocks it, and what it prints to stderr is why), after write_file or edit_file changes a file (what it prints goes back to the {w("crew")}; a formatter that changes the file is noticed), or when a {w("crew")} member is done with changes here (it runs with the checks: exit 2 sends them back to fix what it says).
        They get the call as JSON on stdin, as Claude Code's hooks do. Tools are matched by name, for example <code>bash</code> or <code>write_file|edit_file</code>; leave it empty for every tool.
        For example <code>npx prettier --write "$OUTPOST_FILES"</code> after an edit.
      </div>
      {rows.map((h, i) => (
        <div className="hook-row" key={i}>
          <select aria-label={`When hook ${i + 1} runs`} value={h.event} onChange={(ev) => set(i, { event: ev.target.value as Hook["event"] })}>
            {HOOK_EVENTS.map((e) => <option key={e.id} value={e.id}>{e.label}</option>)}
          </select>
          <input aria-label={`Tools hook ${i + 1} is for`} placeholder={h.event === "Stop" ? "no tool" : "every tool"} disabled={h.event === "Stop"} spellCheck={false} value={h.event === "Stop" ? "" : h.matcher ?? ""} onChange={(ev) => set(i, { matcher: ev.target.value })} />
          <input aria-label={`Command of hook ${i + 1}`} placeholder="command" spellCheck={false} value={h.command} onChange={(ev) => set(i, { command: ev.target.value })} />
          <button type="button" className="btn small" aria-label={`Remove hook ${i + 1}`} onClick={() => setRows((r) => r.filter((_, j) => j !== i))}>Remove</button>
        </div>
      ))}
      <div className="hook-actions">
        <button type="button" className="btn small" onClick={() => setRows((r) => [...r, blankHook()])}>Add hook</button>
        <button type="button" className="btn small primary" disabled={sameHooks(kept, saved)} onClick={save}>Save hooks</button>
      </div>
    </details>
  );
}

export function Connectors({ S, refresh }: Panel) {
  const [reconnecting, setReconnecting] = useState<string | null>(null);
  // Start an MCP server again, with its entry in camp/mcp.json as it is now. What it says (connected,
  // or the error) comes back in the next refresh.
  async function reconnect(name: string) {
    setReconnecting(name);
    try { await api("/api/mcp/reconnect", { name }); refresh(); } catch (e) { complain(errorText(e)); }
    finally { setReconnecting(null); }
  }
  return (
    <>
      <JiraConnection S={S} refresh={refresh} />
      <LinearConnection S={S} refresh={refresh} />
      <FigmaConnection S={S} refresh={refresh} />
      <CalendarConnection S={S} refresh={refresh} />
      <SlackConnection S={S} refresh={refresh} />
      <div className="wiki-group" style={{ marginTop: 18 }}>
        <h4>MCP connectors</h4>
        <p>Servers from camp/mcp.json. Read-only unless a server allows writes, and then each write asks you first.</p>
      </div>
      {!S.connectors.length ? <Empty title="No connectors yet">Copy mcp.example.json (in the app's folder) to camp/mcp.json inside this outpost's folder, fill in a server (GitHub, a notes folder…) and list which {w("crew")} members may use it. A new server shows up here on the next refresh and is used on the {w("crew")}'s next run. If you change one that's already connected, press Reconnect on it.</Empty> : (
        <ul className="list">
          {S.connectors.map((c) => {
            const ok = c.state === "connected";
            const agents = c.agents.map((a) => S.characters.find((x) => x.id === a)).filter((x) => !!x).map((x) => `${x.emoji} ${x.name}`).join(", ") || "nobody yet";
            return (
              <li className="card" key={c.name}>
                <div className="card-top"><span className="who"><Icon name="plug" /> {c.name}</span><span className={cx("pill", ok ? "done" : c.state === "error" && "bad")}>{ok ? "Connected" : c.state === "error" ? "Error" : "Not started"}</span></div>
                {c.description && <div className="meta">{c.description}</div>}
                <div className="meta">For: {agents} · {c.allowWrite ? "can make changes (asks first)" : "read-only"}</div>
                {c.error && <div className="clamp open" style={{ color: "var(--bad)" }}>{c.error}</div>}
                <div className="tool-chips">{c.tools.map((t) => <code key={t.name} className={t.write ? "write" : ""} title={t.write ? "Makes changes: asks you first" : "Read-only"}>{t.name}</code>)}</div>
                <div className="card-actions">
                  <button type="button" className="btn small" disabled={reconnecting === c.name} onClick={() => reconnect(c.name)}
                    title="Start this server again, with its entry in camp/mcp.json as it is now">{reconnecting === c.name ? "Reconnecting…" : "Reconnect"}</button>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </>
  );
}
