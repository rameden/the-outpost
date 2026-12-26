// The star chart: every outpost on this machine, drawn as Orbit draws a camp and standing on the
// same night sky (the memory map's page, .constellation, with Orbit's star sheets and bodies). The
// sun at the middle is just the sun; every outpost is a planet on a contour line of its own, each
// treated the same, and each going slowly round the sun with its line (the stylesheet turns them:
// .hub-turn, and .hub-level to keep a planet and its name upright as it goes). Pick one to read about it in the panel, then launch it: the chart's server
// (scripts/launch.ts) starts that outpost and this page goes to it, signed in. One that's running
// glows; one that's stopped is dim.
//
// It is also the first page a newcomer sees, so under the title it says what The Outpost is, links
// the Tour, and says what to do next: make an outpost when there's none, launch one when none is
// running, or go into one that is.
//
// Launching an outpost folds the chart away into the star loop (`fold`, and the
// rules in styles/hub.css): the panels slide shut, the words lift off, the other outposts fade, the
// one launched falls into the sun, which flares as it takes it; the chart slides across into the room
// the panel leaves, then, as the release notes slide away after it, on to where the loop's gold dot
// rests, shrinking to it, so the loop comes up round it. Restarting Outpost folds it the same way.
// In the desktop app an outpost that's already running skips it: its window is just brought forward.
//
// Down its left side is the Release notes drawer (ReleaseNotes.tsx): what's changed in Outpost,
// open beside the chart or folded to a rail, like the workspace in an outpost. Updates, in the
// header, brings this checkout up to date and restarts it (Updates.tsx).

import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type FormEvent, type MouseEvent, type ReactNode } from "react";
import { Banner, Button, Dot, EmptyState, Facts, Field, IconButton, Input, Select, TextArea, Toggle } from "../parts/parts.tsx";
import { contour } from "../components/OutpostSystem.tsx";
import { cx, date, plural } from "../utils/format.ts";
import { PLANET_R, STARS, SUN_R } from "../orbit/scene.ts";
import { chart, lapOf, lineAt, toneOf } from "./chart.ts";
import { OutpostMark } from "../components/OutpostLogo.tsx";
import { ReleaseDrawer, keepNotesOpen, notesOpenAtFirst } from "./ReleaseNotes.tsx";
import { ago } from "./ago.ts";
import { UpdatesButton, UpdatesPanel } from "./Updates.tsx";
import { useUpdates } from "./hooks/useUpdates.ts";
import { StarLoop } from "../starloop/StarLoop.tsx";
import { CHART_NIGHT, SOONER, STAR_DOT, markPlace } from "../starloop/starloop.ts";
import { motionOK } from "../utils/motion.ts";
import { arrivingAt, onScreen } from "../starloop/arriving.ts";
import { chartToken, forgetChartKey, signInWith } from "./key.ts";

export type HubOutpost = {
  id: string; name: string; port: number; dir: string;
  description?: string; // what it's for, in the user's words (camp/outpost.json)
  here: boolean;      // this checkout's own outpost
  running: boolean; starting: boolean;
  ours: boolean;      // started from the chart, so the chart can stop it
  listed?: boolean;   // started again each time the chart starts, until it's stopped here
  crew: number | null; lastActive: number | null; since: number | null;
  address?: string | null; // where it is for this page, when the page came from another machine (over the network; null: nowhere that way)
  branch?: { name: string; commit: string; subject: string } | null; // the branch the chart started it on (scripts/branches.ts); none: this checkout's code
};

// A branch an outpost can be launched on, newest first (GET /api/branches): its newest commit, and
// (pulled) the commit its worktree on the chart's machine is at, which is what a launch runs.
export type HubBranch = { name: string; when: number; commit?: string; subject: string; pulled?: { commit: string; subject: string } | null };

// The box a launch on a branch waits for: what running a branch's code can do.
export const BRANCH_OK = "I understand this branch's code is untested and could break this outpost or change its data.";

// The Tour (docs/index.html). A running outpost serves it at /splash, in its own names and words;
// with none running it's the public page.
export const TOUR = "https://outpostmae.app/about";
export const tourOf = (outposts: HubOutpost[] | null, host = location.hostname) => {
  const up = outposts?.find((o) => o.running && o.address !== null);
  return !up ? TOUR : up.address ? `${up.address}splash` : `http://${host}:${up.port}/splash`;
};
// An outpost's address as the panel shows it: the one this page has for it.
const addressOf = (o: HubOutpost) => (o.address ? o.address.replace(/^https?:\/\/|\/$/g, "") : o.address === null ? "none from here" : `localhost:${o.port}`);

