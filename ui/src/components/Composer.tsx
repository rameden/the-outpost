// Where you write to the camp: the message box, attachments (files, folders, images, links,
// linked folders), @ mentions of crew and project files, and follow-ups to an earlier expedition.

import { memo, useEffect, useId, useImperativeHandle, useLayoutEffect, useRef, useState, type ClipboardEvent, type DragEvent, type FormEvent, type KeyboardEvent, type Ref } from "react";
import { MessageInput, type MessageInputHandle } from "./MessageInput.tsx";
import { api, errorText, newKey, statusOf, storeGet, storeRemove, storeSet } from "../services/api.service.ts";
import { sendOnce } from "../services/sendonce.service.ts";
import { pageCommand, pageCommands, parseCommand, say, type Sent } from "../services/bus.service.ts";
import { findCommand, isJoined, isSkill, promptValues, skillRequest } from "../../../src/shared/commands.ts";
import { loadConnectorContext, useConnectorContext } from "../stores/connectorContext.store.ts";
import { ComposerMeter } from "./ComposerMeter.tsx";
import { useFeed, type FeedStore } from "../feed/store.ts";
import type { FeedState } from "../feed/reducer.ts";
import { suggestReply } from "../feed/suggest.ts";
import { TRACKERS, type Tracker } from "../utils/tracker.ts";
import type { CampState, ContextResource, Link, PendingAttachment, SendResult, SlackRef, TicketAttached, TicketRef, Uploaded } from "../types/camp.ts";
import { isSlackDirect, NO_DIRECT, parseSlackLink, type SlackLink } from "../../../src/shared/slacklinks.ts";
import { attachSlackThread, slackThread } from "../services/slackmcp.service.ts";
import { loadSlackState, useSlackState } from "../stores/slackmcp.store.ts";
import { AttachmentChip } from "./AttachmentChip.tsx";
import { AttachMenu, type MenuView } from "./AttachMenu.tsx";
import { WorkIn } from "./WorkIn.tsx";
import { LEFT_OUT, USED, chosenWorkspaces, goneFrom, leftOut, outsideChoice, outsidePick, replyPick, usedIn, type WorkChoice } from "../utils/workIn.ts";
import { useRepos } from "../hooks/useRepos.ts";
import { useHeldUploads } from "../hooks/useHeldUploads.ts";
import { Icon } from "./bits.tsx";
import { Banner, Button, Composer as ComposerBox, Input, LinkButton, Menu, MenuItem, MenuLabel, Popover, SuggestList, type Crew } from "../parts/parts.tsx";
import { cx, handleOf, isImagePath, LEAD, leadName, takesQuests } from "../utils/format.ts";
import { w, cap, a as an } from "../utils/words.ts";
import { ChatModel } from "./ChatModel.tsx";
import { PlanPilot } from "../settings/PlanPilot.tsx";
import { ProjectPick } from "./ProjectPick.tsx";
import { tell } from "./StatusLine.tsx";
import { goalStanding, ownLine, parseTyped } from "../utils/goal.ts";
import { parseParallel, seatAt } from "../utils/parallel.ts";
import { friendlyModel } from "../utils/modelNames.ts";
import { modelListFor } from "../hooks/useModelList.ts";
import { attachInPlace, droppedFolders, folderPath, inPlacePath, isZip, MAX_ZIP, uploadFile as sendFile, uploadZip } from "../services/upload.service.ts";
import { pathOf } from "../services/desktop.service.ts";
import { isLongPaste, pastedFile, pasteSize } from "../utils/longpaste.ts";
import { noteFile } from "../stores/notes.store.ts";
import { isOutpostKey } from "../stores/tickets.store.ts";
import { StatusStack, queueBehind } from "./StatusStack.tsx";
import { NO_RECALL, pastRequests, recallStep, type Recall } from "../utils/recall.ts";
import { warmViews } from "../services/build.service.ts";
import { whichOf } from "../config/shortcuts.ts";
import { useDictate } from "./Dictate.tsx";
import { hook } from "../velocity/controls.ts";

const MAX_FOLDER_FILES = 200;
const MAX_DRAFT = 20_000; // how much of a message is kept as its draft
const NONE: PendingAttachment[] = [];
const NOWHERE = "nowhere"; // opened on a page with no message box: what's attached waits here for the first one you go to
const draftOf = (place: string) => `camp-draft:${place}`;

// What the rest of the page can ask of the composer.
export type ComposerHandle = {
  setText: (text: string) => void;               // an example prompt
  send: (text: string) => Promise<Sent>;         // a request made for you (a review's "fix these"): to the working run now, else sent as a reply. What you've typed stays put.
  attachLink: (link: Link) => void;              // "Attach" on a linked folder
  mention: (path: string) => void;               // a file or folder picked in the Files flyout
  attachJira: (issue: Pick<TicketRef, "key" | "summary">, tracker?: Tracker, at?: string) => void; // "Attach to message" on a ticket. at: the draftKey of the page you're taken to for it
  setReply: (expId: string, task: string) => void; // "Reply" on a finished expedition
  insert: (text: string) => void;                // a note's text, added after what's already written
  attachFiles: (files: File[]) => void;          // a note, attached as a file
  attachUploaded: (file: Uploaded) => void;      // a file the camp has already saved with the uploads (a browser screenshot)
  attachSlack: (ref: SlackRef, at?: string) => void; // a linked Slack thread's new replies, brought in (SlackLinks.tsx), or a thread picked in the Slack view. at: as attachJira's
  focus: () => void;
};

// A row of the @ or / list: a crew member (by their mark), a project file or folder, a command (its / is the list's),
// or a model for one of /parallel's seats (bare: it goes in after the seat's colon as it is, with no @).
type MentionItem = { value: string; label: string; hint: string; icon?: "file" | "folder"; crew?: string; bare?: true };
const CREW_IDS = ["quartermaster", "scout", "scribe", "artificer", "warden", "wizard", "surveyor"];
type Mention = { items: MentionItem[]; index: number; start: number };

// The @word the caret is in, if any: crew at the start of a message and among /parallel's seats
// (seat), project files anywhere.
function mentionToken(el: Pick<MessageInputHandle, "value" | "selectionStart">) {
  const pos = el.selectionStart;
  const before = el.value.slice(0, pos);
  const m = before.match(/(^|\s)@([\w./-]*)$/);
  if (!m) return null;
  return { query: m[2], start: pos - m[2].length - 1, atStart: before.trimStart() === "@" + m[2], seat: !!seatAt(before) };
}

// The model being typed after the colon of one of /parallel's seats, if the caret is there: what's
// typed of it, and where it starts.
function modelToken(el: Pick<MessageInputHandle, "value" | "selectionStart">) {
  const at = seatAt(el.value.slice(0, el.selectionStart));
  return at?.part === "model" ? { typed: at.typed, start: el.selectionStart - at.typed.length } : null;
}

// context: where a message goes when you haven't pressed Reply on a particular run. In a
// conversation it follows that conversation's latest run; on a new page it can name a project.
// folders: the linked folders that belong here (the "work in" picker shows only these).
// newWorktree: the project starts each new conversation in its own worktree.
// live: the conversation's run that's working right now. While it is, Send is a red Stop, and the
// menu on it says what Enter does: queue the message for when the run has finished, or steer (say
// it to the run straight away: the crew reads it on their next step). Picking one with something
// typed sends it that way too.
export type SendContext = { replyTo?: string; project?: string; placeholder?: string; folders?: string[]; newWorktree?: boolean; live?: string;
  working?: Record<string, string>;   // a conversation working in worktrees: the branch in each repository
  without?: string[] };               // a conversation started without some of its project's folders: which

// onFolders: told which linked folders are attached to the message being written (by name).
// draftKey: where you are (a conversation, a new page in a project…). What you've typed and not
// sent is kept under it in this browser, so it's still there after a reload, or when you come back.
// hidden: on a page that isn't a conversation (Projects, Jira, the wiki) there's no message box.
// It stays in the page, out of sight, so what's attached or half-written is still there when you're back.
// What's attached belongs to the draftKey it was attached at, as the text does: it's there when you come
// back, and never goes with another conversation's message. Whatever answers late (an upload, a send) is
// for where it was started, which may not be where you are by then (`here`).
// (memo: it's drawn again when what it's given changes, not each time the feed gets a word.)
// The reply the run a reply follows leads to, once it has finished well (null when there's none).
// The camp may say something of its own under the answer ("No automatic checks ran…", the review),
// so it's the last of the closing messages that leads somewhere, read back to the answer above them.
const suggestionOf = (s: FeedState, run: string | undefined): string | null => {
  const exp = run ? s.items.findLast((n) => n.kind === "exp" && n.expId === run) : undefined;
  if (exp?.kind !== "exp" || exp.end?.status !== "done") return null;
  const at = exp.nodes.findLastIndex((n) => n.kind === "msg");
  const closing = exp.nodes[at];
  const who = closing?.kind === "msg" ? closing.who : null;
  for (let i = at; i >= 0; i--) {
    const n = exp.nodes[i];
    if (n.kind !== "msg" || n.who !== who) break;
    const said = suggestReply(n.text);
    if (said) return said;
  }
  return null;
};

