// The terminal pane along the bottom of the page: your own shell on this machine.
//
// Each tab is a session the camp server keeps (so hiding the pane, or reloading the page, doesn't
// end it); this component shows one of them through xterm.js. Output arrives over a stream from
// the camp, and what you type is sent back. New tabs start in the folder of the project you're
// in. Hide the pane with its ⌄ button or Ctrl+` and bring it back the same way. Its size is its
// zone's: drag the line beside it.

import { memo, useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { Terminal as Xterm, type ITheme } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import "@xterm/xterm/css/xterm.css";
import { api, errorText, storeGet, storeSet, termStreamUrl } from "../services/api.service.ts";
import { mayTakeKeys } from "../hooks/useKeysHeld.ts";
import { cx } from "../utils/format.ts";
import { Banner, Button, Chip, CodeBlock, Confirm, EmptyState, Icon, IconButton, Terminal as TerminalFrame, type TerminalTab } from "../parts/parts.tsx";
import { Layer } from "./Dialog.tsx";
import type { TerminalInfo, TermAction } from "../types/camp.ts";
import { w } from "../utils/words.ts";
import { LeftProcs, ProcOutput, portOf, procLabel, useCrewProcs } from "./CrewProcs.tsx";
import { SHOW_PROC, takeWanted } from "../services/bus.service.ts";

// The page allows no inline styles, except <style> elements carrying this launch's nonce (the
// camp server puts it in a <meta> tag). xterm.js writes its colours and cell sizes into style
// elements it creates itself, so from the first terminal on, style elements made by the page's
// own script get the nonce. (Under `npm run ui`, where Vite serves the page, there's no such policy, and no nonce.)
let stylesAllowed = false;
function allowTerminalStyles() {
  if (stylesAllowed) return;
  stylesAllowed = true;
  const nonce = document.querySelector<HTMLMetaElement>('meta[name="camp-style-nonce"]')?.content ?? "";
  if (!nonce || nonce === "__CAMP_NONCE__") return;
  const create = document.createElement.bind(document);
  document.createElement = ((tag: string, options?: ElementCreationOptions) => {
    const el = create(tag, options);
    if (String(tag).toLowerCase() === "style") (el as HTMLStyleElement).nonce = nonce;
    return el;
  }) as typeof document.createElement;
}
const cssVar = (name: string) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();

// Colours taken from the page's own theme, so the terminal follows light and dark.
function themeNow(): ITheme {
  return {
    background: cssVar("--bg"), foreground: cssVar("--text"), cursor: cssVar("--accent"), cursorAccent: cssVar("--bg"),
    selectionBackground: cssVar("--border-strong"),
  };
}

// The folder on show in the head, as a shell writes it: a home folder as ~ (macOS and Linux homes).
// Marked left to right, since the head cuts it from its start (terminal.css).
export const homeShort = (path: string | undefined) => path && `\u200e${path.replace(/^\/(?:Users|home)\/[^/]+(?=\/|$)/, "~")}\u200e`;

type Fit = { cols: number; rows: number };
// The size a shell starts at when nothing says how big its terminal will be.
const USUAL: Fit = { cols: 100, rows: 24 };
// About how many columns and rows fit in a terminal pane of this size, before there's a terminal in
// it to measure: its head and padding taken off, and a cell of the 13px face. A little under, never
// over: a shell told it has more columns than are drawn breaks its lines in the wrong places.
export function roughFit(width: number, height: number): Fit {
  if (!(width > 0 && height > 0)) return USUAL;
  return { cols: Math.max(20, Math.floor((width - 28) / 8)), rows: Math.max(5, Math.floor((height - 72) / 16)) };
}

// How a tab's stream to its shell stands. live: connected. lost: the camp can't be reached (it's
// restarting, or the machine slept), so the tab asks again now and then. gone: the camp is back
// and the shell isn't (shells live in the camp's memory, and end with it).
export type Link = "live" | "lost" | "gone";
// The pauses before asking again while the camp can't be reached, then this one for good: a camp
// that's down for a while is asked twice a minute, not hammered.
export const RETRY_MS = [1000, 2000, 4000, 8000, 16000];
export const RETRY_STEADY_MS = 30_000;

// One session on screen.
function TerminalView({ id, quiet, onExit, onFit, onLink, onRestart }: {
  id: string; quiet: { current: boolean }; onExit: (code: number) => void; onFit: (fit: Fit) => void; onLink: (link: Link) => void; onRestart: () => void;
}) {
  const box = useRef<HTMLDivElement>(null);
  const exited = useRef(onExit);
  exited.current = onExit;
  const fitted = useRef(onFit);
  fitted.current = onFit;
  const linked = useRef(onLink);
  linked.current = onLink;
  const [link, setLink] = useState<Link>("live");
  const tryNow = useRef<() => void>(() => {});

  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const family = cssVar("--mono") || "ui-monospace, SFMono-Regular, Menlo, monospace";
    const term = new Xterm({
      fontFamily: family, fontSize: 13, lineHeight: 1.2,
      cursorBlink: true, scrollback: 5000, theme: themeNow(), allowProposedApi: false, macOptionIsMeta: true,
    });
    const fit = new FitAddon();
    term.loadAddon(fit);
    allowTerminalStyles();
    term.open(el);

    // Keystrokes go to the camp in order, a few at a time.
    let pending = "";
    let sending = false;
    const flush = async () => {
      if (sending || !pending) return;
      sending = true;
      const data = pending;
      pending = "";
      try { await api("/api/term/input", { id, data }); } catch { /* the session is gone: its exit line says so */ }
      sending = false;
      void flush();
    };
    const typed = term.onData((d) => { pending += d; void flush(); });

    // What the session printed before now was laid out for the size its terminal was then (wider,
    // if it has been moved to a narrow zone since). So it's drawn at that size first, and the
    // terminal is fitted to its pane after: xterm then wraps the old lines as a terminal would, and
    // the shell is told its new size once, with nothing half-drawn at the wrong width.
    let caughtUp = false;
    let last = "";
    const resize = () => {
      if (!caughtUp) return;
      if (!el.clientWidth || !el.clientHeight) return; // hidden
      try { fit.fit(); } catch { return; }
      const size = `${term.cols}x${term.rows}`;
      fitted.current({ cols: term.cols, rows: term.rows });
      if (size === last) return;
      last = size;
      void api("/api/term/resize", { id, cols: term.cols, rows: term.rows }).catch(() => {});
    };
    // The pane changes size many times a second while it slides open or a line is dragged:
    // fit (and tell the shell) once it has settled.
    let settle: ReturnType<typeof setTimeout> | undefined;
    const watching = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(() => { clearTimeout(settle); settle = setTimeout(resize, 70); });
    watching?.observe(el);
    resize();
    // xterm measures its cells once, with whatever face is there: if Outpost Mono (fonts.css) is still
    // on its way, measure again once it has come, so the columns fit it. A changed family is what makes
    // xterm measure, so it's set to a fallback for a moment and back.
    let gone = false;
    void document.fonts?.load(`13px ${family}`).then(() => {
      if (gone) return;
      term.options.fontFamily = "monospace";
      term.options.fontFamily = family;
      last = "";
      resize();
    }).catch(() => {});

    const catchUp = () => { if (gone || caughtUp) return; caughtUp = true; last = ""; resize(); };
    // (If the camp never says what size the session is, the terminal is fitted anyway.)
    const waited = setTimeout(catchUp, 1500);

    // The stream failing is the camp gone (restarting, say) or this shell gone with it: an
    // EventSource can't tell which, so the stream is closed and the camp asked, after a pause
    // that grows each time it doesn't answer. Until it's back the terminal takes no typing, and
    // the tab says why.
    let stream: EventSource | null = null;
    let tries = 0;
    let retry: ReturnType<typeof setTimeout> | undefined;
    const say = (l: Link) => { if (gone) return; setLink(l); linked.current(l); term.options.disableStdin = l !== "live"; if (l !== "live") pending = ""; };
    const lose = () => {
      if (gone) return;
      stream?.close();
      stream = null;
      say("lost");
      clearTimeout(retry);
      retry = setTimeout(ask, RETRY_MS[tries++] ?? RETRY_STEADY_MS);
    };
    let asking = false;
    const ask = async () => {
      if (asking || gone) return;
      clearTimeout(retry);
      asking = true;
      let list: TerminalInfo[] | null = null;
      try { list = (await api<{ terminals: TerminalInfo[] }>("/api/term")).terminals; } catch { /* still not answering */ }
      asking = false;
      if (gone) return;
      if (!list) lose();
      else if (list.some((t) => t.id === id)) connect();
      else say("gone");
    };
    tryNow.current = () => { if (!stream) void ask(); };
    // A browser tab nobody is looking at holds no stream. A browser keeps six connections to the
    // camp between all its tabs, and a few terminals left open in background tabs would leave none
    // for Send or Stop. So the stream is put down while the tab is hidden (the shell runs on in the
    // camp) and opened when it's looked at again, when the camp sends what was printed meanwhile,
    // as it does after a dropped connection. waiting: there's a stream to open at the next look.
    let waiting = false;
    let ended = false; // the shell has ended: all it printed is on screen, and there's no more to come
    const connect = () => {
      if (document.visibilityState === "hidden") { waiting = true; return; }
      const s = new EventSource(termStreamUrl(id));
      stream = s;
      listen(s);
    };
    const looked = () => {
      if (gone) return;
      if (document.visibilityState !== "hidden") { if (waiting) { waiting = false; connect(); } }
      else if (stream && !ended) { stream.close(); stream = null; waiting = true; }
    };
    document.addEventListener("visibilitychange", looked);
    // The camp sends everything the session has printed so far each time the stream connects.
    // The first time that fills the screen; after a dropped connection it would write it all a
    // second time under what's there, so the screen is cleared for it first.
    let connected = false;
    const listen = (stream: EventSource) => {
      stream.addEventListener("size", (m) => {
        const { cols, rows } = JSON.parse((m as MessageEvent).data) as Fit;
        caughtUp = false;
        try { if (cols > 0 && rows > 0) term.resize(cols, rows); } catch { /* fitted below, all the same */ }
        // The missed output comes right behind this; once xterm has drawn it, fit.
        setTimeout(() => term.write("", catchUp), 30);
      });
      stream.addEventListener("open", () => { if (connected) term.reset(); connected = true; tries = 0; say("live"); });
      stream.addEventListener("error", lose);
      stream.addEventListener("data", (m) => term.write(JSON.parse((m as MessageEvent).data) as string));
      stream.addEventListener("exit", (m) => {
        const { code } = JSON.parse((m as MessageEvent).data) as { code: number };
        term.write(`\r\n\x1b[2m[The shell ended${code ? ` with code ${code}` : ""}. Close this tab, or open a new one.]\x1b[0m\r\n`);
        stream.close();
        ended = true;
        exited.current(code);
      });
    };
    connect();

    // Follow the page between light and dark.
    const themed = new MutationObserver(() => { term.options.theme = themeNow(); });
    themed.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
    const scheme = typeof matchMedia === "function" ? matchMedia("(prefers-color-scheme: dark)") : null;
    const onScheme = () => { term.options.theme = themeNow(); };
    scheme?.addEventListener("change", onScheme);

    if (!quiet.current && mayTakeKeys()) term.focus(); // (not when it's only come back open with the page)
    else setTimeout(() => { quiet.current = false; }, 0); // only the first terminal the panel opens with keeps quiet
    return () => {
      gone = true; clearTimeout(settle); clearTimeout(waited); clearTimeout(retry); stream?.close(); typed.dispose(); watching?.disconnect(); themed.disconnect(); scheme?.removeEventListener("change", onScheme); document.removeEventListener("visibilitychange", looked);
      term.dispose();
    };
  }, [id]);

  return (
    <>
      {link === "lost" && (
        <Banner tone="wait" title={`No connection to the ${w("camp")}`} actions={<Button small onClick={() => tryNow.current()}>Try now</Button>}>
          This terminal isn't taking typing. Trying again…
        </Banner>
      )}
      {link === "gone" && (
        <Banner tone="bad" title={`The ${w("camp")} restarted, and this terminal's shell ended with it`} actions={<Button small onClick={onRestart}>Start a new shell</Button>}>
          Nothing typed here goes anywhere.
        </Banner>
      )}
      <div className={cx("term-view", link !== "live" && "off")} ref={box} />
    </>
  );
}