// The chart won't answer this page until it signs in: it has no key, or one that's no longer good
// (a browser that opened the plain address without ever having been handed a sign-in link, here
// or on another machine; the desktop app looking at another machine's chart for the first time).
export class SignInNeeded extends Error {}

async function ask<T>(path: string, body?: object): Promise<T> {
  const r = await fetch(path, {
    method: body ? "POST" : "GET",
    headers: { "x-hub-token": chartToken(), ...(body ? { "content-type": "application/json" } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const j = await r.json().catch(() => ({}));
  if (r.status === 401 && j.signIn) { forgetChartKey(); throw new SignInNeeded(typeof j.error === "string" ? j.error : "Sign in to the star chart."); }
  // (with all of the answer: a refused update says what's going, hooks/useUpdates.ts)
  if (!r.ok) throw Object.assign(new Error(typeof j.error === "string" ? j.error : `The chart's server answered ${r.status}.`), { body: j });
  return j as T;
}

const day = (t: number) => date(t);
// What an outpost's panel says of it, a label and a value a row.
function factsOf(o: HubOutpost): Array<[ReactNode, ReactNode]> {
  const mono = (text: string) => <span className="hub-mono">{text}</span>;
  return [
    ["Status", o.running ? "Running" : o.starting ? "Starting…" : "Stopped"],
    ...(o.branch ? [["Code", <span className="hub-mono" title={o.branch.subject}>{o.branch.name}{o.branch.commit ? ` · ${o.branch.commit.slice(0, 7)}` : ""}</span>] satisfies [ReactNode, ReactNode]] : []),
    ...(o.crew !== null ? [["Team", `${o.crew} ${plural(o.crew, "member")}`] satisfies [ReactNode, ReactNode]] : []),
    ["Last active", o.lastActive ? ago(o.lastActive) : "Not yet"],
    ...(o.since ? [["Made", day(o.since)] satisfies [ReactNode, ReactNode]] : []),
    ["Address", mono(addressOf(o))],
    ["Folder", mono(o.dir)],
  ];
}
const tone = (line: number) => ({ "--c": `var(--c-${toneOf(line)})` }) as CSSProperties;
const lap = (line: number) => ({ "--lap": `${lapOf(line)}s` }) as CSSProperties;
const PANEL = 400, NARROW = 760; // the panel's room beside the chart, and the width under which it sits below instead (as the stylesheet has it)
const RAIL = 30, NOTES = 380; // the release notes' rail, and their drawer's room beside it when open (.hub-notes; on a narrow page it lies over the chart)
const DOUBLE_MS = 500, DOUBLE_PX = 10; // how soon and how near a second click counts as a double-click
const windowSize = () => ({ w: window.innerWidth || 1024, h: window.innerHeight || 768 });
// The fold, from the chart to the star loop: how long until the sun is the loop's dot and the loop comes up over it,
// and how long the chart takes to come back out when the launch fails or the Back button returns to it (as styles/hub.css times them).
const FOLD_MS = 1700, UNFOLD_MS = 800;
// The desktop app's windows (desktop/), whose user agent says Electron: there an outpost opens in a window of its own.
const inDesktopApp = () => typeof navigator !== "undefined" && /\bElectron\//.test(navigator.userAgent);
type Fold = "going" | "gone" | "back";

// Orbit's sun, with its corona and dials. It is scenery: the outposts go round it.
function Sun() {
  const id = "hub-sun-glow";
  return (
    <g className="orb-sun" aria-hidden="true">
      <radialGradient id={id}><stop offset="0" className="orb-g0" /><stop offset=".3" className="orb-g1" /><stop offset="1" className="orb-g2" /></radialGradient>
      <circle className="orb-corona hub-corona" r={SUN_R * 4.8} fill={`url(#${id})`} opacity=".72" />
      <g className="hub-dials">
        <g className="orb-sun-dial"><circle r={SUN_R + 9} /></g>
        <g className="orb-sun-dial inner"><circle r={SUN_R + 4.5} /></g>
      </g>
      <circle className="orb-sun-core hub-core" r={SUN_R} />
      <circle className="hub-ripple" r={SUN_R} />
    </g>
  );
}

// An outpost as Orbit draws a planet: its halo, its disc and its initial.
function Planet({ id, name }: { id: string; name: string }) {
  return <>
    <radialGradient id={id}><stop offset="0" className="orb-g0" /><stop offset=".45" className="orb-g1" /><stop offset="1" className="orb-g2" /></radialGradient>
    <circle className="orb-halo hub-halo" r={PLANET_R * 3.6} fill={`url(#${id})`} />
    <circle className="orb-disc" r={PLANET_R} />
    <text className="orb-emoji hub-initial" y="3.7" textAnchor="middle">{name.trim().slice(0, 1).toUpperCase()}</text>
  </>;
}

export function Hub({ go = (url: string) => location.assign(url) }: { go?: (url: string) => void }) {
  const [outposts, setOutposts] = useState<HubOutpost[] | null>(null);
  const [picked, setPicked] = useState<string | null>(null);
  const [busy, setBusy] = useState<"launch" | "stop" | "new" | "main" | null>(null);
  const [launching, setLaunching] = useState<HubOutpost | null>(null); // the outpost being started: the star loop covers the wait
  const [started, setStarted] = useState<string | null>(null); // its address, once it's up: the page goes there as the loop's mark bursts
  const [error, setError] = useState("");
  const [lost, setLost] = useState(false); // the chart's server isn't answering
  const [locked, setLocked] = useState(""); // it answers, but this page has to sign in first: what to do
  const [pasted, setPasted] = useState(""); // a sign-in link pasted into that notice
  const [signingIn, setSigningIn] = useState(false);
  const [refused, setRefused] = useState(""); // why the pasted link didn't sign it in
  const [naming, setNaming] = useState(false);
  const [newName, setNewName] = useState("");
  const [newAbout, setNewAbout] = useState("");
  const nameField = useRef<HTMLInputElement>(null);
  const [notes, setNotes] = useState(notesOpenAtFirst);
  const toggleNotes = () => setNotes((on) => { keepNotesOpen(!on); return !on; });
  const updates = useUpdates(ask);
  const [updating, setUpdating] = useState(false); // the Updates panel is open
  const [branches, setBranches] = useState<HubBranch[]>([]); // the branches to launch an outpost on
  const [lookingAgain, setLookingAgain] = useState(false);
  const [feature, setFeature] = useState(false); // the panel offers a feature branch to run it on; off: it runs on main
  const [runOn, setRunOn] = useState(""); // the branch picked in the outpost's panel; "": this checkout's code (main)
  const [understood, setUnderstood] = useState(false); // the box a launch on that branch waits for
  const [pulling, setPulling] = useState(false);
  const [removing, setRemoving] = useState<"asked" | "going" | null>(null); // the picked branch's worktree: asked about, then being removed
  const lookForBranches = useCallback(async (fresh = false) => {
    if (fresh) setLookingAgain(true);
    try { setBranches((await ask<{ branches: HubBranch[] }>(`/api/branches${fresh ? "?fresh=1" : ""}`)).branches ?? []); }
    catch { /* none to pick: it runs on this checkout's code */ }
    setLookingAgain(false);
  }, []);

  const load = useCallback(async () => {
    try { setOutposts((await ask<{ outposts: HubOutpost[] }>("/api/outposts")).outposts); setLost(false); setLocked(""); }
    catch (e) { if (e instanceof SignInNeeded) setLocked(e.message); else setLost(true); }
  }, []);

  // A sign-in link pasted into the notice: traded for the key (key.ts), then the chart is read again.
  const signIn = async () => {
    setSigningIn(true); setRefused("");
    const no = await signInWith(pasted);
    setSigningIn(false);
    if (no) return setRefused(no);
    setPasted("");
    await load();
  };

  useEffect(() => {
    void load();
    const timer = setInterval(() => { if (!document.hidden) void load(); }, 2500);
    // Coming back from an outpost (the Back button) shows this page as it was left: mid-launch.
    const back = () => { setBusy(null); setStarted(null); void load(); };
    window.addEventListener("pageshow", back);
    return () => { clearInterval(timer); window.removeEventListener("pageshow", back); };
  }, [load]);

  useEffect(() => { if (naming) nameField.current?.focus(); }, [naming]);

  const ids = (outposts ?? []).map((o) => o.id).join("\n");
  const map = useMemo(() => chart(ids ? ids.split("\n") : []), [ids]);
  const sel = outposts?.find((o) => o.id === picked) ?? null;
  // Started again with the chart, and not up from it now: Stop has nothing to stop, but it can be taken off the list.
  const onList = !!sel?.listed && !sel.starting && !(sel.ours && sel.running);
  // The code an outpost's panel offers to run it on: what it runs now, at first. It opens on main,
  // with the branches behind Use a feature branch, unless it's running on one already.
  const selCode = sel?.branch?.name ?? "";
  useEffect(() => { if (picked) { setFeature(!!selCode); setRunOn(selCode); } }, [picked, selCode]);
  useEffect(() => { if (picked && feature) void lookForBranches(); }, [picked, feature, lookForBranches]);
  // A launch on a branch: ticked through each time, for the branch it's for.
  useEffect(() => { setUnderstood(false); setRemoving(null); }, [picked, runOn]);
  const onBranch = !!runOn && runOn !== selCode; // the launch picked starts it on a branch's code
  const picking = branches.find((b) => b.name === runOn) ?? null;
  // What a launch on it runs: the commit last pulled, or (none yet) the newest, fetched as it starts.
  const runs = picking ? picking.pulled ?? (picking.commit ? { commit: picking.commit, subject: picking.subject } : null) : null;
  const newer = !!(picking?.pulled && picking.commit && picking.pulled.commit !== picking.commit);
  const up = outposts?.filter((o) => o.running).length ?? 0;

  // What to do next: the outpost you were in last (or the only one), running first.
  const latest = (list: HubOutpost[]) => [...list].sort((a, b) => (b.lastActive ?? 0) - (a.lastActive ?? 0))[0];
  const next = outposts?.length ? latest(up ? outposts.filter((o) => o.running) : outposts) : undefined;
  const starting = outposts?.some((o) => o.starting) ?? false;

  const pick = (id: string) => { setPicked(id); setError(""); setNaming(false); setUpdating(false); };
  const shut = () => { setPicked(null); setNaming(false); setUpdating(false); setError(""); };
  const showUpdates = () => {
    const on = !updating;
    setUpdating(on); setNaming(false); setPicked(null); setError("");
    if (on) void updates.check(true);
  };

  // A double-click on an outpost launches it. The first click opens the panel, which moves the chart
  // over, so the second click lands where the planet was, not on it, and the browser never calls that
  // a double-click. So it's counted here by time and place: a second click soon after, close to the
  // first, unless it's on another outpost.
  const lastClick = useRef<{ id: string; t: number; x: number; y: number } | null>(null);
  const onPlanetClick = (ev: MouseEvent, o: HubOutpost) => {
    lastClick.current = { id: o.id, t: ev.timeStamp, x: ev.clientX, y: ev.clientY };
    pick(o.id);
  };
  const onAnyClick = (ev: MouseEvent) => {
    const prev = lastClick.current;
    if (!prev) return;
    const on = (ev.target as Element | null)?.closest?.("[data-outpost]")?.getAttribute("data-outpost");
    const double = ev.timeStamp - prev.t < DOUBLE_MS && Math.hypot(ev.clientX - prev.x, ev.clientY - prev.y) < DOUBLE_PX && (!on || on === prev.id);
    if (!double) return;
    lastClick.current = null;
    ev.stopPropagation(); // it's the launch, not another pick
    const o = outposts?.find((x) => x.id === prev.id);
    if (o && busy === null) void launch(o);
  };

  // Esc steps back: out of the panel that's open.
  const open = naming || updating || !!sel;
  useEffect(() => {
    if (!open) return;
    const onKey = (ev: KeyboardEvent) => { if (ev.key === "Escape") shut(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);

  // The chart fills what the panel leaves of the page: beside it on a wide page, above it on a narrow one.
  const [size, setSize] = useState(windowSize);
  useEffect(() => {
    const fit = () => setSize(windowSize());
    window.addEventListener("resize", fit);
    return () => window.removeEventListener("resize", fit);
  }, []);
  const narrow = size.w <= NARROW;
  const left = RAIL + (notes && !narrow ? NOTES : 0); // the release notes, down the left
  const room = { w: size.w - left - (open && !narrow ? PANEL : 0), h: (open && narrow ? size.h * 0.44 : size.h - 70) - 64 };
  const k = Math.min(2.4, Math.max(0.5, Math.min(room.w, room.h) / (2 * map.half)));
  const mid = { x: left + room.w / 2, y: 64 + room.h / 2 };

  // What covers the chart while something starts, and the fold that hands it over: the chart folds away
  // ("going"), the loop comes up over it once it's gone, and it unfolds ("back") if the loop goes without leaving the page.
  const cover = updates.busy === "restarting" ? "Restarting Outpost…"
    : busy === "launch" && launching ? (started || launching.running ? `Entering ${launching.name}…` : `Launching ${launching.name}…`) : null;
  const folding = cover !== null;
  const [fold, setFold] = useState<Fold | null>(null);
  useEffect(() => {
    if (folding) {
      if (!motionOK()) { setFold("gone"); return; }
      setFold("going");
      const t = setTimeout(() => setFold("gone"), FOLD_MS);
      return () => clearTimeout(t);
    }
    setFold((f) => (f && motionOK() ? "back" : null));
    const t = setTimeout(() => setFold(null), UNFOLD_MS);
    return () => clearTimeout(t);
  }, [folding]);
  // Folding, the chart moves in two: across into the room the panel leaves as it slides shut (x), then the rest of the way
  // to where the loop's gold dot rests, as the release notes slide away, shrinking to the dot's size as it goes (dx, y, k).
  const dot = markPlace(size.w, size.h);
  const freed = open && !narrow ? PANEL / 2 : 0;
  const at = fold === "going" || fold === "gone"
    ? { x: mid.x + freed, dx: dot.x - mid.x - freed, y: dot.y, k: (STAR_DOT * dot.k) / SUN_R }
    : { x: mid.x, dx: 0, y: mid.y, k };

  // A launch folds the chart into the star loop, and once the outpost is up the page goes on to it as
  // the mark bursts, where the burst carries on over the outpost's own page (starloop/arrive.ts) and
  // lets it in. In a browser that's every launch, one that's running too, since this tab is the one
  // that goes there. In the desktop app one that's running is gone into at once: it has a window of
  // its own, which is just brought forward.
  // branch: the code to run it on, when it's not what it runs now (its panel's picker); else as it is.
  // On a branch it says the box was ticked, and which commit the panel showed (commit).
  async function launch(o: HubOutpost, branch?: string, commit?: string) {
    const switching = branch !== undefined && o.running;
    const through = !o.running || !inDesktopApp() || switching;
    setBusy("launch"); setError(""); setLaunching(through ? o : null); setStarted(null);
    try {
      const { url } = await ask<{ url: string }>("/api/launch", { id: o.id, ...(branch !== undefined ? { branch: branch || null } : {}), ...(branch ? { confirmed: true, ...(commit ? { commit } : {}) } : {}) });
      if (through) setStarted(url); else go(url);
    } catch (e) { setError(e instanceof Error ? e.message : String(e)); setBusy(null); void load(); if (branch) void lookForBranches(); }
  }
  // Pull newest: the branch's worktree brought to its newest commit, for the next launch on it.
  async function pull(branch: string) {
    setPulling(true); setError("");
    try { setBranches((await ask<{ branches: HubBranch[] }>("/api/branches/pull", { branch })).branches ?? []); }
    catch (e) { setError(e instanceof Error ? e.message : String(e)); }
    setPulling(false);
  }
  // Remove: the branch's worktree on this machine taken away, with what was installed and built in
  // it (what `npm run outpost -- drop` does), once the question in its place is answered.
  async function remove(branch: string) {
    setRemoving("going"); setError("");
    try { setBranches((await ask<{ branches: HubBranch[] }>("/api/branches/drop", { branch })).branches ?? []); }
    catch (e) { setError(e instanceof Error ? e.message : String(e)); }
    setRemoving(null);
  }
  // Back to main: the panel as it opens, on main, and an outpost running on a branch started again
  // on main, here on the chart rather than gone into.
  async function backToMain(o: HubOutpost) {
    setFeature(false); setRunOn(""); setError("");
    if (!(o.running && o.ours && o.branch)) return;
    setBusy("main");
    try { await ask<{ url: string }>("/api/launch", { id: o.id, branch: null }); }
    catch (e) { setError(e instanceof Error ? e.message : String(e)); }
    setBusy(null); void load();
  }
  async function stop(o: HubOutpost) {
    setBusy("stop"); setError("");
    try { setOutposts((await ask<{ outposts: HubOutpost[] }>("/api/stop", { id: o.id })).outposts); }
    catch (e) { setError(e instanceof Error ? e.message : String(e)); }
    setBusy(null);
  }
  async function make(ev: FormEvent) {
    ev.preventDefault();
    if (!newName.trim()) return;
    setBusy("new"); setError("");
    try {
      const made = await ask<{ id: string; outposts: HubOutpost[] }>("/api/new", { name: newName, ...(newAbout.trim() ? { description: newAbout } : {}) });
      setOutposts(made.outposts); setPicked(made.id); setNaming(false); setNewName(""); setNewAbout("");
    } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
    setBusy(null);
  }

  return (
    <main className={cx("constellation", "hub", open && "has-panel", notes && "notes-open")} data-fold={fold ?? undefined} aria-label="Star chart of your outposts" onClickCapture={onAnyClick}>
      {cover && fold === "gone" && (updates.busy === "restarting" ? <StarLoop says={cover} from={SOONER} />
        : <StarLoop says={cover} from={SOONER} ready={!!started} onBurst={() => { if (started) go(arrivingAt(started, onScreen(markPlace(innerWidth, innerHeight)))); }} palette={CHART_NIGHT} />)}
      {STARS.map((_, j) => <div key={j} className={`orb-stars s${j + 1}`} aria-hidden="true" />)}
      <svg className="hub-sky">
        {/* CSS transforms rather than the attribute, so the fold can move them (styles/hub.css), in two: across, with the
            panel as it slides shut (.hub-system), then on to the dot, and down to its size (.hub-size). */}
        <g className="hub-system" style={{ transform: `translateX(${at.x.toFixed(1)}px)`, "--k": k.toFixed(4) } as CSSProperties}>
        <g className="hub-size" style={{ transform: `translate(${at.dx.toFixed(1)}px, ${at.y.toFixed(1)}px) scale(${at.k.toFixed(4)})` }}>
          {outposts && <g className="hub-fall hub-lines" aria-hidden="true">
            {Array.from({ length: map.lines }, (_, i) => <g key={i} className="hub-turn" style={lap(i)}><path className="con-line" transform={`rotate(${map.bodies.find((b) => b.line === i)?.deg ?? i * 97})`} d={contour(lineAt(i), i)} /></g>)}
            <path className="con-line hub-far" d={contour(lineAt(map.lines - 1) + 30, map.lines)} />
          </g>}
          <Sun />
          {outposts?.map((o, i) => {
            const b = map.bodies[i];
            if (!b) return null;
            const reach = PLANET_R + 6;
            return (
              <g key={o.id} className="hub-turn" style={lap(b.line)}>
              {/* what the fold moves: toward the sun, which is where this group's origin is */}
              <g className={cx("hub-fall", launching?.id === o.id && "chosen")}>
              <g className={cx("con-star", "hub-body", "orb-planet", o.running ? "st-active" : "off", o.starting && "starting", o.id === picked && "sel")}
                style={tone(b.line)} transform={`translate(${b.x.toFixed(1)} ${b.y.toFixed(1)})`} role="button" tabIndex={0} aria-pressed={o.id === picked}
                aria-label={`Outpost ${o.name}, ${o.running ? "running" : o.starting ? "starting" : "stopped"}`}
                data-outpost={o.id} onClick={(ev) => onPlanetClick(ev, o)}
                onKeyDown={(ev) => { if (ev.key === "Enter" || ev.key === " ") { ev.preventDefault(); pick(o.id); } }}>
                <g className="hub-level">
                  <circle className="con-hit" r={Math.max(reach, 22 / k)} />
                  <Planet id={`hub-glow-${i}`} name={o.name} />
                  <circle className="con-ring" r={reach} />
                  <text className="hub-name" y={reach} textAnchor="middle">{o.name}</text>
                  <text className="hub-says" y={reach} textAnchor="middle">{o.running ? "running" : o.starting ? "starting…" : "stopped"}</text>
                </g>
              </g>
              </g>
              </g>
            );
          })}
        </g>
        </g>
      </svg>

      <header className="hub-top">
        <div className="hub-title">
          <h1><OutpostMark />Outposts</h1>
          {outposts && <p>{outposts.length} {plural(outposts.length, "outpost")} · {up} running</p>}
        </div>
        <div className="hub-tools">
          <UpdatesButton u={updates} pressed={updating} onClick={showUpdates} />
          <Button small aria-pressed={naming} onClick={() => { setNaming(!naming); setPicked(null); setUpdating(false); setError(""); }}>New outpost</Button>
        </div>
      </header>

      {locked ? (
        <div className="hub-empty hub-signin">
          <div role="alert">
            {/* (The command in what the server says is kept on one line.) */}
            <EmptyState title="Sign in to the star chart">
              {locked.split(/(npm start -- --link)/).map((part, i) => (i % 2 ? <code key={i}>{part}</code> : part))}
            </EmptyState>
          </div>
          <form className="hub-new" onSubmit={(e) => { e.preventDefault(); void signIn(); }}>
            <Field label="Or paste the link it prints here">
              <Input id="hub-signin-link" className="hub-link" value={pasted} onChange={(e) => { setPasted(e.target.value); setRefused(""); }} placeholder="http://localhost:4700/#k=…" autoComplete="off" autoCapitalize="off" spellCheck={false} />
            </Field>
            {refused && <Banner tone="bad" title={refused} />}
            <Button small variant="primary" type="submit" disabled={!pasted.trim() || signingIn}>{signingIn ? "Signing in…" : "Sign in"}</Button>
          </form>
        </div>
      ) : lost ? (
        <div className="hub-empty" role="alert">
          <EmptyState title="The chart's server isn't answering">Start it again with <code>npm start</code>.</EmptyState>
        </div>
      ) : !outposts ? (
        <div className="hub-empty" role="status"><EmptyState quiet title="Reading the chart…" /></div>
      ) : null}

      {!lost && !locked && (
        <section className="hub-about" aria-label="About The Outpost">
          <p>The Outpost is a team of AI agents that works on your own machine: you ask, a lead plans the work and hands it to the team, and anything that matters waits for your OK. <a href={tourOf(outposts)} target="_blank" rel="noopener noreferrer">Take the Tour</a></p>
          {outposts && !naming && (
            <div className="hub-next" role="status">
              {!outposts.length ? <>
                <b>There are no outposts yet.</b>
                <span>Make your first one: it starts empty, with a team, memory and settings of its own.</span>
                <Button small variant="primary" onClick={() => { setNaming(true); setPicked(null); setUpdating(false); setError(""); }}>Make an outpost</Button>
              </> : !up ? <>
                <b>{starting ? "An outpost is starting…" : "No outpost is running."}</b>
                {!starting && <span>Launch one to go in: it starts, and this page takes you to it, signed in.{outposts.length > 1 ? " Or pick another on the chart." : ""}</span>}
                {!starting && next && <Button small variant="primary" disabled={busy !== null} onClick={() => void launch(next)}>{busy === "launch" ? "Launching…" : `Launch ${next.name}`}</Button>}
              </> : <>
                <b>{up} of {outposts.length} {up === 1 ? "is" : "are"} running.</b>
                <span>Go into one that's running, or pick another on the chart to launch it.</span>
                {next && <Button small variant="primary" disabled={busy !== null} onClick={() => void launch(next)}>{busy === "launch" ? "Entering…" : `Enter ${next.name}`}</Button>}
              </>}
            </div>
          )}
          {error && !open && <Banner tone="bad" title={error} />}
        </section>
      )}

      {outposts && (
        <footer className="hub-foot">
          <ul className="hub-key" aria-label="How to read the chart">
            <li><svg viewBox="-13 -8 26 16" aria-hidden="true"><g className="orb-planet st-active" style={tone(4)}><circle className="hub-key-halo" r="8" /><circle className="orb-disc" r="4.5" /></g></svg>running</li>
            <li><svg viewBox="-8 -8 16 16" aria-hidden="true"><g className="orb-planet" style={tone(4)}><circle className="orb-disc" r="4.5" /></g></svg>stopped</li>
          </ul>
          <p>Each planet is an outpost: a workspace of its own, with its own team and records.</p>
          <p className="hub-hint" aria-hidden="true">Click an outpost to read about it · double-click to launch it · Esc to step back</p>
        </footer>
      )}

      <ReleaseDrawer open={notes} onToggle={toggleNotes} ask={ask} />

      {updating ? (
        <UpdatesPanel u={updates} onClose={shut} />
      ) : naming ? (
        <aside className="hub-panel" aria-label="A new outpost">
          <header>
            <h3>A new outpost</h3>
            <IconButton icon="x" label="Close" title="Close (Esc)" onClick={shut} />
          </header>
          <div className="hub-panel-body">
            <form id="hub-new" className="hub-new" onSubmit={(ev) => void make(ev)}>
              <Field label="Name the new outpost">
                <Input id="hub-new-name" ref={nameField} value={newName} maxLength={24} placeholder="Work" autoComplete="off" onChange={(ev) => setNewName(ev.target.value)} />
              </Field>
              <Field label={<>What it's for <span className="hub-quiet">(optional)</span></>}>
                <TextArea id="hub-new-about" rows={3} maxLength={400} value={newAbout} placeholder="The payments team at Acme. Jira project PAY."
                  onChange={(ev) => setNewAbout(ev.target.value)} onKeyDown={(ev) => { if (ev.key === "Enter" && (ev.metaKey || ev.ctrlKey)) ev.currentTarget.form?.requestSubmit(); }} />
              </Field>
            </form>
            <p className="hub-quiet">It starts empty, with a team, memory, settings and keys of its own, and takes the next line out on the chart. Its team reads what it's for before every request; change it later in the outpost's Settings, General.</p>
            {error && <Banner tone="bad" title={error} />}
          </div>
          <footer>
            <Button variant="primary" type="submit" form="hub-new" disabled={busy !== null || !newName.trim()}>{busy === "new" ? "Making…" : "Make"}</Button>
            <Button onClick={shut}>Cancel</Button>
          </footer>
        </aside>
      ) : sel ? (
        <aside className="hub-panel" aria-label="The outpost you picked" style={tone(map.bodies.find((b) => b.id === sel.id)?.line ?? 0)}>
          <header>
            <Dot color="var(--c, var(--c-other))" />
            <h3>Outpost {sel.name}</h3>
            <IconButton icon="x" label="Close this outpost" title="Close (Esc)" onClick={shut} />
          </header>
          <div className="hub-panel-body" aria-live="polite">
            {sel.description && <p className="hub-text hub-purpose">{sel.description}</p>}
            <p className="hub-text">{sel.crew === null && !sel.lastActive
              ? "A new outpost: it starts empty, with its own team, memory and settings."
              : "Its team, memory, settings and keys are its own. No other outpost can read them."}</p>
            <Facts items={factsOf(sel)} />
            {sel.running && !sel.ours && <p className="hub-quiet">Started outside the chart, so it's stopped where it was started.</p>}
            {onList && <p className="hub-quiet">It's on the star chart's list, so the chart starts it again each time it starts itself{sel.running ? "" : ", even when it failed to start the last time"}.</p>}
            {feature ? (<>
              <div className="hub-run-on">
                <Field label="Feature branch">
                  <Select id="hub-run-on" value={runOn} disabled={busy !== null} onChange={(ev) => setRunOn(ev.target.value)}>
                    {!runOn && <option value="" disabled>Pick a branch</option>}
                    {runOn && !branches.some((b) => b.name === runOn) && <option value={runOn}>{runOn}</option>}
                    {branches.map((b) => <option key={b.name} value={b.name}>{b.name}</option>)}
                  </Select>
                </Field>
                <IconButton icon="refresh" label="Look for branches again" title="Look on GitHub for branches again" disabled={lookingAgain} onClick={() => void lookForBranches(true)} />
              </div>
              <div className="hub-code">
                <Button small disabled={busy !== null} onClick={() => void backToMain(sel)}>{busy === "main" ? "Going back to main…" : "Back to main"}</Button>
                {selCode && <p className="hub-quiet">Starts it again on main.</p>}
              </div>
            </>) : (
              <div className="hub-code">
                <p className="hub-text">Runs on <span className="hub-mono">main</span></p>
                <Button small disabled={busy !== null} onClick={() => setFeature(true)}>Use a feature branch</Button>
              </div>
            )}
            {runOn && <p className="hub-quiet">A branch's code against this outpost's real data: what it writes stays when it goes back to main.</p>}
            {onBranch && (
              <div className="hub-branch-test">
                {runs && <p className="hub-quiet">Runs <span className="hub-mono">{runs.commit.slice(0, 7)}</span> · {runs.subject}{picking?.pulled ? "" : " (its newest, pulled as it starts)"}</p>}
                {picking?.pulled && (removing ? (
                  <div className="hub-branch-newer">
                    <p className="hub-quiet">Remove its worktree from this machine? The packages installed and the page built in it go too. The branch itself stays, and launching on it again makes a new one.</p>
                    <Button small variant="danger" disabled={removing === "going"} onClick={() => void remove(runOn)}>{removing === "going" ? "Removing…" : "Remove worktree"}</Button>
                    <Button small variant="quiet" disabled={removing === "going"} onClick={() => setRemoving(null)}>Cancel</Button>
                  </div>
                ) : (
                  <div className="hub-branch-newer">
                    <p className="hub-quiet">{newer ? "There are newer commits on this branch. It runs what was last pulled until you pull it again." : "A worktree of it is kept on this machine until you remove it."}</p>
                    {newer && <Button small disabled={busy !== null || pulling} onClick={() => void pull(runOn)}>{pulling ? "Pulling…" : "Pull newest"}</Button>}
                    <Button small disabled={busy !== null || pulling} onClick={() => setRemoving("asked")}>Remove</Button>
                  </div>
                ))}
                <p className="hub-quiet">It's a test: once the outpost stops, it starts on this checkout's code again, and so it does after the chart restarts.</p>
                <Toggle label={BRANCH_OK} checked={understood} disabled={busy !== null} onChange={(ev) => setUnderstood(ev.target.checked)} />
              </div>
            )}
            {error && <Banner tone="bad" title={error} />}
          </div>
          <footer>
            <Button variant="primary" disabled={busy !== null || pulling || (runOn !== selCode && sel.running && !sel.ours) || (onBranch && !understood)} onClick={() => void launch(sel, runOn !== selCode ? runOn : undefined, onBranch ? runs?.commit : undefined)}>
              {busy === "launch" ? (sel.running && runOn === selCode ? "Entering…" : "Launching…")
                : runOn !== selCode ? (sel.running ? `Restart on ${runOn || "main"}` : `Launch on ${runOn || "main"}`)
                : sel.running ? "Enter" : "Launch"}
            </Button>
            {((sel.ours && sel.running) || sel.starting) && <Button disabled={busy !== null} onClick={() => void stop(sel)}>{busy === "stop" ? "Stopping…" : "Stop"}</Button>}
            {onList && <Button disabled={busy !== null} onClick={() => void stop(sel)}>{busy === "stop" ? "Taking it off…" : "Don't start it again"}</Button>}
          </footer>
        </aside>
      ) : null}
    </main>
  );
}
