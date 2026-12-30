// The + menu in the composer: attach files, a folder, images, a link, a Jira ticket, a Linear issue, a Slack
// thread, one of your notes or a connector's resource (the last two read when the message is sent); then, below them, pick who to talk to and where to work. A row with a chevron opens a panel that flies
// out beside the menu (the crew, where to work, a link, a ticket, notes): `view` is "main" with
// nothing out, or the name of the panel that is.

import { Suspense, useCallback, useEffect, useRef, useState, type FormEvent, type KeyboardEvent, type ReactNode } from "react";
import type { CampState, ContextResource, Note, RepoInfo, SlackRef, TicketRef } from "../types/camp.ts";
import type { SlackState } from "../services/slackmcp.service.ts";
import { loadNotes, titleOf, useNotes } from "../stores/notes.store.ts";
import { JiraPicker } from "./JiraPicker.tsx";
import { ZoneBoundary } from "./ErrorBoundary.tsx";
import { Bone, Skeleton } from "./Skeleton.tsx";
import { lazyView } from "../services/build.service.ts";
import { serverTile } from "../settings/sections.ts";
import { WorkOptions } from "./WorkOptions.tsx";
import { outOnReply, workingOn, type WorkChoice } from "../utils/workIn.ts";
import { Avatar, Button, Combobox, Icon, Input, Kbd, Menu, MenuItem, MenuLabel, MenuSeparator, Popover, type Anchor, type IconName } from "../parts/parts.tsx";
import { partCrew, ringOf } from "./CrewPicture.tsx";
import { w, a as an } from "../utils/words.ts";
import { cClass, cx, handleOf, takesQuests } from "../utils/format.ts";
// The Slack panel is fetched when it's first opened: the first screen doesn't show it.
const SlackPicker = lazyView(() => import("./SlackPicker.tsx").then((m) => ({ default: m.SlackPicker })));
export type MenuView = "main" | "crew" | "work" | "url" | "jira" | "linear" | "slack" | "notes" | "resources";
type Fly = Exclude<MenuView, "main">;

