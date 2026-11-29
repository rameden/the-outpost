// Connectors (and linked folders): Jira, the calendar, Slack, the folders the crew can read, and MCP servers.
// A linked folder's own commands (LinkCommands) are edited here and on a project's folders too; they
// share this file so the panel stays in the page's main chunk, as it always was, rather than moving
// into Settings' lazily loaded one with Jira's, the calendar's and Slack's linking.

import { useEffect, useState } from "react";
import { JiraConnection } from "../components/JiraConnection.tsx";
import { CalendarConnection } from "../components/Calendar.tsx";
import { SlackConnection } from "../components/Slack.tsx";
import { api, errorText } from "../services/api.service.ts";
import { Empty, Icon } from "../components/bits.tsx";
import { cx } from "../utils/format.ts";
import type { CampState, Link } from "../types/camp.ts";
import { ask } from "../components/Confirm.tsx";
import { complain } from "../components/StatusLine.tsx";

import { w, a as an } from "../utils/words.ts";
type Panel = { S: CampState; refresh: () => void };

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

export function Connectors({ S, refresh, onAttachLink }: Panel & { onAttachLink: (link: Link) => void }) {
  async function unlink(l: Link) {
    if (!await ask({ title: `Unlink ${l.path}?`, body: "The folder itself isn't touched.", action: "Unlink", danger: true })) return;
    try { await api("/api/links/remove", { name: l.name }); refresh(); } catch (e) { complain(errorText(e)); }
  }
  const links = S.links ?? [];
  return (
    <>
      <JiraConnection S={S} refresh={refresh} />
      <CalendarConnection S={S} refresh={refresh} />
      <SlackConnection S={S} refresh={refresh} />
      <div className="wiki-group">
        <h4>Linked folders</h4>
        <p>Folders on your disk the {w("crew")} can read as links/&lt;name&gt;/, without uploading. Add one by adding its folder to a project.</p>
        {!links.length && <div className="meta">None yet.</div>}
        <ul className="list">
          {links.map((l) => (
            <li className="card" key={l.name}>
              <div className="card-top"><span className="who"><Icon name="folder" /> links/{l.name}</span><span className={cx("pill", l.access === "write" && "live")}>{l.access === "write" ? "Can edit" : "Read-only"}</span></div>
              <div className="meta" style={{ overflowWrap: "anywhere" }}>{l.path} · {l.files ?? "?"} files</div>
              <LinkCommands link={l} kind="verify" refresh={refresh} />
              <LinkCommands link={l} kind="setup" refresh={refresh} />
              <div className="card-actions">
                <button type="button" className="btn small" onClick={() => onAttachLink(l)}>Attach</button>
                <button type="button" className="btn small danger" onClick={() => unlink(l)}>Unlink</button>
              </div>
            </li>
          ))}
        </ul>
      </div>
      <div className="wiki-group" style={{ marginTop: 18 }}>
        <h4>MCP connectors</h4>
        <p>Servers from camp/mcp.json. Read-only unless a server allows writes, and then each write asks you first.</p>
      </div>
      {!S.connectors.length ? <Empty title="No connectors yet">Copy mcp.example.json (in the app's folder) to camp/mcp.json inside this outpost's folder, fill in a server (GitHub, a notes folder…) and list which {w("crew")} members may use it. A new server shows up here on the next refresh and is used on the {w("crew")}'s next run. If you change one that's already connected, restart the {w("camp")}.</Empty> : (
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
              </li>
            );
          })}
        </ul>
      )}
    </>
  );
}