// projectPick: on a new conversation's page (Today too), the project it starts in, with the picker for it.
export const Composer = memo(function Composer({ S, store, refresh, ref, context, onSent, onFolders, draftKey, hidden, projectPick }: {
  hidden?: boolean; projectPick?: { current?: string; onPick: (id: string | undefined) => void; onDefault: (id: string | undefined) => void };
  S: CampState | null; store: FeedStore; refresh: () => void; patch: (fn: (s: CampState) => CampState) => void; ref: Ref<ComposerHandle>;
  context?: SendContext; onSent?: (r: SendResult) => void; onFolders?: (names: string[]) => void; draftKey?: string;
}) {
  const [text, setText] = useState("");
  // Where you are. On a page with no message box it's the last one that had it, for what's attached from there.
  const [lastPlace, setLastPlace] = useState(hidden ? NOWHERE : draftKey ?? "new:");
  const place = hidden ? lastPlace : draftKey ?? "new:";
  if (lastPlace !== place) setLastPlace(place);
  const here = useRef<string | null>(null); // the place whose message is in the box now: none while the box is out of sight
  here.current = hidden ? null : place;
  const [kept, setKept] = useState<Record<string, PendingAttachment[]>>({}); // each place's attachments
  const pending = kept[place] ?? NONE;
  useHeldUploads(Object.values(kept).flat().map((a) => a.path));
  const setPending = (fn: (list: PendingAttachment[]) => PendingAttachment[], at = place) => setKept((all) => ({ ...all, [at]: fn(all[at] ?? NONE) }));
  const everywhere = (fn: (list: PendingAttachment[]) => PendingAttachment[]) => setKept((all) => Object.fromEntries(Object.entries(all).map(([at, list]) => [at, fn(list)])));
  if (lastPlace === NOWHERE && place !== NOWHERE && kept[NOWHERE]) setKept(({ [NOWHERE]: waiting, ...all }) => ({ ...all, [place]: [...(all[place] ?? NONE), ...waiting] }));
  const [errors, setErrors] = useState<Record<string, string>>({}); // and what went wrong there
  const error = errors[place] ?? "";
  const setError = (line: string, at = place) => setErrors((all) => ((all[at] ?? "") === line ? all : { ...all, [at]: line }));
  const [pasted, setPasted] = useState<{ key: number; text: string } | null>(null); // a long paste that went in as a file, while it can still be taken back
  const [menu, setMenu] = useState<MenuView | null>(null);
  const [workAlone, setWorkAlone] = useState(false); // the Folders panel opened from its label in the bar: by itself, without the + menu
  const [mention, setMention] = useState<Mention | null>(null);
  const [reply, setReply] = useState<{ id: string; task: string } | null>(null);
  // "Reply" names a run in the conversation you pressed it in. Going anywhere else lets go of
  // it, so a message written in another conversation can't be sent to that one.
  const [repliedAt, setRepliedAt] = useState(draftKey);
  if (repliedAt !== draftKey) { setRepliedAt(draftKey); setReply(null); }
  const recall = useRef<Recall>(NO_RECALL); // which earlier message ↑ has put back (recall.ts)
  useEffect(() => { recall.current = NO_RECALL; setMention(null); }, [draftKey]);
  // One send at a time: a second Enter while the first is still on its way would start two runs.
  const sendingNow = useRef(false);
  const sendingFrom = useRef<string | null>(null); // the place it was sent from
  const [sending, setSending] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [workChoice, setWorkChoice] = useState<WorkChoice>({});
  // Outside a project: the model picked for this conversation (undefined: not touched; null: back to their own).
  const [chatModel, setChatModel] = useState<string | null | undefined>(undefined);
  // A new chat starts on the model you used last (kept in this browser), until you pick another.
  const pickChatModel = (m: string | null) => { setChatModel(m); if (m) storeSet("camp-chat-model", m); else storeRemove("camp-chat-model"); };
  // Outside a project (General, or no project at all) a conversation gets no linked folder unless
  // one is picked or attached, so there the picker is opt-in: every folder starts as not used.
  const optIn = !context?.folders;
  // Whether this is a follow-up, which stays where its conversation was working.
  const follows = reply?.id ?? context?.replyTo;
  const followsUp = !!follows;
  // A pick made on one kind of page means nothing on another: "use" in a project, "leave out" outside
  // one. A follow-up's only picks are a folder taken out of its conversation, or brought into it.
  // What you've picked goes over what the project starts with, and nothing but you takes a pick back: not
  // a list of folders that couldn't be read, nor a worktree that's gone from it (that one stops the send, below).
  const { repos, unread, failed: reposFailed, reload: reloadRepos, switchBranch } = useRepos(S?.links);
  const linked = (l: string) => !S || (S.links.some((x) => x.name === l) && (!context?.folders || context.folders.includes(l)));
  const atStart: WorkChoice = !followsUp && context?.newWorktree ? Object.fromEntries(repos.filter((r) => r.access === "write" && !!context.folders?.includes(r.link)).map((r) => [r.link, "new"])) : {};
  // A chained request: it waits for this run to finish before it starts.
  const [after, setAfter] = useState<{ id: string; name: string } | null>(null);
  // Your checkout ("") is a pick to send only where the camp would work somewhere else without being told:
  // over a new worktree the project starts with, or the worktree of the run this one waits for.
  const fits = (l: string, v: string) => (followsUp ? v === LEFT_OUT || v === USED : v ? v !== (optIn ? LEFT_OUT : USED) : !optIn && (!!atStart[l] || (!!after && repos.some((r) => r.link === l))));
  const picks: WorkChoice = Object.fromEntries(Object.entries({ ...atStart, ...workChoice }).filter(([l, v]) => fits(l, v) && linked(l)));
  const checkoutOf = (l: string) => S?.links.find((x) => x.name === l)?.path;
  const [afterOpen, setAfterOpen] = useState(false);
  const inFlight = [...(S?.running ?? []), ...(S?.queued ?? [])];
  const afterLive = after && inFlight.some((w) => w.id === after.id) ? after : null; // it finished meanwhile: nothing to wait for
  // This conversation's run is working: Send talks to it, unless you've pressed Reply on another run or chained this one.
  const live = !reply && !afterLive && context?.live && (S?.running ?? []).some((w) => w.id === context.live) ? context.live : null;
  // What the run you're replying to leads to ("Next step: …"), offered as the empty box's ghost
  // text: Tab takes it into the box (to send or change), Esc waves it off (suggest.ts).
  const suggested = useFeed(store, (s) => suggestionOf(s, context?.replyTo));
  const [waved, setWaved] = useState<string | null>(null);
  const [stopping, setStopping] = useState<string | null>(null);
  const typed = !!text.trim() || pending.length > 0;
  const offered = !typed && !text && !live && !reply && !afterLive && suggested !== waved ? suggested : null;
  // Messages queued behind the run go one after another, each after the last: find the end of the line.
  const queueEnd = (run: string) => queueBehind(S?.queued, run).at(-1)?.id ?? run;
  // While a run works, what Enter does with what you've typed: queue it for when the run has
  // finished, or steer (say it to the crew now). It starts on queue for each run.
  const [steer, setSteer] = useState(false);
  useEffect(() => { setSteer(false); }, [live]);
  async function stopLive() {
    if (!live) return;
    setStopping(live);
    try { await api("/api/stop", { id: live }); } catch (e) { setStopping(null); setError(errorText(e)); }
  }
  const [sends, setSends] = useState(0);
  // A pick belongs to the place it was made, and mustn't follow you into another conversation, project,
  // or a reply to a particular run: each starts from its own default for where to work.
  useEffect(() => {
    setWorkChoice({});
    setChatModel(undefined); // a model picked in one place doesn't follow you to another
  }, [context?.project, draftKey, reply?.id]);
  // Why a new conversation can't be sent as things stand: nobody can say where it would run. A folder no
  // read has told us about could be anything, and mustn't be taken for "your checkout".
  const unknown = !followsUp && [...(context?.folders ?? []).filter((l) => picks[l] !== LEFT_OUT), ...Object.keys(picks)].some(unread);
  const gone = followsUp || unknown ? [] : goneFrom(picks, repos);
  const stuck = unknown ? (reposFailed ? "the list of your folders couldn't be read, so there's no telling where this would run." : "still reading your folders. Try again in a moment.")
    : gone.length ? `the worktree picked for ${gone.join(" and ")} isn't there any more. Pick where to work again.` : null;
  const [heldAt, setHeldAt] = useState<string | null>(null); // where you tried to send it all the same
  if (heldAt !== null && !stuck) setHeldAt(null);
  const held = !!stuck && heldAt === place;
  const foldersMatter = !followsUp && (!!context?.folders?.length || Object.keys(picks).length > 0);

  // The draft for where you are: picked up on arriving, kept as you type, gone once it's sent.
  const drafted = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (!draftKey) return;
    const key = `camp-draft:${draftKey}`;
    if (drafted.current !== draftKey) {
      drafted.current = draftKey;
      const saved = storeGet(key) ?? "";
      if (saved !== text) return setText(saved); // kept on the next pass, once the box holds it
    }
    if (text) storeSet(key, text.slice(0, MAX_DRAFT)); else storeRemove(key);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draftKey, text]);

  const input = useRef<MessageInputHandle>(null);
  const box = useRef<HTMLDivElement>(null);
  const attachBtn = useRef<HTMLButtonElement>(null);
  const afterBtn = useRef<HTMLButtonElement>(null);
  const [workAt, setWorkAt] = useState<HTMLElement | null>(null); // the folders label the Folders panel opened from
  const mentionId = useId();
  const pickFiles = useRef<HTMLInputElement>(null);
  const pickFolder = useRef<HTMLInputElement>(null);
  const pickZip = useRef<HTMLInputElement>(null); // the folder picker can't pick a file, so a zipped folder has its own
  const pickImages = useRef<HTMLInputElement>(null);
  const batches = useRef<Record<string, string | undefined>>({}); // one upload folder per message, so one for each place
  const nextKey = useRef(0);
  const select = useRef<[number, number] | null>(null); // a selection to apply once the new text is in the box
  const mentionTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const pendingNow = useRef(pending);
  pendingNow.current = pending;
  const keptNow = useRef(kept);
  keptNow.current = kept;

  const focus = () => input.current?.focus();
  const dictate = useDictate(input, { draftKey, hidden, S });

  // Once new text is in the box, put the cursor where whoever changed it asked. (The box grows
  // with the message by itself, up to a point: see .mi in the stylesheet.)
  useLayoutEffect(() => {
    if (select.current) { input.current?.setSelectionRange(...select.current); select.current = null; }
  }, [text]);

  // ---------- Attachments ----------
  // Each is found by its key wherever it is by then: a message can move to another page (carryTo).
  const update = (key: number, change: Partial<PendingAttachment>) => everywhere((list) => list.map((a) => (a.key === key ? { ...a, ...change } : a)));
  const add = (a: Omit<PendingAttachment, "key">, at = place) => { const key = nextKey.current++; setPending((list) => [...list, { ...a, key }], at); return key; };
  const homeOf = (key: number) => Object.keys(keptNow.current).find((at) => keptNow.current[at].some((a) => a.key === key));
  const failed = (key: number, e: unknown, at = place) => { update(key, { status: "error" }); setError(errorText(e), homeOf(key) ?? at); };

  // batch: the upload folder it has to go in with others (a folder's files), whatever the message's is by then.
  async function uploadFile(key: number, file: File, relPath?: string, batch?: string) {
    const r = await sendFile(file, batch ?? batches.current[homeOf(key) ?? place], relPath);
    batches.current[homeOf(key) ?? place] = r.batch;
    return r;
  }

  async function addFiles(files: File[]) {
    setError("");
    // Every one is in the message from the start, so it can't be sent (or left) with some still to come.
    const uploads = files.map((f) => {
      const own = inPlacePath(f); // the desktop app, and a big file: attached where it is, not copied
      if (isZip(f) && !(own && f.size > MAX_ZIP)) return addZip(f); // a zip goes in as the folder it holds
      if (own) return addInPlace(own, f.name, "file");
      const key = add({ kind: "file", name: f.name, status: "uploading", image: (f.type || "").startsWith("image/") });
      return async () => {
        try { const r = await uploadFile(key, f); update(key, { path: r.path, name: r.name, status: "ready" }); }
        catch (e) { failed(key, e); }
      };
    });
    for (const upload of uploads) await upload();
  }

  // A file or folder attached by its own path (the desktop app knows it): the camp reads it where it is.
  // (This and addZip put the attachment in the message, and hand back what's left to do for it.)
  function addInPlace(path: string, name: string, kind: "file" | "folder") {
    const key = add({ kind, name, status: "uploading" });
    return async () => {
      try { const r = await attachInPlace(path); update(key, { kind: r.kind, path: r.path, name: r.name, status: "ready" }); }
      catch (e) { failed(key, e); }
    };
  }

  async function addFolder(fileList: FileList) {
    setError("");
    const own = fileList[0] ? folderPath(fileList[0]) : "";
    if (own) return addInPlace(own, fileList[0].webkitRelativePath.split("/")[0], "folder")();
    const files = [...fileList].filter((f) => !/(^|\/)(node_modules|\.git)(\/|$)|(^|\/)\.DS_Store$/.test(f.webkitRelativePath));
    if (!files.length) return;
    if (files.length > MAX_FOLDER_FILES) return setError(`That folder has ${files.length} files. Attach a folder with up to ${MAX_FOLDER_FILES}.`);
    const key = add({ kind: "folder", name: files[0].webkitRelativePath.split("/")[0], count: files.length, status: "uploading" });
    try {
      const first = await uploadFile(key, files[0], files[0].webkitRelativePath); // sets the batch folder
      for (const f of files.slice(1)) await uploadFile(key, f, f.webkitRelativePath, first.batch);
      update(key, { path: first.path.split("/").slice(0, 4).join("/"), status: "ready" }); // camp/uploads/<batch>/<folder>
    } catch (e) { failed(key, e); }
  }

  // A folder sent as a .zip: the camp unpacks it, and it's attached as that folder.
  function addZip(file: File) {
    const key = add({ kind: "folder", name: file.name.replace(/\.zip$/i, ""), status: "uploading" });
    return async () => {
      try {
        const r = await uploadZip(file, batches.current[place]);
        batches.current[place] = r.batch;
        update(key, { path: r.path, name: r.name, count: r.count, status: "ready" });
      } catch (e) { failed(key, e); }
    };
  }

  function addUrl(raw: string) {
    let url = raw.trim();
    if (!/^https?:\/\//i.test(url)) url = "https://" + url;
    try { new URL(url); } catch { return setError("That doesn't look like a link."); }
    add({ kind: "url", url, name: url.replace(/^https?:\/\//i, "").slice(0, 70), status: "ready" });
  }

  // The linked folders attached right now, for whoever wants to show them (the Files flyout).
  // (and, outside a project, the ones picked under "Where to work").
  const attachedLinks = pending.filter((a) => a.kind === "folder" && a.path?.startsWith("links/")).map((a) => a.path!.slice(6));
  const linkedNow = [...new Set([...attachedLinks, ...(usedIn(picks) ?? [])])].join("\n");
  useEffect(() => { onFolders?.(linkedNow ? linkedNow.split("\n") : []); }, [linkedNow]); // eslint-disable-line react-hooks/exhaustive-deps

  // A Jira ticket (or a Linear issue, when `tracker` says so: its key looks the same): the camp reads it now and keeps it with this message's uploads, so the crew
  // gets the ticket as it stood when you attached it.
  async function attachJira(issue: Pick<TicketRef, "key" | "summary">, tracker: Tracker = "jira", at = place) {
    setError("", at);
    const key = add({ kind: "file", name: `${issue.key} · ${issue.summary}`.slice(0, 80), status: "uploading" }, at);
    try {
      // An Outpost ticket (OP-3) is the camp's own; any other key is the tracker it was picked from.
      const r = await api<TicketAttached>(tracker === "jira" && isOutpostKey(issue.key) ? "/api/tickets/attach" : `${TRACKERS[tracker].api}/attach`, { key: issue.key, batch: batches.current[at] });
      batches.current[at] = r.batch;
      // The ticket's screenshots (an Outpost ticket's own files), each its own attachment beside it (the crew sees them).
      const shots = (r.images ?? []).map((img): PendingAttachment => ({ key: nextKey.current++, kind: "file", name: img.name, path: img.path, status: "ready", image: isImagePath(img.path) }));
      everywhere((list) => list.flatMap((a) => (a.key === key ? [{ ...a, path: r.path, status: "ready" as const }, ...shots] : [a])));
    } catch (e) { failed(key, e, at); }
  }

  // Linked folders: attached by reference (links/<name>), nothing uploaded.
  function attachLink(link: Link) {
    if (pendingNow.current.some((a) => a.path === `links/${link.name}`)) return;
    add({ kind: "folder", name: link.name, path: `links/${link.name}`, count: link.files, status: "ready" });
  }

  async function pasteFromClipboard() {
    try {
      const files: File[] = [];
      for (const item of await navigator.clipboard.read()) {
        for (const type of item.types) {
          if (!type.startsWith("image/")) continue;
          files.push(new File([await item.getType(type)], `pasted-${Date.now()}.${type.split("/")[1]}`, { type }));
        }
      }
      if (files.length) void addFiles(files);
      else setError("There's no image on the clipboard. Copy one, then try again.");
    } catch {
      setError("Couldn't read the clipboard here. Click the message box and press ⌘V (or Ctrl+V) instead.");
    }
  }

  // Text too long for the box goes in as a file, with an Undo by the box that puts it in the
  // message after all. If it can't be saved, it's pasted as it would have been.
  async function addPaste(long: string) {
    setError("");
    const file = pastedFile(long);
    const key = add({ kind: "file", name: file.name, status: "uploading" });
    setPasted({ key, text: long });
    try { const r = await uploadFile(key, file); update(key, { path: r.path, name: r.name, status: "ready" }); }
    catch { pasteFailed({ key, text: long }); }
  }
  // Put in the message it was pasted into: the box, or that place's draft when you've gone elsewhere since.
  function pasteFailed(p: { key: number; text: string }) {
    const at = homeOf(p.key);
    if (!at) return; // taken out meanwhile
    if (at === here.current) return keepPasteInline(p);
    const draft = storeGet(draftOf(at)) ?? "", whole = draft + p.text;
    storeSet(draftOf(at), whole);
    if (storeGet(draftOf(at)) !== whole) { update(p.key, { status: "error" }); return setError("What you pasted couldn't be saved. Paste it again.", at); }
    everywhere((list) => list.filter((a) => a.key !== p.key));
  }
  function keepPasteInline(p: { key: number; text: string }) {
    everywhere((list) => list.filter((a) => a.key !== p.key));
    setPasted(null);
    focus();
    input.current?.insert(p.text);
  }
  const pastedNow = pasted && pending.some((a) => a.key === pasted.key) ? pasted : null;

  // A Slack thread, or one message, picked in the + menu: it waits in the message as a chip, and is
  // read when the message is sent.
  const sameSlack = (ref: Pick<SlackRef, "channel" | "ts">) => (a: PendingAttachment) => a.slack?.channel === ref.channel && a.slack.ts === ref.ts;
  function attachSlack(ref: SlackRef, at = place) {
    setError("", at);
    if ((keptNow.current[at] ?? NONE).some(sameSlack(ref))) return;
    add({ kind: "slack", name: ref.name ? `#${ref.name}` : "Slack thread", status: "ready", slack: ref }, at);
  }
  // Linked, not read: to the conversation you're in at once, or by the first message of one not started yet.
  function linkSlack(ref: SlackRef) {
    if (!follows) return attachSlack(ref);
    setError("");
    api("/api/slack/link", { replyTo: follows, ...ref }).catch((e) => setError(errorText(e)));
  }
  // A Slack message's link, pasted by itself: a chip in its place, once Slack has said which channel
  // it's in and how many replies it has. One that can't be read (Slack not connected or signed in
  // to, a project that takes nothing of Slack's, a channel you can't see, an answer that isn't laid
  // out as known) goes into the message as the link it was, with a line saying why.
  async function addSlackLink(link: SlackLink, raw: string) {
    const ts = link.threadTs ?? link.ts!;
    setError("");
    const key = add({ kind: "slack", name: "Slack link", status: "uploading", slack: { channel: link.channel, ts, permalink: link.url } });
    // (Taken out of the message meanwhile: then there's nothing to put back, or to say.)
    const stays = (why: string) => { const home = homeOf(key); if (!home) return; pasteFailed({ key, text: raw }); setError(`${why} The link is in your message as a link.`, home); };
    try {
      const state = await loadSlackState(forProject);
      if (state.state !== "connected") return stays(state.say ?? "Slack can't be read right now.");
      if (state.held) return stays(state.held);
      const got = await slackThread(link.channel, ts);
      if ("failed" in got) return stays(`Slack couldn't read that link: ${got.failed}`);
      if ("wait" in got || "not" in got) return stays(got.say);
      if ("raw" in got) return stays("Slack's answer for that link wasn't laid out as expected.");
      update(key, { name: `#${got.channel.name}`, status: "ready", slack: { channel: link.channel, ts, permalink: link.url, name: got.channel.name, replies: got.replies } });
    } catch (e) { stays(errorText(e)); }
  }
  // The link a paste is, when it's a Slack message's link and nothing else (and not one already attached).
  const slackLinkIn = (pasted: string): SlackLink | null => {
    const link = /^\s*https:\/\/\S+\s*$/.test(pasted) ? parseSlackLink(pasted) : null;
    return link?.ts && !pendingNow.current.some(sameSlack({ channel: link.channel, ts: link.threadTs ?? link.ts })) ? link : null;
  };

  function onPaste(ev: ClipboardEvent<HTMLElement>) {
    const files = [...(ev.clipboardData?.files ?? [])];
    const long = files.length ? "" : ev.clipboardData?.getData("text/plain") ?? "";
    if (isLongPaste(long)) { ev.preventDefault(); void addPaste(long); return; }
    // (With no Slack server in this outpost a Slack link is a link like any other.)
    const slackLink = !files.length && slackNow?.state !== "none" ? slackLinkIn(long) : null;
    // (A direct message's link is pasted as it is, and says so.)
    if (slackLink && isSlackDirect(slackLink.channel)) { setError(`${NO_DIRECT} The link is in your message as a link.`); return; }
    if (slackLink) { ev.preventDefault(); void addSlackLink(slackLink, long); return; }
    if (!files.length) return;
    ev.preventDefault();
    void addFiles(files.map((f) => (f.name && f.name !== "image.png" ? f : new File([f], `pasted-${Date.now()}.${f.type.split("/")[1] || "png"}`, { type: f.type }))));
  }

  function onDragOver(ev: DragEvent) {
    if (![...ev.dataTransfer.types].includes("Files")) return;
    ev.preventDefault();
    setDragging(true);
  }
  function onDrop(ev: DragEvent) {
    ev.preventDefault();
    setDragging(false);
    // In the desktop app a dropped folder goes in where it is. In a browser it shows up empty: use Folder… for those (a .zip goes in as its folder).
    const folders = droppedFolders(ev.dataTransfer);
    const files = [...ev.dataTransfer.files].filter((f) => (f.type || f.size > 0) && !folders.some((d) => d.path === pathOf(f)));
    if (folders.length) setError("");
    for (const d of folders) void addInPlace(d.path, d.name, "folder")();
    if (files.length) void addFiles(files);
  }

  // ---------- The + menu ----------
  const closeMenu = () => setMenu(null);
  // The repositories this conversation can work in.
  const workRepos = context?.folders ? repos.filter((r) => context.folders!.includes(r.link)) : repos;
  // The folders that aren't git repositories: no branch to pick, but they can be used or left out too.
  // (One that no read has told us about yet isn't among them: nothing is said of it.)
  const plainFolders = (optIn ? (S?.links ?? []).map((l) => l.name) : context!.folders!).filter((f) => !repos.some((r) => r.link === f) && !unread(f) && !!S?.links.some((l) => l.name === f));
  const everyFolder = [...workRepos.map((r) => r.link), ...plainFolders];
  // What the picker shows. Outside a project that's "not used" for everything but what's been picked
  // or attached to the message; a pick of "use it" reads as the linked checkout.
  // On a follow-up it's only what this reply changes.
  const shownChoice = optIn && !followsUp ? outsideChoice(picks, everyFolder, attachedLinks) : picks;
  // A follow-up outside a project: everything its conversation doesn't already have is "not used".
  const followed = follows ? S?.history.conversations.find((c) => c.expeditions.includes(follows)) : undefined;
  const followedProject = followed && followed.project !== "general" ? S?.history.projects.find((p) => p.id === followed.project) : undefined;
  const there = followed && [...(followedProject?.links ?? []), ...(followed.links ?? []), ...Object.keys(followed.workspaces ?? {})].filter((l) => !followed.without?.includes(l));
  const notUsed = optIn && followsUp ? (there ? everyFolder.filter((l) => !there.includes(l)) : undefined) : context?.without;

  // Who the message goes to: the crew member it starts with (@scout …), else who the conversation
  // it follows up is with, else the lead. Their connectors' resources are in the attach menu, and
  // their prompts in the / menu.
  const lead = S?.characters[0]?.id;
  const crew = (id?: string) => (id ? S?.characters.find((c) => takesQuests(c) && (c.id === id || handleOf(c) === id))?.id : undefined);
  const toWhom = (said: string) => {
    const at = said.trim().match(/^@(\w+)/)?.[1]?.toLowerCase();
    return crew(at) || crew(followed?.agent) || lead || "quartermaster";
  };
  // "@scout " at the start of a message, when that's one of the crew: how much of the message it
  // takes up (0 when there's none). One of their connectors' prompts can follow it (@scout /server:prompt …).
  const addressed = (said: string) => {
    const m = said.match(/^\s*@(\w+)\s+/);
    return m && crew(m[1].toLowerCase()) ? m[0].length : 0;
  };
  const target = toWhom(text);
  // The project the message is for (a follow-up's is its conversation's): a confidential one leaves
  // remote connectors' resources and prompts out.
  const forProject = (followed ? followed.project : context?.project) || undefined;
  const connectorContext = useConnectorContext();
  useEffect(() => { if (S) void loadConnectorContext(target, forProject); }, [target, forProject, !!S, menu === "main"]); // eslint-disable-line react-hooks/exhaustive-deps
  // Whether Slack can be read here, and into a message for this project: asked at the same times.
  const slackNow = useSlackState(forProject);
  useEffect(() => { if (S) void loadSlackState(forProject); }, [forProject, !!S, menu === "main"]); // eslint-disable-line react-hooks/exhaustive-deps
  const resourcesHere = connectorContext.agent === target ? connectorContext.resources : [];
  // One picked: it waits in the message as a chip, and is read when the message is sent.
  const attachResource = (r: ContextResource) => {
    setError("");
    if (pendingNow.current.some((a) => a.resource?.server === r.server && a.resource.uri === r.uri)) return;
    add({ kind: "resource", name: r.name, status: "ready", resource: { server: r.server, uri: r.uri } });
  };

  const working = context?.working ?? (optIn && followed?.workspaces ? Object.fromEntries(Object.entries(followed.workspaces).map(([l, w]) => [l, w.branch])) : undefined);
  // What goes with the next message: your pick, or (on a new chat you haven't touched) the model you used last.
  const chatModelNow = chatModel !== undefined ? chatModel : !followsUp ? storeGet("camp-chat-model") ?? undefined : undefined;
  const dropLinks = (names: string[]) => setPending((list) => list.filter((a) => !(a.kind === "folder" && names.some((n) => a.path === `links/${n}`))));
  useEffect(() => {
    if (!menu) return;
    const onKey = (ev: globalThis.KeyboardEvent) => { if (ev.key === "Escape") { setMenu(null); attachBtn.current?.focus(); } };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [menu]);

  useEffect(() => { if (menu === "work") void reloadRepos(); }, [menu === "work", reloadRepos]); // eslint-disable-line react-hooks/exhaustive-deps

  // Picking the project a new conversation is in goes to that project's page for one (on Today you stay
  // where you are). The message goes along, unless one is begun there already
  // or this one is on its way.
  function carryTo(to: string) {
    if (!place.startsWith("new:") || to === place || hidden || sendingNow.current || storeGet(draftOf(to)) || keptNow.current[to]?.length) return;
    if (text) {
      storeSet(draftOf(to), text);
      if (storeGet(draftOf(to)) !== text) return; // no room to keep it: it stays where it is, attachments and all
      storeRemove(draftOf(place));
    }
    setKept((all) => ({ ...all, [place]: NONE, [to]: all[place] ?? NONE }));
    batches.current[to] = batches.current[place];
    delete batches.current[place];
  }

  function pick(what: "files" | "folder" | "zip" | "images") {
    closeMenu();
    ({ files: pickFiles, folder: pickFolder, zip: pickZip, images: pickImages })[what].current?.click();
  }


  // Text from somewhere else on the page (a note), after what's already written, a blank line between.
  function insertText(more: string) {
    const now = input.current?.value ?? text;
    const next = now.trim() ? `${now.trimEnd()}\n\n${more}` : more;
    select.current = [next.length, next.length];
    setText(next);
    focus();
  }

  // ---------- @ autocomplete ----------
  function updateMention() {
    const el = input.current;
    const t = el && mentionToken(el);
    clearTimeout(mentionTimer.current);
    // A message that starts with / is a command for the page: offer the ones that fit.
    const typed = el ? el.value.slice(0, el.selectionStart) : "";
    // After a crew member's @name it's one of their connectors' prompts, or a skill, alone: the page's own commands aren't said to anyone.
    const leadIn = addressed(typed);
    const slash = typed.slice(leadIn);
    if (el && /^\/[a-z0-9_:-]*$/.test(slash) && el.value === typed) {
      warmViews(); // the command may open one
      if (slash === "/") void loadConnectorContext(target, forProject); // a connector's prompts are / entries too: asked for again as the menu opens
      const items = pageCommands().filter((c) => (!leadIn || c.prompt || c.skill) && c.name.startsWith(slash.slice(1))).map((c) => ({ value: `/${c.name}`, label: `${c.name}${c.arg ? ` ${c.arg}` : ""}`, hint: c.brief }));
      closeMenu();
      return setMention(items.length ? { items, index: 0, start: leadIn } : null);
    }
    // After the colon of one of /parallel's seats (@wizard:) it's the model they're to answer on: the
    // list the model picker shows, without Auto, which chooses for itself.
    const model = el && S ? modelToken(el) : null;
    if (el && S && model) {
      closeMenu();
      const runtime = `${S.runtime}|${(S.providers ?? []).filter((p) => p.connected).map((p) => p.id).join(",")}`;
      mentionTimer.current = setTimeout(async () => {
        const all = await modelListFor(runtime).then((l) => l.models, () => []); // no list just now: the model is typed by hand
        if (here.current !== place || modelToken(el)?.typed !== model.typed) return; // gone elsewhere, or typed on; a newer lookup is coming
        const q = model.typed.toLowerCase();
        const items = all.map((m): MentionItem => ({ value: m.id, label: `${m.provider ? `${m.provider} · ` : ""}${friendlyModel(m.id, m.name, all)}`, hint: m.id, bare: true }))
          .filter((it) => `${it.label} ${it.value}`.toLowerCase().includes(q)).slice(0, 12);
        setMention(items.length ? { items, index: 0, start: model.start } : null);
      }, 90);
      return;
    }
    if (!el || !t) return setMention(null);
    closeMenu();
    mentionTimer.current = setTimeout(async () => {
      const q = t.query.toLowerCase();
      // Among /parallel's seats it's who can be given the brief: anyone but the lead, who compares what comes
      // back (and anyone twice: the same member on another model is a seat of their own).
      const crew: MentionItem[] = (t.atStart || t.seat) && !q.includes("/")
        ? (S?.characters ?? []).filter(takesQuests).filter((c) => !t.seat || c.id !== LEAD).filter((c) => c.id.startsWith(q) || c.name.toLowerCase().startsWith(q) || handleOf(c).startsWith(q)).map((c) => ({ value: handleOf(c), label: c.name, hint: t.seat ? "add to the review" : "talk directly", crew: c.id }))
        : [];
      let files: string[] = [];
      try { files = (await api<{ files: string[] }>(`/api/files?q=${encodeURIComponent(t.query)}`)).files; } catch { /* just the crew, then */ }
      if (here.current !== place || mentionToken(el)?.query !== t.query) return; // gone elsewhere, or typed on; a newer lookup is coming
      const items = [...crew, ...files.map((f): MentionItem => ({ value: f.replace(/\/$/, ""), label: f, hint: f.endsWith("/") ? "folder" : "", icon: f.endsWith("/") ? "folder" : "file" }))].slice(0, 12);
      setMention(items.length ? { items, index: 0, start: t.start } : null);
    }, 90);
  }
  function pickMention(i: number) {
    const el = input.current;
    const it = mention?.items[i];
    if (!el || !mention || !it) return;
    const before = el.value.slice(0, mention.start);
    const insert = it.value.startsWith("/") || it.bare ? `${it.value} ` : `@${it.value} `;
    select.current = [before.length + insert.length, before.length + insert.length];
    setText(before + insert + el.value.slice(el.selectionStart));
    setMention(null);
    focus();
  }
  // A reference to a file or folder, put where the cursor is. Names the @ form can't carry
  // (spaces, brackets) go in as a quoted path instead; the crew reads either.
  function insertRef(path: string) {
    const el = input.current;
    const now = el?.value ?? text, at = el?.selectionStart ?? now.length;
    const before = now.slice(0, at);
    const insert = (before && !/\s$/.test(before) ? " " : "") + (/^\w[\w./-]*[\w/]$/.test(path) ? `@${path}` : `\`${path}\``) + " ";
    select.current = [at + insert.length, at + insert.length];
    setText(before + insert + now.slice(el?.selectionEnd ?? at));
    setMention(null);
    focus();
  }
  useEffect(() => { if (mention) document.getElementById(`${mentionId}-${mention.index}`)?.scrollIntoView?.({ block: "nearest" }); }, [mention, mentionId]);
  useEffect(() => () => clearTimeout(mentionTimer.current), []);

  function onKeyDown(ev: KeyboardEvent<HTMLElement>) {
    if (dictate.keyDown(ev)) return; // the dictation key, held: Dictate.tsx
    if (mention?.items.length) {
      if (ev.key === "ArrowDown" || ev.key === "ArrowUp") {
        ev.preventDefault();
        const n = mention.items.length;
        return setMention({ ...mention, index: (mention.index + (ev.key === "ArrowDown" ? 1 : -1) + n) % n });
      }
      if (ev.key === "Enter" || ev.key === "Tab") { ev.preventDefault(); return pickMention(mention.index); }
      if (ev.key === "Escape") { ev.preventDefault(); return setMention(null); }
    }
    if (offered && !mention && !ev.shiftKey && !ev.metaKey && !ev.ctrlKey && !ev.altKey) {
      if (ev.key === "Tab") { ev.preventDefault(); select.current = [offered.length, offered.length]; return setText(offered); }
      if (ev.key === "Escape") { ev.preventDefault(); return setWaved(offered); }
    }
    // ↑/↓ in an empty box: your earlier messages here (recall.ts). Never while a menu is open.
    const dir = mention ? undefined : whichOf(["recall-back", "recall-on"], ev);
    if (dir && draftKey?.startsWith("c:")) {
      const box = input.current?.value ?? text;
      const step = recallStep(pastRequests(store.getState().items, draftKey.slice(2)), recall.current, box, dir === "recall-back" ? "back" : "on");
      if (step) {
        ev.preventDefault();
        recall.current = step;
        select.current = [step.shown.length, step.shown.length];
        return setText(step.shown);
      }
    }
    if (ev.key === "Enter" && !ev.shiftKey && !ev.nativeEvent.isComposing) {
      ev.preventDefault();
      // Inside a code block Enter is a new line of code. ⌘/Ctrl+Enter sends from anywhere.
      if (ev.metaKey || ev.ctrlKey || !input.current?.enterInCode()) ev.currentTarget.closest("form")?.requestSubmit();
    }
  }

  // ---------- Sending ----------
  // now: Send now, from the button's menu while a run is working. The message goes to the run straight away, instead
  // of waiting (queued) for it to finish.
  // given: a message made for you (send, on the handle), sent as it is: not what's in the box, which stays as it was.
  // One id for one attempt at sending a message, kept until it's confirmed sent. Sent with the request, it
  // lets the camp see that a second try is the same message (the answer to the first was lost) and not
  // deliver it again. Changing the words makes it a new message, with a new id.
  // Changing what's attached does too. Each place has its own, and one made for you has its own beside it.
  // So does each set of choices it's sent with (where it works, the project, the model…): the camp answers a
  // repeat with the first one's answer, which is for the first one's choices. (Only what you chose counts, not
  // what the page works out as it goes: a run that has ended meanwhile doesn't make it another message.)
  // lost: tries that got no answer, so they may have landed.
  const attempts = useRef<Record<string, { said: string; ids: Record<string, string>; lost: Set<string>; warned: Set<string> }>>({});
  function attemptFor(slot: string, message: string, files: number[], choices: string) {
    const said = `${message}\u0000${files.join()}`;
    if (attempts.current[slot]?.said !== said) attempts.current[slot] = { said, ids: {}, lost: new Set(), warned: new Set() };
    const a = attempts.current[slot];
    return {
      key: (a.ids[choices] ??= newKey()),
      // No answer, or one cut off on the way: it may be in all the same. (A refusal says it isn't.)
      failed: (e: unknown) => { if ((statusOf(e) ?? 200) < 300) a.lost.add(choices); },
      // Sent like this it would be a second message, where the first may be in. Said once for each set of choices.
      twice: () => { const ask = a.lost.size > 0 && !a.lost.has(choices) && !a.warned.has(choices); if (ask) a.warned.add(choices); return ask; },
    };
  }
  async function submit(ev: FormEvent | null, now = false, given?: string): Promise<Sent> {
    ev?.preventDefault();
    if (sendingNow.current) { // the last one hasn't landed yet (what you've typed since stays in the box)
      if (given !== undefined || sendingFrom.current !== place) setError("Your last message is still on its way. Try again in a moment.");
      return null;
    }
    if (given === undefined && pending.some((a) => a.status === "uploading")) { setError("Still uploading. It'll be ready in a moment."); return null; }
    // By the time it's answered you may be somewhere else. What's sent goes from the message it was in, there
    // and nowhere else, and only that: what you've typed or attached since stays.
    const still = () => here.current === place;
    const sayBack = (line: string) => { if (still()) tell(store, line); else store.addSys(line); };
    const forget = (files: number[] = []) => {
      const rest = (now: string) => (now.startsWith(text) ? now.slice(text.length) : now === text.slice(0, MAX_DRAFT) ? "" : now);
      const draft = rest(storeGet(draftOf(place)) ?? "");
      if (draft) storeSet(draftOf(place), draft); else storeRemove(draftOf(place)); // sent: it's no longer a draft, here or on a fresh page
      if (still()) { setText(rest); setMention(null); }
      if (files.length) everywhere((list) => list.filter((a) => !files.includes(a.key)));
    };
    const notSent = (why: string) => {
      setError(why);
      if (!still()) tell(store, `A message didn't go: ${why}${given === undefined ? " It's still in the message box where you wrote it." : ""}`, true);
      return null;
    };
    const said = (given ?? text).trim();
    // /goal, /pause, /resume: for the outpost itself (goal.ts). "/goal <what>" is also the message: it's sent as the goal.
    const typed = given === undefined ? parseTyped(said) : null;
    if (typed && typed.do !== "goal") {
      try {
        if (typed.do === "pause" || typed.do === "resume") say({ do: "command", name: typed.do, arg: typed.do === "pause" ? typed.reason : undefined });
        else {
          const goal = followed && S?.goals?.find((g) => g.thread === followed.id);
          if (typed.do === "goal-show") tell(store, goal ? `Goal: ${goal.goal} (${goalStanding(goal, !!S?.paused)})` : "No goal here. Set one with /goal and what you want reached: the work carries on until a small model judges it met.");
          else if (!followed || !goal) { setError("This conversation has no goal. Set one with /goal and what you want reached."); return null; }
          else {
            await sendOnce("/api/goal", { thread: followed.id, action: typed.do === "goal-clear" ? "clear" : "resume", ...(typed.do === "goal-resume" && typed.maxRounds ? { maxRounds: typed.maxRounds } : {}) }, typed.do === "goal-clear" ? { twice: "same" } : {});
            sayBack(typed.do === "goal-clear" ? "Goal cleared." : "Goal taken up again.");
          }
        }
        forget(); refresh();
      } catch (e) { notSent(errorText(e)); }
      return null;
    }
    // /parallel @scout @wizard:gpt-6.2-sol <brief>, or a brief that names them: the brief goes as the message and the seats beside it (parallel.ts),
    // never in front of it, where a message that starts with @name is for that one member alone.
    const panel = given === undefined ? parseParallel(said) : null;
    if (panel && panel.seats.length < 2) { setError(`/parallel is for at least two of the ${w("crew")}, or one of them on two models (@name:model): name them with @, first or in what you ask.`); return null; }
    if (panel && !panel.brief) { setError(`Say what they're to review, after the names.`); return null; }
    let message = typed ? typed.goal : panel ? panel.brief : said;
    if (typed || panel) now = false; // a goal is a turn of its own, judged when it ends, and so is a brief for several: neither is said into a run that's going
    const ready = given !== undefined ? [] : pending.filter((a) => a.status === "ready");
    const files = ready.map((a) => a.key);
    const attachments = ready.filter((a) => !a.resource && !a.slack).map(({ kind, name, path, url }) => ({ kind, name, path, url }));
    // A connector's resources, read when the message goes (below), each into a file with its uploads.
    const resources = ready.flatMap((a) => (a.resource ? [{ ...a.resource, name: a.name }] : []));
    // Slack threads, read then too.
    const slacks = ready.flatMap((a) => (a.slack && !a.slack.link ? [{ ref: a.slack, name: a.name }] : []));
    const links = ready.flatMap((a) => (a.slack?.link ? [a.slack] : [])); // linked by the send, and read by nobody
    if (!message && !attachments.length && !resources.length && !slacks.length) return null;
    setError("");
    // /new, /focus, /good…: for the page itself, not the crew.
    // After a crew member's @name, only a connector's prompt or a skill is one (@scout /server:prompt …): anything else is said to them as it is.
    // (A /parallel's brief is neither: it's for the ones named, as it's written.)
    const to = given === undefined && !panel ? message.slice(0, addressed(message)) : "";
    const asked = attachments.length || resources.length || slacks.length || given !== undefined || panel || ownLine(message) ? null : parseCommand(message.slice(to.length));
    const command = asked && (!to || pageCommand(asked.name)?.prompt || pageCommand(asked.name)?.skill) ? asked : null;
    const skill = command && pageCommand(command.name)?.skill ? findCommand(command.name, "ui") : undefined;
    // A connector's prompt (/server:prompt …): its arguments read as a command's are, and none it
    // needs left out; then it goes as a message whose attachment is the prompt, filled in by its server.
    const joined = command && pageCommand(command.name)?.prompt ? findCommand(command.name, "ui") : undefined;
    let prompt: { server: string; name: string; values: Record<string, string> } | null = null;
    if (joined && isJoined(joined)) {
      const read = promptValues(joined, command!.arg);
      if ("problem" in read) { setError(read.problem); return null; }
      prompt = { server: joined.prompt.server, name: joined.prompt.prompt, values: read.values };
      message = `${to}Run the ${prompt.server} prompt /${joined.name}, attached.`;
      now = false; // it has an attachment, so it isn't said into a run that's going
    } else if (skill && isSkill(skill)) {
      // A skill (/pr-review …): a request to its owner (or the @name you gave) naming its SKILL.md, so the run gets it in full.
      message = skillRequest(skill, command!.arg, to);
      now = false; // a run takes its skills as it starts, so it isn't said into one that's going
    } else if (command) {
      say({ do: "command", name: command.name, arg: command.arg || undefined });
      setText("");
      setMention(null);
      return null;
    }
    // One made for you goes to this conversation as it stands: its working run, else a reply to its
    // latest. What you've set up for your own message (Reply on another run, Start after…, folders) is for that one.
    const run = given === undefined ? live : context?.live && (S?.running ?? []).some((w) => w.id === context.live) ? context.live : null;
    const slot = given === undefined ? place : `${place}\u0000given`;
    const model = optIn && !followedProject ? chatModelNow : undefined;
    const attempt = attemptFor(slot, message, files, given === undefined ? JSON.stringify([Object.entries(picks).sort(([a], [b]) => (a < b ? -1 : 1)), context?.project, model, after?.id, reply?.id, typed, panel?.seats]) : "");
    if (attempt.twice()) { setError("The first try may have gone through, with what you had chosen then. Look for it before you send again: this would be a second one."); return null; }
    // Send now: say it to the run while it works.
    if (run && now) {
      if (attachments.length || resources.length || slacks.length) { setError(`${cap(an("expedition"))} that's working can't take attachments. Queue the message instead, and it goes once the ${w("expedition")} has finished.`); return null; }
      sendingNow.current = true;
      sendingFrom.current = place;
      setSending(true);
      let refused = false;
      let failed = "";
      try { await api("/api/steer", { id: run, text: message }, { key: attempt.key }); }
      // 409: the run had finished, so nothing took the message and it goes as a reply below. Any other
      // failure (the connection dropped, no answer in time) may have been after the camp took it, so
      // it isn't sent a second way: the same attempt is tried again, and the camp says if it's already in.
      catch (e) { if (statusOf(e) === 409) refused = true; else { failed = errorText(e); attempt.failed(e); } }
      sendingNow.current = false;
      setSending(false);
      if (failed) return still() ? notSent(`${failed} Your message is still here: send it again, and it won't be delivered twice.`) : notSent(failed);
      if (!refused) {
        delete attempts.current[slot];
        if (given === undefined) forget();
        return "now";
      }
      // It finished meanwhile: send it as a reply instead.
    }
    // While the run works, a message waits its turn behind it. One for someone else (@scout …) starts their own work.
    const queue = !!live && !now && (!!panel || !/^@\w+/.test(message));
    const chainTo = given !== undefined ? undefined : queue && live ? queueEnd(live) : afterLive?.id;
    // A new conversation goes only where the box says it will.
    if (stuck && !(given !== undefined && context?.replyTo)) { setHeldAt(place); return null; }
    sendingNow.current = true;
    sendingFrom.current = place;
    setSending(true);
    try {
      // Read now, as it's sent: each resource, and the prompt, as a file with this message's uploads.
      // One that can't be (a binary resource, a server that's down) stops the send and says why.
      const agent = toWhom(panel ? "" : message);
      for (const res of resources) {
        try {
          const got = await api<Uploaded & { batch: string; cut: boolean }>("/api/mcp/resource", { agent, server: res.server, uri: res.uri, project: forProject, batch: batches.current[place] });
          batches.current[place] = got.batch;
          attachments.push({ kind: "file", name: got.name, path: got.path, url: undefined });
        } catch (e) { return notSent(`${res.name} (${res.server}): ${errorText(e)}`); }
      }
      // Each Slack thread the same way: one that can't be read (Slack says to wait, the channel is gone) stops the send.
      for (const slack of slacks) {
        try {
          const got = await attachSlackThread(slack.ref, forProject, batches.current[place]);
          batches.current[place] = got.batch;
          attachments.push({ kind: "file", name: got.name, path: got.path, url: undefined });
        } catch (e) { return notSent(`${slack.name} (Slack): ${errorText(e)}`); }
      }
      if (prompt) {
        try {
          const got = await api<Uploaded & { batch: string }>("/api/mcp/prompt", { agent, server: prompt.server, name: prompt.name, args: prompt.values, project: forProject, batch: batches.current[place] });
          batches.current[place] = got.batch;
          attachments.push({ kind: "file", name: got.name, path: got.path, url: undefined });
        } catch (e) { return notSent(errorText(e)); }
      }
      const r = await api<SendResult & { steered?: boolean }>("/api/send", given !== undefined ? { text: message, attachments, ...(context?.replyTo ? { replyTo: context.replyTo } : { workspaces: chosenWorkspaces(atStart), project: context?.project }) } : { text: message, attachments, ...(chainTo ? { after: chainTo } : {}), ...(links.length ? { slack: links } : {}),
        ...(typed ? { goal: typed.maxRounds ? { maxRounds: typed.maxRounds } : true } : {}),
        ...(panel ? { panel: panel.seats } : {}),
        ...(model !== undefined ? { model } : {}),
        ...(follows ? { replyTo: follows, use: usedIn(picks), without: leftOut(picks) } : { workspaces: chosenWorkspaces(picks, checkoutOf), use: usedIn(picks), without: leftOut(picks), project: context?.project }) },
        { key: attempt.key }).catch((e) => { attempt.failed(e); throw e; });
      delete attempts.current[slot];
      if (given === undefined) { forget(files); delete batches.current[place]; }
      // The camp had already taken this one as a message to the run (an earlier try's answer was lost).
      if (r.steered) return "now";
      if (still()) onSent?.(r); // you're taken to it only from where you sent it
      setSends((n) => n + 1); // a new worktree shows up in the picker a moment later
      if (given === undefined) {
        setWorkChoice((c) => (c === workChoice ? {} : c)); // the picks were for that request: the next one starts clean
        if (still()) setChatModel(undefined); // it's the conversation's now
        setReply((now) => (now === reply ? null : now));
        setAfter((now) => (now === after ? null : now));
      }
      if (r.after) sayBack(queue ? `Queued: it goes once the ${w("expedition")} has finished.` : `Waiting: it starts when "${afterLive?.name ?? "the other work"}" has finished.`);
      else if (r.position > 0) {
        sayBack(S?.paused ? `Queued (#${r.position}): everything is paused, so it starts when you resume`
          : S?.pausedUntil
          ? `Queued (#${r.position}): it starts when your plan's limit resets`
          : `Queued (#${r.position}): ${S?.parallel ?? 3} ${w("expeditions")} are already running, so it starts when one finishes`);
      }
      refresh();
      return "sent";
    } catch (e) { return notSent(errorText(e)); }
    finally { sendingNow.current = false; setSending(false); }
  }

  useEffect(() => {
    if (!sends) return;
    const t = setTimeout(reloadRepos, 1500);
    return () => clearTimeout(t);
  }, [sends, reloadRepos]);

  useImperativeHandle(ref, () => ({
    setText: (t) => { setText(t); focus(); },
    send: (t) => submit(null, true, t),
    attachLink: (link) => { attachLink(link); focus(); },
    mention: insertRef,
    attachJira: (issue, tracker, at) => { void attachJira(issue, tracker, at); focus(); },
    setReply: (id, task) => { setReply({ id, task }); focus(); },
    insert: insertText,
    attachFiles: (files) => { void addFiles(files); focus(); },
    attachUploaded: (file) => { setError(""); add({ kind: "file", name: file.name, path: file.path, status: "ready", image: file.image }); focus(); },
    attachSlack: (ref, at) => { attachSlack(ref, at); focus(); },
    focus,
  }));

  const mentionKind = mention?.items[0]?.value.startsWith("/") ? "command" : "mention";
  const mentionLabel = mention?.items[0]?.bare ? "Models" : `Files and ${w("crew")}`;
  const packWords = { crew: w("crew"), expedition: w("expedition"), quest: w("quest"), camp: w("camp") };
  const openFolders = (at: HTMLElement) => { setMention(null); setWorkAlone(true); setWorkAt(at); setMenu(menu === "work" ? null : "work"); };
  return (
    <div className="composer" {...hook("composer")} ref={box} hidden={hidden} onDragOver={onDragOver} onDrop={onDrop}
      onDragLeave={(ev) => { if (!ev.currentTarget.contains(ev.relatedTarget as Node | null)) setDragging(false); }}>
      {/* What dictation couldn't do, floating over the box (Dictate.tsx). */}
      {dictate.problem}
      <StatusStack S={S} store={store} anchor={context?.live ?? context?.replyTo} live={context?.live && (S?.running ?? []).some((w) => w.id === context.live) ? context.live : null}
        draftKey={draftKey} refresh={refresh} />
      {reply && (
        <div className="reply-bar">
          <Icon name="reply" /><span>Following up on</span><b>{reply.task || `that ${w("expedition")}`}</b>
          <Button variant="quiet" small icon="x" aria-label="Stop following up" title="Send as a new request instead" onClick={() => setReply(null)} />
        </div>
      )}
      {afterLive && (
        <div className="reply-bar">
          <Icon name="clock" /><span>Starts after</span><b>{afterLive.name}</b>
          <Button variant="quiet" small icon="x" aria-label="Don't wait: send it now" title="Send it without waiting" onClick={() => setAfter(null)} />
        </div>
      )}
      {/* The @ and / list, over the box's left edge. The keyboard stays in the box: its arrows move the list (onKeyDown). */}
      <Popover open={!!mention} anchor={input.current?.el} placement="top-start" initialFocus={false} closeOnPick={false} onClose={() => setMention(null)}>
        {mention && (
          <SuggestList id={mentionId} kind={mentionKind} label={mentionLabel} active={mention.index}
            items={mention.items.map((it) => ({ id: it.value, label: it.label, meta: it.hint || undefined, icon: it.icon, crew: it.crew ? (CREW_IDS.includes(it.crew) ? it.crew : "other") as Crew : undefined }))}
            onPick={(it) => pickMention(mention.items.findIndex((x) => x.value === it.id))} onActive={(i) => setMention({ ...mention, index: i })} />
        )}
      </Popover>
      {menu && (
        <AttachMenu S={S} view={menu} setView={setMenu} onClose={closeMenu} alone={workAlone} anchor={workAlone && menu === "work" ? workAt : attachBtn.current}
          repos={workRepos} work={shownChoice} workLocked={followsUp} workOptional workOptIn={optIn} workWithout={notUsed} workPlain={plainFolders} workWorking={working}
          onWorkAll={(v) => {
            // A reply: take out everything the conversation has, or bring back everything it's without.
            if (followsUp) return setWorkChoice(() => Object.fromEntries(everyFolder.flatMap((l) => { const kept = replyPick(v, !!notUsed?.includes(l)); return kept ? [[l, kept]] : []; })));
            // Outside a project "none" is simply nothing picked, and nothing attached.
            if (optIn) { setWorkChoice((c) => Object.fromEntries(Object.entries(c).filter(([l]) => !everyFolder.includes(l)))); return dropLinks(everyFolder); }
            setWorkChoice((c) => { const next = { ...c }; for (const l of everyFolder) { if (v) next[l] = v; else if (next[l] === LEFT_OUT) delete next[l]; } return next; });
          }}
          onBranch={switchBranch}
          onJira={(issue) => { void attachJira(issue); focus(); }} onLinear={(issue) => { void attachJira(issue, "linear"); focus(); }} onConnectJira={(tile) => say({ do: "command", name: "connectors", arg: tile })}
          onWork={(link, v) => {
            // Outside a project the linked checkout has to be asked for ("use"), and "not used" is no pick at all.
            const kept = followsUp ? replyPick(v, !!notUsed?.includes(link)) : optIn ? outsidePick(v) : v;
            if (v === LEFT_OUT && (optIn || followsUp)) dropLinks([link]); // not used, so not attached to the message either
            // In a project "" is kept as a pick of its own: your checkout, whatever the project starts with.
            setWorkChoice((c) => { const next = { ...c }; if (kept || (!followsUp && !optIn)) next[link] = kept; else delete next[link]; return next; });
            if (everyFolder.length === 1) { closeMenu(); focus(); } // with several, you may want to set the others too
          }}
          onTalkTo={(handle) => { setText((handle ? `@${handle} ` : "") + text.replace(/^@\w+\s*/, "")); closeMenu(); focus(); }}
          onPick={pick}
          onPaste={() => { closeMenu(); void pasteFromClipboard(); }}
          onUrl={(url) => { addUrl(url); closeMenu(); focus(); }}
          onNote={(note) => { void addFiles([noteFile(note)]); closeMenu(); focus(); }}
          resources={resourcesHere} onResource={(r) => { attachResource(r); closeMenu(); focus(); }}
          slack={slackNow} onSlack={(ref) => { attachSlack(ref); focus(); }} onSlackLink={(ref) => { linkSlack(ref); focus(); }} />
      )}
      {/* The box, and one row under the text: the + menu, where and how the request goes (the project, the
          folders, the model, Start after…), the meter, then Send. While a run works Send is a red Stop, and its
          menu picks what Enter does (Queue or Steer), sending what you've typed that way if there is any. */}
      <form className="composer-form" onSubmit={(ev) => void submit(ev, !!live && steer && !/^@\w+/.test(text.trim()))}>
        <ComposerBox value={text} canSend={typed} sending={sending} dropping={dragging}
          input={<MessageInput ref={input} placeholder={offered ?? (live ? (steer ? `Steer: the ${w("crew")} reads it on their next step…` : "Queue a message for when they're done…") : context?.placeholder ?? `Ask the ${leadName()}…`)} hint={offered ? "Tab" : undefined} label={`Request for the ${w("camp")}`} value={text}
            onChange={(t) => { setText(t); updateMention(); }} onClick={updateMention} onKeyDown={onKeyDown} onPaste={onPaste} />}
          attachments={pending.length > 0 ? pending.map((a) => <AttachmentChip key={a.key} a={a} status={a.status} onRemove={() => setPending((list) => list.filter((x) => x.key !== a.key))} />) : undefined}
          onAttach={() => { setMention(null); setWorkAlone(false); setMenu(menu ? null : "main"); }} attachRef={attachBtn}
          attachProps={{ "aria-label": "Attach files, images, or links, or pick who to talk to", "aria-haspopup": "menu", "aria-expanded": !!menu }}
          tools={<>
            {/* Which project a new conversation starts in. */}
            {projectPick && S && !followsUp && <ProjectPick projects={S.history.projects} defaultId={S.history.defaultProject} {...projectPick} onPick={(id) => { carryTo(`new:${id ?? ""}`); projectPick.onPick(id); }} />}
            {/* A follow-up to a run that isn't in the record yet: nothing is known about its folders, so nothing is claimed. */}
            {!(optIn && followsUp && !there) && <WorkIn repos={workRepos} choice={shownChoice} followUp={followsUp} open={menu === "work"} working={working} without={notUsed} plain={plainFolders} optIn={optIn}
              onOpen={openFolders} />}
            {/* Outside a project you choose who answers: the model for this conversation. */}
            {S?.planAvailable && S.here && <PlanPilot />}
            {optIn && S && !followedProject && <ChatModel S={S} picked={chatModelNow} standing={followed?.model} onPick={pickChatModel} />}
            {inFlight.length > 0 && (
              <>
                <Button ref={afterBtn} variant="quiet" small icon="clock" className={cx("composer-label", afterLive && "changed")} aria-haspopup="menu" aria-expanded={afterOpen}
                  title="Chain it: have this start only once something that's running or waiting has finished. It's told what that work did, and carries on where it worked."
                  onClick={() => { setMention(null); setMenu(null); setAfterOpen((o) => !o); }}><span>{afterLive ? "After" : "Start after…"}</span></Button>
                <Popover open={afterOpen} anchor={afterBtn} placement="top-start" closeOnPick={false} onClose={() => setAfterOpen(false)}>
                  <Menu label="Start after">
                    <MenuLabel>Start this once it has finished</MenuLabel>
                    {inFlight.map((w) => {
                      const name = w.task || w.label;
                      const here = w.id === context?.replyTo;
                      return (
                        <MenuItem key={w.id} checked={afterLive?.id === w.id} meta={(S?.queued ?? []).some((q) => q.id === w.id) ? "waiting" : w.label}
                          onClick={() => { setAfter({ id: w.id, name: here ? "this conversation's current run" : name }); setAfterOpen(false); focus(); }}>
                          <span className="composer-after">{here ? "This conversation's current run" : name}</span>
                        </MenuItem>
                      );
                    })}
                    {afterLive && <MenuItem onClick={() => { setAfter(null); setAfterOpen(false); focus(); }}>Don't wait: send it now</MenuItem>}
                  </Menu>
                </Popover>
              </>
            )}
          </>}
          /* How full the conversation's context is and your plan's limit, if you've turned it on (Settings → Appearance). */
          meter={<ComposerMeter S={S} conversation={followed} />}
          /* Dictation: the mic beside Send, and beside the mic, across the foot's gap, the waveform while the box listens (Dictate.tsx). */
          talk={dictate.talk} listening={dictate.listening}
          running={!!live} onStop={() => void stopLive()} stopping={!!live && stopping === live} steer={steer} words={packWords}
          onSteer={(now) => { setSteer(now); if (typed) void submit(null, now); focus(); }}
          onSend={(said) => void submit(null, !!live && steer && !/^@\w+/.test(said.trim()))} />
      </form>
      {pastedNow && (
        <div className="paste-note" role="status">
          That was a lot to paste ({pasteSize(pastedNow.text)}), so it's attached as a file.{" "}
          <LinkButton inherit icon={false} onClick={() => keepPasteInline(pastedNow)}>Undo</LinkButton>
        </div>
      )}
      {dictate.note}
      {error && <Banner tone="bad" title={error} />}
      {(held || (reposFailed && (foldersMatter || menu === "work"))) && (
        <Banner tone={held ? "bad" : "wait"} title={held ? `Not sent: ${stuck}` : stuck ? cap(stuck) : "The list of your folders couldn't be read just now. What you chose is kept."}
          actions={reposFailed ? <Button small onClick={() => void reloadRepos()}>Try again</Button> : undefined} />
      )}
      <Input type="file" multiple hidden ref={pickFiles} onChange={(ev) => { void addFiles([...(ev.target.files ?? [])]); ev.target.value = ""; }} />
      <Input type="file" multiple hidden ref={pickFolder} {...{ webkitdirectory: "" }} onChange={(ev) => { if (ev.target.files) void addFolder(ev.target.files); ev.target.value = ""; }} />
      <Input type="file" accept=".zip,application/zip" multiple hidden ref={pickZip} onChange={(ev) => { void addFiles([...(ev.target.files ?? [])]); ev.target.value = ""; }} />
      <Input type="file" accept="image/*" multiple hidden ref={pickImages} onChange={(ev) => { void addFiles([...(ev.target.files ?? [])]); ev.target.value = ""; }} />
    </div>
  );
});