// anchor: what it opens over: the + button, or (alone) the folders label pressed.
export function AttachMenu({ S, view, setView, alone, anchor, repos, work, workLocked, workOptional, workWithout, workPlain = [], workOptIn, workWorking, onWorkAll, onWork, onBranch, onJira, onLinear, onConnectJira, onClose, onTalkTo, onPick, onPaste, onUrl, onNote, resources = [], onResource, slack, onSlack, onSlackLink }: {
  S: CampState | null;
  view: MenuView;
  setView: (v: MenuView) => void;
  alone?: boolean;                                // opened from the folders label under the message: the Folders panel by itself, without the menu
  anchor: Anchor;
  repos: RepoInfo[];                              // linked git repositories the next request could work in
  work: WorkChoice;                               // where it will, for each
  workLocked: boolean;                            // a follow-up: it stays where its conversation was
  workOptional?: boolean;                         // these are a project's folders: a conversation can be started without one
  workWithout?: string[];                         // a follow-up: the folders its conversation was started without
  workPlain?: string[];                           // the folders that aren't git repositories (they can be left out too)
  workOptIn?: boolean;                            // outside a project: no folder is used unless it's picked
  workWorking?: Record<string, string>;           // a follow-up: the branch its conversation works on, where that's a worktree
  onWorkAll?: (value: "" | "none") => void;       // leave every folder out, or use them all again
  onWork: (link: string, value: string) => void;
  onBranch?: (link: string, name: string, create: boolean) => Promise<void>;
  onJira?: (issue: TicketRef) => void;          // a Jira ticket picked to attach
  onLinear?: (issue: TicketRef) => void;        // a Linear issue picked to attach
  onConnectJira?: (tile?: string) => void;    // open Settings to link Jira (or Linear, or Slack's server: the same page), on that one's tile
  onClose: () => void;
  onTalkTo: (handle: string | null) => void;      // send straight to this crew member, by what you'd type after @ under the pack that's on; null is the Quartermaster, as usual
  onPick: (what: "files" | "folder" | "zip" | "images") => void;
  onPaste: () => void;
  onUrl: (url: string) => void;
  onNote?: (note: Note) => void;                  // one of your notes, picked to attach as a file
  resources?: ContextResource[];                  // the connectors' resources of whoever the message goes to
  onResource?: (r: ContextResource) => void;      // one picked: read when the message is sent
  slack?: SlackState | null;                      // whether Slack can be read (its MCP server): no row without a server
  onSlack?: (ref: SlackRef) => void;              // a Slack thread or message picked: read when the message is sent
  onSlackLink?: (ref: SlackRef) => void;          // a Slack thread linked to the conversation, and not read
}) {
  // The folders left out right now: chosen for the next request, or (a follow-up) by the conversation.
  const leftOutNow = [...repos.map((r) => r.link), ...workPlain].filter((l) => (workLocked ? outOnReply(work, workWithout, l) : work[l] === "none"));
  const usedNow = [...repos.map((r) => r.link), ...workPlain].filter((l) => !leftOutNow.includes(l));
  const usedRepo = repos.find((r) => r.link === usedNow[0]);
  const oneRepo = repos.length === 1 && !workPlain.length && !workOptIn; // then the row is about its branch
  const box = useRef<HTMLDivElement>(null);
  // The menu itself, once it's on the page: what a panel opens beside.
  const [menu, setMenu] = useState<HTMLDivElement | null>(null);
  const menuRef = useCallback((el: HTMLDivElement | null) => { box.current = el; setMenu(el); }, []);
  const [url, setUrl] = useState("");

  // The menu opens with the keyboard on its first row; a panel, on its first control.
  useEffect(() => {
    const first = view === "main" ? ".attach-main .pc-menu__item" : view === "notes" || view === "resources" ? ".fly button" : view === "work" ? ".fly .work-list button" : ".fly input";
    // Where to work: on the choice that's made, if there is one in view.
    ((view === "work" && box.current?.querySelector<HTMLElement>('.fly .work-list [role="radio"][aria-checked="true"]')) || box.current?.querySelector<HTMLElement>(first))?.focus();
  }, [view, menu]);

  // The menu opens upwards from the message box. It may be no taller than the room above its button, or
  // its top rows would be off the page (a short window, or the terminal open underneath).
  useEffect(() => {
    const fit = () => {
      const at = (anchor && "getBoundingClientRect" in anchor ? anchor : anchor && "current" in anchor ? anchor.current : null)?.getBoundingClientRect().top ?? 0;
      if (at > 0) box.current?.style.setProperty("--room", `${Math.max(160, Math.round(at) - 22)}px`); // less the gap over the button and the window's edge
    };
    fit();
    addEventListener("resize", fit);
    return () => removeEventListener("resize", fit);
  }, []);

  // Rows open their panel on a click, the right arrow, or a pointer that rests on them: the
  // short wait keeps a pointer crossing other rows on its way to a panel from closing it.
  const intent = useRef(0);
  const flyTo = (v: MenuView) => { window.clearTimeout(intent.current); setView(v); };
  const rest = (v: MenuView) => { window.clearTimeout(intent.current); if (v !== view) intent.current = window.setTimeout(() => setView(v), 160); };
  useEffect(() => () => window.clearTimeout(intent.current), []);
  const flyRow = (v: Fly) => ({
    "aria-haspopup": true, "aria-expanded": view === v, "data-fly": v,
    onClick: () => flyTo(v),
    onKeyDown: (ev: KeyboardEvent<HTMLButtonElement>) => { if (ev.key === "ArrowRight") { ev.preventDefault(); flyTo(v); } },
  });
  // Left arrow in a panel (not while editing text) goes back to its row.
  function onFlyKeys(ev: KeyboardEvent<HTMLDivElement>) {
    const t = ev.target as HTMLInputElement;
    if (!t.closest(".fly") || alone || ev.key !== "ArrowLeft" || ((t.tagName === "INPUT" || t.tagName === "TEXTAREA") && t.value)) return;
    const row = box.current?.querySelector<HTMLElement>(`[data-fly="${view}"]`);
    ev.preventDefault();
    flyTo("main");
    setTimeout(() => row?.focus(), 0);
  }

  // The crew panel: a box that narrows the crew as you type, with the arrows and Enter to pick.
  const crew = (S?.characters ?? []).filter(takesQuests); // (not Velocity's crew member: nobody talks a quest at them)
  const talkTo = (c: (typeof crew)[number]) => onTalkTo(c.id === crew[0]?.id ? null : handleOf(c)); // @testpilot on the starship, as the row says, not @wizard

  function submitUrl(ev: FormEvent) {
    ev.preventDefault();
    if (!url.trim()) return;
    onUrl(url.trim());
    setUrl("");
  }

  // Your notes (notes.store.ts), read when their panel is first opened.
  const noted = useNotes();
  useEffect(() => { if (view === "notes" && !noted.loaded) void loadNotes(); }, [view, noted.loaded]);
  const notes = noted.notes.filter((n) => n.text.trim());


  const showWork = repos.length > 0 || (!!workOptional && workPlain.length > 0);
  // A row that opens a panel: its icon, its words, what it's set to now (if anything), and the way out to the panel.
  const more = (now?: string) => <>{now && <span className="attach-now">{now}</span>}<Icon name="chevronRight" /></>;
  const plain = (icon: IconName, words: string, what: "files" | "folder" | "zip" | "images") => <MenuItem icon={icon} onClick={() => onPick(what)}>{words}</MenuItem>;
  const workOptions = <WorkOptions fold={repos.length + workPlain.length > 2} repos={repos} choice={work} locked={workLocked} onPick={onWork} onBranch={onBranch} canLeaveOut={workOptional} without={workWithout} plain={workPlain} onPickAll={onWorkAll} optIn={workOptIn} working={workWorking} />;
  // Opened from the folders label: the Folders panel by itself, where the menu would be.
  if (alone && view === "work") {
    return (
      <Popover open anchor={anchor} placement="top-start" plate initialFocus={false} closeOnPick={false} onClose={onClose} role="dialog" label="Where to work" className="fly fly-wide work-fly">
        <div ref={box}>{workOptions}</div>
      </Popover>
    );
  }
  // A panel beside the menu, hanging from its top: the catalog's Popover, which keeps it on the page. Escape
  // closes the whole menu and gives the keyboard back to the button it opened from; the menu is not "outside".
  const backToButton = () => (anchor instanceof Element ? anchor : anchor && "current" in anchor ? anchor.current : null) as HTMLElement | null;
  const fly = (label: string, children: ReactNode, wide?: string) => (
    <Popover open anchor={menu} placement="right-start" plate initialFocus={false} closeOnPick={false} role="dialog" label={label} className={cx("fly", wide)}
      onClose={(why) => { if (why === "escape") { onClose(); backToButton()?.focus?.(); } }}>
      {children}
    </Popover>
  );
  return (
    <Popover open anchor={anchor} placement="top-start" initialFocus={false} closeOnPick={false} onClose={onClose}>
      <div className="attach-menu" ref={menuRef} onKeyDown={onFlyKeys} onMouseLeave={() => window.clearTimeout(intent.current)}
        onMouseOver={(ev) => { const item = (ev.target as HTMLElement).closest<HTMLElement>(".attach-main .pc-menu__item"); if (item) rest((item.dataset.fly as MenuView | undefined) ?? "main"); }}>
        <Menu label="Attach" className="attach-main">
          <MenuLabel>Attach</MenuLabel>
          {plain("file", "Files…", "files")}
          {plain("folder", "Folder…", "folder")}
          {plain("layers", "Folder from .zip…", "zip")}
          {plain("image", "Images…", "images")}
          <MenuItem icon="copy" onClick={onPaste}>Paste image</MenuItem>
          <MenuItem icon="link" {...flyRow("url")} meta={more()}>URL</MenuItem>
          {/* A tracker has a row only while it's linked: one that isn't is linked from Connectors, not from here. */}
          {onJira && S?.jira?.connected && <MenuItem icon="check" {...flyRow("jira")} meta={more()}>Jira ticket</MenuItem>}
          {onLinear && S?.linear?.connected && <MenuItem icon="check" {...flyRow("linear")} meta={more()}>Linear issue</MenuItem>}
          {/* Slack has a row while the outpost has its MCP server, signed in to or not: the panel says which. */}
          {onSlack && slack && slack.state !== "none" && <MenuItem icon="at" {...flyRow("slack")} meta={more()}>Slack thread</MenuItem>}
          {onNote && <MenuItem icon="note" {...flyRow("notes")} meta={more()}>Note</MenuItem>}
          {onResource && resources.length > 0 && <MenuItem icon="plug" {...flyRow("resources")} meta={more()}>From a connector</MenuItem>}
          {/* Who answers and where they work: one group, below what's attached. */}
          {(crew.length > 1 || showWork) && <MenuSeparator />}
          {crew.length > 1 && <MenuItem icon="users" {...flyRow("crew")} meta={more()}>{w("Crew")}</MenuItem>}
          {showWork && (
            <MenuItem icon={oneRepo ? "branch" : "folder"} {...flyRow("work")} meta={more(!usedNow.length ? "none used"
              : oneRepo ? workingOn(repos[0], work[repos[0].link] ?? "")
              : usedNow.length === 1 ? (usedRepo ? `${usedRepo.link} · ${workingOn(usedRepo, work[usedRepo.link] ?? "")}` : usedNow[0])
              : leftOutNow.length ? `${usedNow.length} of ${usedNow.length + leftOutNow.length} used` : `${usedNow.length} used`)}>
              {oneRepo ? "Branch" : "Folders"}
            </MenuItem>
          )}
          <MenuSeparator />
          <div className="menu-tip">Tip: type <Kbd>@</Kbd> to reference files inline.</div>
        </Menu>

        {view === "crew" && fly(`Talk to ${an("crew")} member`, <>
            <div className="fly-pad">
              <Combobox defaultOpen icon="search" label={`Find ${an("crew")} member`} placeholder={`Enter ${an("crew")} member's name`} value={null} empty={`No one in the ${w("crew")} by that name.`}
                options={crew.map((c) => ({ value: c.id, label: c.name, meta: c.id === crew[0]?.id ? undefined : `@${handleOf(c)}`,
                  mark: <Avatar crew={partCrew(c.id)} size={22} className={cClass(c.name) || undefined} {...ringOf(c.id, c.emoji)} /> }))}
                onChange={(id) => { const c = crew.find((x) => x.id === id); if (c) talkTo(c); }} />
            </div>
            <div className="fly-foot" aria-hidden="true"><span><Kbd>↑↓</Kbd> Navigate</span><span><Kbd>↵</Kbd> Select</span><span><Kbd>esc</Kbd> Dismiss</span></div>
        </>)}

        {view === "work" && fly("Where to work", workOptions, "fly-wide work-fly")}

        {view === "url" && fly("Attach a link", <>
            <div className="fly-head">Attach a link</div>
            <form className="fly-form" onSubmit={submitUrl}>
              <Input placeholder="https://…" aria-label="Link to attach" autoComplete="off" value={url} onChange={(ev) => setUrl(ev.target.value)} />
              <Button variant="primary" small type="submit">Attach</Button>
            </form>
            <div className="fly-foot" aria-hidden="true"><span><Kbd>↵</Kbd> Attach</span><span><Kbd>esc</Kbd> Dismiss</span></div>
        </>)}

        {view === "jira" && onJira && fly("Attach a Jira ticket", <>
            <div className="fly-head">Attach a Jira ticket <small>read when attached</small></div>
            <JiraPicker connected={!!S?.jira?.connected} onPick={(i) => { onJira(i); onClose(); }} onConnect={() => { onConnectJira?.("jira"); onClose(); }} />
        </>, "fly-wide")}

        {view === "linear" && onLinear && fly("Attach a Linear issue", <>
            <div className="fly-head">Attach a Linear issue <small>read when attached</small></div>
            <JiraPicker tracker="linear" connected={!!S?.linear?.connected} onPick={(i) => { onLinear(i); onClose(); }} onConnect={() => { onConnectJira?.("linear"); onClose(); }} />
        </>, "fly-wide")}

        {view === "slack" && onSlack && fly("Attach a Slack thread", <>
            <div className="fly-head">Attach a Slack thread <small>read when the message is sent</small></div>
            <ZoneBoundary name="The Slack panel">
              <Suspense fallback={<Skeleton label="Opening…" className="menu-skeleton"><Bone w="85%" /><Bone w="70%" /></Skeleton>}>
                <SlackPicker state={slack ?? null} onPick={(ref) => { onSlack(ref); onClose(); }} onLink={onSlackLink && ((ref) => { onSlackLink(ref); onClose(); })} onConnect={() => { onConnectJira?.(slack?.server && serverTile(slack.server)); onClose(); }} />
              </Suspense>
            </ZoneBoundary>
        </>, "fly-wide fly-slack")}

        {view === "notes" && onNote && fly("Attach a note", <>
            <div className="fly-head">Attach a note <small>as a file, as it stands now</small></div>
            {!noted.loaded ? <div className="menu-tip">Opening…</div>
              : !notes.length && <div className="menu-tip">No notes yet. Write one in the Notes panel (<Kbd>/notes</Kbd>), then attach it here.</div>}
            {notes.length > 0 && (
              <Menu label="Notes" className="fly-rows">
                {notes.map((n) => (
                  <MenuItem key={n.id} onClick={() => onNote(n)}><span className="fly-row"><b>{titleOf(n)}</b><small>{n.text.trim().slice(0, 200)}</small></span></MenuItem>
                ))}
              </Menu>
            )}
        </>)}

        {view === "resources" && onResource && fly("Attach from a connector", <>
            <div className="fly-head">Attach from a connector <small>read when the message is sent</small></div>
            <Menu label="Resources" className="fly-rows">
              {resources.map((r) => (
                <MenuItem key={`${r.server} ${r.uri}`} onClick={() => onResource(r)} title={r.uri}>
                  <span className="fly-row"><b>{r.name}</b><small>{r.server}{r.description ? ` · ${r.description}` : ""}</small></span>
                </MenuItem>
              ))}
            </Menu>
        </>)}
      </div>
    </Popover>
  );
}
