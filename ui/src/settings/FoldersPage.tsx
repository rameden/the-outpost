// Settings → Folders: the folders on your disk linked to this outpost, and linking another one
// without going through a project. The linked ones are tiles, as the plans and keys are on Models: a
// tile says how the folder stands with its remote, and pressing it opens the folder's panel under the
// tiles, one at a time. The panel is where it's caught up with its remote (a fetch and a fast-forward:
// linkcatchup.service.ts), attached, unlinked, and where its own commands and hooks are edited.
//
// How it stands is what its last catch-up came to (the link's caughtUp, in the page's state), not a
// look at the remote: how far behind it is now isn't known until it's fetched. So a result more than
// a day and a half old is shown by its date, not as "Up to date". Nor is it "Up to date" when the branch
// it was on then was compared with nothing (no remote, no branch, a branch that follows none, or the folder is Outpost's own checkout), or when
// the folder is on another branch now: the tile says that instead. Every folder each night, or all of
// them now, is Settings → Automatic work.

import { useState } from "react";
import { api, errorText } from "../services/api.service.ts";
import { sayRepoChanged } from "../services/bus.service.ts";
import { Icon } from "../components/bits.tsx";
import { Banner, Button, Input, LinkButton, ProviderCard, ProviderTiles, type ProviderTileItem, SettingsActions, SettingsNote, SettingsSub, Toggle } from "../parts/parts.tsx";
import type { CampState, Link, PickResult, RepoInfo } from "../types/camp.ts";
import { ask } from "../components/Confirm.tsx";
import { complain } from "../components/StatusLine.tsx";
import { LinkCommands, LinkHooks } from "../panels/Connectors.tsx";
import { useRepos } from "../hooks/useRepos.ts";
import { plural, shortDate, when } from "../utils/format.ts";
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
      <SettingsSub>Link a folder</SettingsSub>
      <SettingsNote>The {w("crew")} reads it as links/&lt;name&gt;/, named after the folder. Linking it here doesn't add it to a project: attach it to a conversation, or add it on a project's page.</SettingsNote>
      <div className="pc-folderadd" role="group" aria-label="Link a folder">
        <div className="pc-folderadd__row">
          <Button small icon="folder" disabled={picking || away} title={away ? `The folder dialog opens on the ${w("camp")}'s own machine` : undefined} onClick={choose}>{picking ? "Choosing…" : "Choose folder…"}</Button>
          <Input className="pc-folderadd__path" value={path} placeholder="/Users/you/Projects/site" aria-label="Folder path" spellCheck={false} autoComplete="off"
            onChange={(ev) => setPath(ev.target.value)} onKeyDown={(ev) => { if (ev.key === "Enter") { ev.preventDefault(); void link(path); } }} />
          <Button small variant="primary" disabled={linking || !path.trim()} onClick={() => link(path)}>{linking ? "Linking…" : "Link"}</Button>
        </div>
        <div className="pc-folderadd__row" role="radiogroup" aria-label={`What the ${w("crew")} can do in it`}>
          <Toggle kind="radio" name="folderAccess" label="Can edit" title={away ? `Only from the ${w("camp")}'s own machine` : undefined} disabled={away} checked={access === "write"} onChange={() => setAccess("write")} />
          <Toggle kind="radio" name="folderAccess" label="Read-only" checked={access === "read"} onChange={() => setAccess("read")} />
        </div>
        {error && <Banner tone="bad" title={error} />}
      </div>
    </div>
  );
}

// What a folder's tile says. repo: its repository, undefined for a folder that isn't one; unread: git
// hasn't answered about it yet; why: git was asked and gave no answer about this one, and this is its
// reason; catching: it's being caught up now. Hooks of the repository's own that changed since you trusted
// them are off until you look, so the tile says that ahead of anything but a failure.
const FRESH = 36 * 3_600_000; // a nightly catch-up's result still stands the next day
const UNCOMPARED = { remote: "No remote", detached: "On no branch", upstream: "Follows no branch", own: "Updated by Outpost" } as const;
// The branch a catch-up found the folder on, "" for none, isn't the one it's on now.
const switched = (c: NonNullable<Link["caughtUp"]>, repo: RepoInfo) => c.branch !== (repo.branch === "(detached)" ? "" : repo.branch);
type Standing = Pick<ProviderTileItem, "status" | "ok" | "tone">;
export function standing(l: Link, repo: RepoInfo | undefined, o: { unread?: boolean; why?: string; catching?: boolean; now?: number } = {}): Standing {
  if (o.catching) return { status: "Catching up…", tone: "live" };
  if (!repo && o.unread && o.why) return { status: "Couldn't read", tone: "bad" };
  const c = l.caughtUp;
  if (repo && c && !c.ok) return { status: "Couldn't catch up", tone: "bad" };
  if (l.repoHooks?.state === "changed" || l.claudeHooks?.state === "changed") return { status: "Hooks changed", tone: "live" };
  if (!repo) return { status: o.unread ? "Reading…" : "Not a repository" };
  if (!c) return { status: "Not caught up yet" };
  if (c.left) return { status: "Left as it is", tone: "live" };
  if (switched(c, repo)) return { status: "Branch switched" };
  if (c.uncompared && !c.moved) return { status: UNCOMPARED[c.uncompared] };
  if ((o.now ?? Date.now()) - Date.parse(c.at) > FRESH) return { status: `Caught up ${shortDate(c.at)}` };
  return { status: c.moved ? `Moved ${c.moved} ${plural(c.moved, "commit")}` : "Up to date", ok: true };
}

