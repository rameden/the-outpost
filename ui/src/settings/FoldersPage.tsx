// Settings → Folders: the folders on your disk linked to this outpost, and linking another one
// without going through a project. Each one's own commands (LinkCommands) are edited here too.

import { useState } from "react";
import { api, errorText } from "../services/api.service.ts";
import { Icon } from "../components/bits.tsx";
import { cx } from "../utils/format.ts";
import type { CampState, Link, PickResult } from "../types/camp.ts";
import { ask } from "../components/Confirm.tsx";
import { complain } from "../components/StatusLine.tsx";
import { LinkCommands, LinkHooks } from "../panels/Connectors.tsx";
import { w } from "../utils/words.ts";

// Linking a folder: the system's folder dialog (on the camp's own machine) or a typed path, and
// whether the crew may edit it. Writing is refused from another device, so it's offered only here.
function LinkFolder({ S, refresh }: { S: CampState; refresh: () => void }) {
  const away = S.here === false;
  const [path, setPath] = useState("");
  const [access, setAccess] = useState<"read" | "write">(away ? "read" : "write");
  const [picking, setPicking] = useState(false);
  const [linking, setLinking] = useState(false);
  const [error, setError] = useState("");

  async function link(p: string) {
    const clean = p.trim();
    if (!clean) { setError("Choose a folder or type its full path."); return; }
    setLinking(true);
    setError("");
    try {
      await api("/api/links", { path: clean, access });
      setPath("");
      refresh();
    } catch (e) { setError(errorText(e)); }
    setLinking(false);
  }
  // The browser can't see a folder's real path, so the camp opens your system's folder dialog.
  async function choose() {
    setError("");
    setPicking(true);
    try {
      const r = await api<PickResult>("/api/links/pick", {});
      if ("path" in r) setPath(r.path);
      else if ("unsupported" in r) setError(r.unsupported);
    } catch (e) { setError(errorText(e)); }
    setPicking(false);
  }

  return (
    <div className="wiki-group">
      <h4>Link a folder</h4>
      <p>The {w("crew")} reads it as links/&lt;name&gt;/, named after the folder. Linking it here doesn't add it to a project: attach it to a conversation, or add it on a project's page.</p>
      <div className="dialog-folder">
        <div className="dialog-folder-row">
          <button type="button" className="btn small" disabled={picking || away} title={away ? `The folder dialog opens on the ${w("camp")}'s own machine` : undefined} onClick={choose}>{picking ? "Choosing…" : "Choose folder…"}</button>
          <input value={path} placeholder="/Users/you/Projects/site" aria-label="Folder path" spellCheck={false} autoComplete="off"
            onChange={(ev) => setPath(ev.target.value)} onKeyDown={(ev) => { if (ev.key === "Enter") { ev.preventDefault(); void link(path); } }} />
          <button type="button" className="btn small primary" disabled={linking || !path.trim()} onClick={() => link(path)}>{linking ? "Linking…" : "Link"}</button>
        </div>
        <div className="link-access">
          <label title={away ? `Only from the ${w("camp")}'s own machine` : undefined}><input type="radio" name="folderAccess" disabled={away} checked={access === "write"} onChange={() => setAccess("write")} /> Can edit</label>
          <label><input type="radio" name="folderAccess" checked={access === "read"} onChange={() => setAccess("read")} /> Read-only</label>
        </div>
        {error && <div className="meta bad" role="alert">{error}</div>}
      </div>
    </div>
  );
}

export function FoldersPage({ S, refresh, onAttachLink }: { S: CampState; refresh: () => void; onAttachLink: (link: Link) => void }) {
  async function unlink(l: Link) {
    if (!await ask({ title: `Unlink ${l.path}?`, body: "The folder itself isn't touched.", action: "Unlink", danger: true })) return;
    try { await api("/api/links/remove", { name: l.name }); refresh(); } catch (e) { complain(errorText(e)); }
  }
  const links = S.links ?? [];
  return (
    <>
      <LinkFolder S={S} refresh={refresh} />
      <div className="wiki-group" style={{ marginTop: 18 }}>
        <h4>Linked folders</h4>
        <p>Folders on your disk the {w("crew")} can read as links/&lt;name&gt;/, without uploading.</p>
        {!links.length && <div className="meta">None yet.</div>}
        <ul className="list">
          {links.map((l) => (
            <li className="card" key={l.name}>
              <div className="card-top"><span className="who"><Icon name="folder" /> links/{l.name}</span><span className={cx("pill", l.access === "write" && "live")}>{l.access === "write" ? "Can edit" : "Read-only"}</span></div>
              <div className="meta" style={{ overflowWrap: "anywhere" }}>{l.path} · {l.files ?? "?"} files</div>
              <LinkCommands link={l} kind="verify" refresh={refresh} />
              <LinkCommands link={l} kind="setup" refresh={refresh} />
              <LinkHooks link={l} refresh={refresh} />
              <div className="card-actions">
                <button type="button" className="btn small" onClick={() => onAttachLink(l)}>Attach</button>
                <button type="button" className="btn small danger" onClick={() => unlink(l)}>Unlink</button>
              </div>
            </li>
          ))}
        </ul>
      </div>
    </>
  );
}