// The rail the terminal leaves while hidden is in TerminalRail.tsx: it shows without loading xterm.
export { TerminalRail } from "./TerminalRail.tsx";

// What a quick action types: its commands as one line, each running only if the one before it
// succeeded, and Enter unless the action leaves that to you.
export const actionLine = (a: TermAction) => a.commands.join(" && ");
export const actionInput = (a: TermAction) => actionLine(a) + (a.ask ? "" : "\r");
// What its chip says when you rest on it.
export function actionTitle(a: TermAction, live: boolean) {
  const where = a.where === "current" ? "in this terminal" : `in a new terminal${a.folder ? `, in ${a.folder}${a.sub ? `/${a.sub}` : ""}` : ""}`;
  return live ? `${a.label} has its own tab open: click to go to it. Click again while you're there to run it again in that tab.\n\n${actionLine(a)}`
    : `${a.ask ? "Types" : "Runs"} ${where}${a.ask ? ", and waits for you to press Enter" : ""}:\n\n${a.commands.join("\n")}`;
}

// A quick action was about to type into a terminal you locked: it didn't. What now is yours to
// say: somewhere else (a new terminal, the safe way on), here after all, or nowhere.
function LockedWarning({ title, children, onNew, onHere, onCancel }: { title: string; children: ReactNode; onNew: () => void; onHere: () => void; onCancel: () => void }) {
  // The catalog's Confirm: the safe way on is the act, with the cursor on it; Esc, the scrim and Cancel cancel.
  return (
    <Layer>
      <Confirm title={title} action="Run in a new terminal" onConfirm={onNew} onCancel={onCancel}
        also={<Button onClick={onHere}>Unlock and run here</Button>}>{children}</Confirm>
    </Layer>
  );
}