// One folder's panel. catching, onCatchUp: kept by the page, so the tile says it too and it's still
// said after another tile was opened meanwhile.
function Folder({ l, repo, unread, why, catching, onCatchUp, onAttach, onUnlink, refresh }: {
  l: Link; repo?: RepoInfo; unread: boolean; why?: string; catching: boolean; onCatchUp: () => void; onAttach: () => void; onUnlink: () => void; refresh: () => void;
}) {
  const c = l.caughtUp;
  return (
    <ProviderCard name={<><Icon name="folder" /> links/{l.name}</>} status={l.access === "write" ? "Can edit" : "Read-only"}
      note={<span style={{ overflowWrap: "anywhere" }}>{l.path} · {l.files ?? "?"} files</span>}>
      {repo ? <>
        <p className="pc-setnote"><Icon name="branch" /> {repo.branch ? <>On <b>{repo.branch}</b></> : "On no branch (a commit checked out by itself)"}</p>
        {!c ? <SettingsNote>Not caught up with its remote from here yet.</SettingsNote>
          : c.ok ? <SettingsNote>Last caught up {when(c.at)}{c.by === "night" ? ", by the clock" : ""}{switched(c, repo) ? `, when it was on ${c.branch || "no branch"}` : ""}: {c.said.join(" ")}</SettingsNote>
          : <Banner tone="bad" live={false} title={`Couldn't catch up ${when(c.at)}${c.by === "night" ? ", by the clock" : ""}.`}>{c.said.join(" ")}</Banner>}
      </> : unread && why ? <Banner tone="bad" live={false} title="Git gave no answer about this folder, so whether it's a repository isn't known. It's asked again by itself.">{why}</Banner>
        : <SettingsNote>{unread ? "Git hasn't said yet whether this is a repository." : "Not a git repository of its own, so there's nothing to catch up."}</SettingsNote>}
      <SettingsActions>
        {repo && <Button small variant="primary" disabled={catching} title={`Fetch what links/${l.name}'s remote has, then fast-forward the branch it's on and main. Never merges.`} onClick={onCatchUp}>{catching ? "Catching up…" : "Catch up"}</Button>}
        <Button small onClick={onAttach}>Attach</Button>
        <Button small variant="danger" onClick={onUnlink}>Unlink</Button>
      </SettingsActions>
      <LinkCommands link={l} kind="verify" refresh={refresh} />
      <LinkCommands link={l} kind="setup" refresh={refresh} />
      <LinkHooks link={l} refresh={refresh} />
    </ProviderCard>
  );
}

export function FoldersPage({ S, refresh, onAttachLink, onOpenAutomatic }: { S: CampState; refresh: () => void; onAttachLink: (link: Link) => void; onOpenAutomatic?: () => void }) {
  const links = S.links ?? [];
  const { repos, unread, why } = useRepos(links);
  const [open, setOpen] = useState("");
  const [catching, setCatching] = useState<string[]>([]);
  const [error, setError] = useState("");

  async function unlink(l: Link) {
    if (!await ask({ title: `Unlink ${l.path}?`, body: "The folder itself isn't touched.", action: "Unlink", danger: true })) return;
    try { await api("/api/links/remove", { name: l.name }); refresh(); } catch (e) { complain(errorText(e)); }
  }
  // What it came to is the folder's caughtUp, which the page's state brings back; only a catch-up that
  // couldn't be asked for at all is said here.
  async function catchUp(l: Link) {
    setCatching((now) => [...now, l.name]); setError("");
    try {
      await api("/api/repos/catch-up", { link: l.name });
      sayRepoChanged(""); // branches and commits may have moved: the repositories are read again
      refresh();
    } catch (e) { setError(`links/${l.name}: ${errorText(e)}`); }
    setCatching((now) => now.filter((n) => n !== l.name));
  }

  const tiles = links.map((l): ProviderTileItem => {
    const repo = repos.find((r) => r.link === l.name), busy = catching.includes(l.name);
    return {
      id: l.name, name: l.name, ...standing(l, repo, { unread: unread(l.name), why: why(l.name), catching: busy }),
      // (Keyed by the folder: the panel of the next tile opened is a new one, so what was typed in the last and not saved stays behind.)
      panel: <Folder key={l.name} l={l} repo={repo} unread={unread(l.name)} why={why(l.name)} catching={busy} onCatchUp={() => void catchUp(l)} onAttach={() => onAttachLink(l)} onUnlink={() => void unlink(l)} refresh={refresh} />,
    };
  });
  return (
    <>
      <LinkFolder S={S} refresh={refresh} />
      {links.length
        ? <ProviderTiles label="Linked folders" tiles={tiles} open={open} onOpen={setOpen}
            note={<>Folders on your disk the {w("crew")} can read as links/&lt;name&gt;/, without uploading. Open one to catch it up with its remote, attach it or set its commands. Catching every folder up each night is in {onOpenAutomatic ? <LinkButton inherit icon={false} onClick={onOpenAutomatic}>Automatic work</LinkButton> : "Automatic work"}.</>} />
        : <div className="wiki-group">
            <SettingsSub>Linked folders</SettingsSub>
            <SettingsNote>Folders on your disk the {w("crew")} can read as links/&lt;name&gt;/, without uploading.</SettingsNote>
            <div className="meta">None yet.</div>
          </div>}
      {error && <Banner tone="bad" title={error} />}
    </>
  );
}