const NO_ACTIONS: TermAction[] = [];

// ready: the page knows which project you're in (so the first terminal starts in the right folder).
// actions: your quick actions (Settings → Terminal), shown as chips in the header. onSetUp: open that page.
export const TerminalPanel = memo(function TerminalPanel({ project, onHide, ready = true, actions = NO_ACTIONS, onSetUp }: {
  project?: string; onHide: () => void; ready?: boolean; actions?: TermAction[]; onSetUp?: () => void;
}) {
  // You went to type somewhere else while the panel was fetched (LazyWait): its first terminal, which
  // is there only once the camp has said what's open, leaves the keyboard where you took it.
  const quiet = useRef(false);
  useEffect(() => { quiet.current = !mayTakeKeys(); }, []);
  const [tabs, setTabs] = useState<TerminalInfo[] | null>(null); // null: still asking the camp what's open
  const [active, setActive] = useState<string | null>(() => storeGet("camp-term-tab"));
  const [error, setError] = useState("");
  // The tab on show, when its stream to its shell isn't live (TerminalView): its tab says so too.
  const [cut, setCut] = useState<{ id: string; link: Link } | null>(null);
  // A crew process's tab on show instead of a shell (CrewProcs.tsx): read-only, and not remembered.
  const [procTab, setProcTab] = useState<string | null>(null);
  const crew = useCrewProcs();
  // The crew's processes fold down to one "Crew processes (n)" tab until you open them (remembered).
  const [procsOpen, setProcsOpen] = useState(() => storeGet("camp-term-procs") === "open");
  const showProcs = useCallback((on: boolean) => { setProcsOpen(on); storeSet("camp-term-procs", on ? "open" : "shut"); }, []);
  const choose = useCallback((id: string | null) => { setProcTab(null); setActive(id); if (id) storeSet("camp-term-tab", id); }, []);
  // The feed's chip asked for one (before this pane was on the page, or while it is).
  useEffect(() => {
    const take = () => { const id = takeWanted(); if (id) { setProcTab(id); setProcsOpen(true); crew.refresh(); } };
    take();
    addEventListener(SHOW_PROC, take);
    return () => removeEventListener(SHOW_PROC, take);
  }, [crew.refresh]);
  const procShown = procTab ? crew.procs.find((p) => p.id === procTab) : undefined;

  // A new shell starts at the size of the pane it's drawn in, wherever on the page that is: the
  // size the terminal on show was last fitted to, or a measure of the empty pane. A shell started
  // wider than its pane (a terminal in a narrow zone at the side) breaks its first lines.
  const lastFit = useRef<Fit | null>(null);
  const noteFit = useCallback((fit: Fit) => { lastFit.current = fit; }, []);
  const sizeNow = useCallback((): Fit => lastFit.current ?? roughFit(pane.current?.clientWidth ?? 0, pane.current?.clientHeight ?? 0), []);

  const open = useCallback(async () => {
    setError("");
    try {
      const t = await api<TerminalInfo>("/api/term/open", { project, ...sizeNow() });
      setTabs((list) => [...(list ?? []), t]);
      choose(t.id);
    } catch (e) { setError(errorText(e)); }
  }, [project, choose]);

  // Pick up the sessions the camp already has; start one if there are none.
  const started = useRef(false);
  useEffect(() => {
    if (started.current || !ready) return;
    started.current = true;
    api<{ terminals: TerminalInfo[] }>("/api/term").then((r) => {
      setTabs(r.terminals);
      if (!r.terminals.length) void open();
      else setActive((a) => (a && r.terminals.some((t) => t.id === a) ? a : r.terminals[r.terminals.length - 1].id));
    }, (e) => { setTabs([]); setError(errorText(e)); });
  }, [open, ready]);

  async function close(id: string) {
    try { await api("/api/term/close", { id }); } catch { /* already gone */ }
    setTabs((list) => {
      const next = (list ?? []).filter((t) => t.id !== id);
      if (active === id) choose(next.at(-1)?.id ?? null);
      return next;
    });
  }

  const shown = tabs?.find((t) => t.id === active) ?? tabs?.at(-1);
  const pane = useRef<HTMLDivElement>(null);
  const toKeys = () => setTimeout(() => pane.current?.querySelector<HTMLElement>(".term-view textarea")?.focus(), 0);
  // The tab a "new terminal" action opened, while its shell is still alive: its chip leads back
  // there, so a dev server isn't started twice by a second click. Clicked while you're already
  // looking at that tab, it runs again there (you can see what's going on in it).
  const liveTab = (a: TermAction) => (a.where === "new" ? tabs?.find((t) => t.action === a.label && t.exited === null) : undefined);
  // A quick action that was stopped by a lock, waiting for your answer.
  const [stopped, setStopped] = useState<{ action: TermAction; tab: TerminalInfo } | null>(null);
  const noAnswer = useCallback(() => setStopped(null), []);

  // Lock a terminal so quick actions leave it alone, or unlock it. The camp keeps it with the session.
  async function lock(id: string, on: boolean) {
    setTabs((list) => (list ?? []).map((t) => (t.id === id ? { ...t, locked: on || undefined } : t)));
    try { await api("/api/term/lock", { id, on }); } catch (e) { setError(errorText(e)); }
  }

  // how: "new" sends an "in this terminal" action to a fresh terminal instead; "here" goes ahead in a locked one.
  async function run(a: TermAction, how?: "new" | "here") {
    setError("");
    const going = liveTab(a);
    if (going && going.id !== shown?.id) { choose(going.id); return void toKeys(); }
    const here = how !== "new" && (a.where === "current" || !!going) && shown && shown.exited === null ? shown : undefined;
    // A locked terminal takes only the action that opened it. Anything else stops and asks.
    if (here?.locked && here.action !== a.label && how !== "here") return setStopped({ action: a, tab: here });
    try {
      // In this terminal, if there's one whose shell is alive; otherwise it gets a fresh one.
      if (here) await api("/api/term/input", { id: here.id, data: actionInput(a) });
      else {
        // A terminal a chip opens for itself (a dev server, say) starts locked: the other chips don't type into it.
        const made = a.where === "new" ? { folder: a.folder, sub: a.sub, title: a.label, action: a.label, locked: true } : {};
        const t = await api<TerminalInfo>("/api/term/open", { project, ...sizeNow(), ...made, type: actionInput(a) });
        setTabs((list) => [...(list ?? []), t]);
        choose(t.id);
      }
      toKeys();
    } catch (e) { setError(errorText(e)); }
  }

  // The tabs: your shells, each with its lock and its close, then (opened out) the crew's processes.
  const shellTabs: TerminalTab[] = (tabs ?? []).map((t, i) => ({
    title: t.cwd,
    label: `${i + 1}: ${t.title}${t.exited !== null ? " (ended)" : cut?.id === t.id ? (cut.link === "gone" ? " (gone)" : " (disconnected)") : ""}`,
    tools: (
      <>
        <IconButton icon={t.locked ? "lock" : "unlock"} className={cx("term-lock", t.locked && "on")} on={!!t.locked} aria-pressed={!!t.locked} label={`${t.locked ? "Unlock" : "Lock"} terminal ${i + 1}`}
          title={t.locked ? "Locked: quick actions won't type into this terminal (you still can). Click to unlock." : "Lock this terminal, so quick actions can't type into it"}
          onClick={() => lock(t.id, !t.locked)} />
        <IconButton icon="x" className="term-x" label={`Close terminal ${i + 1}`} title="Close this terminal (ends its shell)" onClick={() => close(t.id)} />
      </>
    ),
  }));
  const procs = procsOpen ? crew.procs : [];
  const procTabs: TerminalTab[] = procs.map((p) => {
    const port = portOf(p);
    return { icon: "cpu", title: `${p.command}\n\nStarted by ${p.owner.agent}, in ${p.cwd}`, label: `${procLabel(p)}${port !== undefined ? ` :${port}` : ""}${p.state !== "running" ? " (ended)" : ""}` };
  });
  const shellCount = shellTabs.length;
  // A process on show while its tabs are folded away: no tab is picked, and the fold says it's in there.
  const at = procShown ? (procsOpen ? shellCount + procs.findIndex((p) => p.id === procShown.id) : -1) : (tabs ?? []).findIndex((t) => t.id === shown?.id);
  const pick = (i: number) => { if (i < shellCount) choose((tabs ?? [])[i].id); else setProcTab(procs[i - shellCount].id); };

  return (
    // Clicking the head anywhere but on its controls hides the pane, as a drawer's head does.
    <div className="term" ref={pane} onClick={(e) => {
      const t = e.target as Element;
      if (t.closest(".pc-term__head") && !t.closest("button, a, input, select, textarea, [role=tab]")) onHide();
    }}>
      <TerminalFrame tabs={[...shellTabs, ...procTabs]} tab={at} onTab={pick} onNew={open} newLabel="New terminal"
        cwd={homeShort((procShown ?? shown)?.cwd)}
        close={<Button variant="quiet" small icon="chevron" aria-label="Hide the terminal" title="Hide the terminal (Ctrl+`). Your shells keep running." onClick={onHide} />}
        tools={(
          <>
            {crew.procs.length > 0 && (
              <Button variant="quiet" small className={cx("term-group", procsOpen && "open", !procsOpen && procShown && "selected")} aria-expanded={procsOpen}
                title={`Background processes the ${w("crew")} started. Read-only: you can watch them and stop them.\n\n${procsOpen ? "Click to fold their tabs away." : "Click to show their tabs."}`}
                onClick={() => showProcs(!procsOpen)}>
                {w("Crew")} processes ({crew.procs.length})<Icon name="chevronRight" />
              </Button>
            )}
            {(actions.length > 0 || onSetUp) && (
              <div className="term-actions" role="group" aria-label="Quick actions">
                {actions.map((a) => {
                  const live = !!liveTab(a);
                  return <Chip key={a.label} tone={live ? "busy" : "plain"} icon={a.where === "new" ? (live ? "terminal" : "plus") : undefined} title={actionTitle(a, live)} onClick={() => run(a)}>{a.label}</Chip>;
                })}
                {onSetUp && (actions.length
                  ? <IconButton icon="gear" label="Set up quick actions" title="Quick actions: your own commands as chips here, to run in this terminal or a new one. Set them up in Settings." onClick={onSetUp} />
                  : <Button variant="quiet" small icon="gear" aria-label="Set up quick actions" title="Quick actions: your own commands as chips here, to run in this terminal or a new one. Set them up in Settings." onClick={onSetUp}>Quick actions</Button>)}
              </div>
            )}
          </>
        )}>
        {error && <Banner tone="bad" title={error} />}
        <LeftProcs left={crew.left} onChanged={crew.refresh} />
        {stopped && (
          <LockedWarning title={`Terminal ${(tabs ?? []).findIndex((t) => t.id === stopped.tab.id) + 1} (${stopped.tab.title}) is locked`} onCancel={noAnswer}
            onNew={() => { const a = stopped.action; setStopped(null); void run(a, "new"); }}
            onHere={() => { const { action, tab } = stopped; setStopped(null); void lock(tab.id, false).then(() => run(action, "here")); }}>
            <p><b>{stopped.action.label}</b> wasn't run. You locked this terminal so quick actions don't type into it.</p>
            <CodeBlock lang="Command" copyLabel="Copy the command">{actionLine(stopped.action)}</CodeBlock>
          </LockedWarning>
        )}
        {procShown
          ? <ProcOutput key={procShown.id} proc={procShown} onChanged={crew.refresh} />
          : shown
          ? <TerminalView key={shown.id} id={shown.id} quiet={quiet} onFit={noteFit} onExit={(code) => setTabs((list) => (list ?? []).map((t) => (t.id === shown.id ? { ...t, exited: code } : t)))}
              onLink={(link) => setCut(link === "live" ? null : { id: shown.id, link })}
              onRestart={() => { const dead = shown.id; setCut(null); setTabs((list) => (list ?? []).filter((t) => t.id !== dead)); void open(); }} />
          : tabs && !error && <div className="term-empty"><EmptyState title="No terminal open" action={<Button small onClick={open}>Open one</Button>} /></div>}
      </TerminalFrame>
    </div>
  );
});
