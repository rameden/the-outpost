// Approvals away from your desk, through ntfy (https://ntfy.sh, or your own ntfy server).
// Off unless you set a topic in camp/settings.json:
//   "phone": { "topic": "camp-<long random string>", "server": "https://ntfy.sh", "approve": ["plan", "job"] }
// Subscribe to that topic in the ntfy app. You then get a notification when the camp needs a
// decision, when a scheduled job reports or fails, when a long expedition ends, and when one a
// trigger started fails however short it was. Approve / Decline buttons on the notification answer it. A decision's notification is sent under its card's id
// (ntfy's sequence id): a press takes it down, and when the card ends any other way (answered at
// your desk, its run stopped, the camp closing) one with no buttons takes its place and says so.
// That needs ntfy 2.16 or later, on the server and the app; an older one shows it as a second
// notification.
//
// What to know before turning it on:
//  - The text of each approval (the plan, the question, the command) is sent to the ntfy server.
//  - Anyone who knows the topic can read those and press the buttons, so make it long and random.
//  - Shell commands and connector writes are notify-only by default: you approve those at your
//    desk. Add "shell" or "tool" to "approve" if you want to allow them from the phone too.
//  - A phone is away from the outpost's machine: what the page refuses from another machine, the
//    phone refuses too (a yes to a job that carries a script, say), whatever "approve" lists.
//  - Mission control makes only outgoing connections for this; nothing new listens on your network.
//  - A job or a run filed under a project marked confidential (its web setting: careful, or off)
//    says that it reported, failed or ended, and nothing of what it said. (A decision's text is
//    still sent: there'd be nothing to approve without it.)
//
// A notification ntfy doesn't take is tried again when it might get through later (no network, a
// 5xx, a 429), and given up on at once when it can't (any other 4xx: the server refused it as it
// is). One given up on is named in the feed, and Settings → Phone says while they aren't getting
// through. A press is read from the reply topic over one long request; when that's opened again it
// asks for what came since the last press it read (ntfy keeps them a while), so one made while it
// was down isn't lost, and a press it has read before isn't acted on twice.

import { randomBytes } from "node:crypto";
import { emit, onEvent, type CampEvent } from "../run/events.service.js";
import { openAsks, refusedFromAway, type Question } from "../run/ask.service.js";
import { history, projectOf } from "../projects/conversations.service.js";
import { isConfidential, webAccessOf } from "../run/webaccess.service.js";
import { loadJobs, TELL_AGAIN_MS, toldOnPhone } from "../jobs/jobs.service.js";
import { failed } from "../../stores/errlog.store.js";
import { dateTime } from "../../shared/dates.js";
import { phoneSettings } from "../outposts/settings.service.js";
import { CREW } from "../crew/crew.service.js";
import { OUTPOST } from "../../config/outpost.js";
import { w } from "../crew/words.service.js";
import { markShown } from "../memory/keeping.service.js";
import { noteAsked } from "../jobs/nightshift.service.js";
import { askEnd, type AskEnd } from "../../shared/askend.js";

const DEFAULT_APPROVE = ["plan", "job", "question"];
// What goes on GitHub or Jira under your name is read and approved in mission control, whatever "approve" lists.
const AT_YOUR_DESK = ["post", "describe"];
const NONCE = randomBytes(4).toString("hex"); // replies only count for this launch's questions

type Answerer = (askId: string, answer: string) => boolean;
type Config = NonNullable<ReturnType<typeof phoneConfig>>;
type Notice = { title: string; message: string; extra?: Record<string, unknown> };
// What the bridge keeps while it runs. started: the runs under way that weren't a job's: when each
// began, who sent it and its conversation. notified: the cards that have a notification, and what
// it said. pressed: the cards answered by a press on theirs. triggers: the triggers whose runs have
// been failing, so one that fails on every item is one notification and not one an item.
type Bridge = { started: Map<string, { at: number; by?: string; thread: string }>; notified: Map<string, { title: string; body: string }>; pressed: Set<string>;
  triggers: Map<string, { times: number; bad: number; told: number }>; out: Outbox; live: Live };
// The reply stream as it stands: which topic it reads, and how to end the request (or the wait) it's
// in, so it opens again on the topic the settings name now.
type Live = { topic: string; drop: () => void };
// What a test may shorten: the waits before a refused notification is tried again, how long the
// reply stream may say nothing before it's opened again, and the first wait before a reconnect.
export type BridgeOptions = { retryMs?: readonly number[]; idleMs?: number; reconnectMs?: number; refusedMs?: number };

// Whether a phone's button may give this answer to this ask. First the rule for every answer from off
// the outpost's machine, the same one the page opened on another machine goes through
// (refusedFromAway, ask.service.ts); then the phone's own, narrower: only the kinds "approve" lists,
// never a question (it needs typing) and never what goes on GitHub as you. The buttons a notification
// carries and the presses the bridge takes are both read from here, so it never offers what it refuses.
function phoneTakes(q: Pick<Question, "kind" | "standing">, answer: "y" | "n", approve: string[]): boolean {
  return approve.includes(q.kind) && q.kind !== "question" && !AT_YOUR_DESK.includes(q.kind) && !refusedFromAway(q, answer);
}

export const DEFAULT_SERVER = "https://ntfy.sh";
export const isTopic = (topic: string) => /^[A-Za-z0-9_-]{12,64}$/.test(topic); // short topics are guessable

// The ntfy server, as an origin: http(s), a host, maybe a port, and nothing else (no user or
// password, path, query or fragment). null if it isn't one. A trailing slash is fine. Private
// addresses are allowed: your own ntfy at home is a set-up this is for, and only the camp's own
// machine can set the server (settings.routes.ts).
export function ntfyOrigin(raw: string): string | null {
  let u: URL;
  try { u = new URL(raw.trim()); } catch { return null; }
  if (u.protocol !== "https:" && u.protocol !== "http:") return null;
  if (!u.hostname || u.username || u.password || u.search || u.hash || u.pathname !== "/") return null;
  if (!/^https?:\/\/[^/?#@\s]+\/?$/i.test(raw.trim())) return null; // what URL would quietly mend (a backslash, a stray @) is refused, not mended
  return u.origin;
}

export function phoneConfig() {
  const p = phoneSettings();
  const topic = typeof p.topic === "string" ? p.topic.trim() : "";
  if (!isTopic(topic)) return null;
  const server = ntfyOrigin(p.server?.trim() || DEFAULT_SERVER);
  if (!server) return null;
  return { server, topic, approve: Array.isArray(p.approve) ? p.approve.map(String) : DEFAULT_APPROVE };
}

// "<nonce>:<ask id> <y|n>" from a notification button.
export function parseReply(message: string, nonce = NONCE): { askId: string; answer: "y" | "n" } | null {
  const m = String(message).trim().match(/^([0-9a-f]+):(ask_\d+) (y|n)$/);
  return m && m[1] === nonce ? { askId: m[2], answer: m[3] as "y" | "n" } : null;
}

// How a notification went. again: whether trying later could get it through: no network, a
// time-out, a 5xx, or a 429 or 408 (come back later). Any other 4xx is the server refusing it as it
// is (the topic, who may publish to it, its size), and it would refuse it again. after: how long
// the server asked to be left alone, in ms.
const MESSAGE_MOST = 1500; // characters of a notification: the rest is cut off
const cutMessage = (m: string) => m.replace(/\s+\n/g, "\n").slice(0, MESSAGE_MOST);
type Sent = { ok: true } | { ok: false; again: boolean; why: string; after?: number };
async function publish(cfg: Config, n: Notice): Promise<Sent> {
  let res: Response;
  try {
    res = await fetch(cfg.server, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ topic: cfg.topic, title: n.title, message: cutMessage(n.message), ...n.extra }),
      signal: AbortSignal.timeout(15_000),
      redirect: "manual", // followed, a POST can come back as a GET of some page that answers 200: nothing was published
    });
  } catch (e: any) {
    return { ok: false, again: true, why: e?.name === "TimeoutError" ? "the ntfy server didn't answer in time" : "the ntfy server couldn't be reached" };
  }
  if (res.ok) { void res.body?.cancel().catch(() => {}); return { ok: true }; }
  if (res.status >= 300 && res.status < 400) {
    void res.body?.cancel().catch(() => {});
    return { ok: false, again: false, why: `the ntfy server sent it on to another address (${res.status}), so nothing was published: check the server's address` };
  }
  let said = "";
  try { said = String(JSON.parse((await res.text()).slice(0, 2000))?.error ?? "").replace(/\s+/g, " ").slice(0, 120); } catch { /* no reason given */ }
  const secs = Number(res.headers.get("retry-after"));
  return { ok: false, again: res.status >= 500 || res.status === 429 || res.status === 408, why: `the ntfy server answered ${res.status}${said ? ` (${said})` : ""}`,
    ...(Number.isFinite(secs) && secs > 0 ? { after: Math.min(secs * 1000, 3_600_000) } : {}) };
}

// ---------- Notifications on their way ----------
// One that isn't taken is tried again after each of these waits (the same ones a chat app's
// refused post gets, gateway.service.ts), then given up on.
const RETRY_MS = [30_000, 2 * 60_000, 10 * 60_000, 30 * 60_000];
// While they aren't getting through: since when, what ntfy last said, how many were given up on
// and how many are waiting to be tried again. Kept for Settings → Phone, and gone once one is taken.
type Health = { since: string; why: string; lost: number };
let health: Health | null = null;
let waiting = 0;
// Whether a phone is there to be told: one is set up, and this process runs the bridge to it (the
// outpost's server does; the watcher, which runs jobs while the outpost is closed, doesn't).
let bridges = 0;
// What the phone is owed and hasn't had, by what it's about ("job:<name>", "trigger:<name>"): one
// on its way (flying), or one given up on, and when. A failure isn't told twice while the first
// telling is still being tried; and one that was given up on isn't tried again for each failure
// that follows, only once something has got through since, or the day is over.
const untold = new Map<string, { flying: boolean; gaveUp: number }>();
const held = (key: string) => {
  const u = untold.get(key);
  if (!u) return false;
  if (u.flying || (health && Date.now() - u.gaveUp < TELL_AGAIN_MS)) return true;
  untold.delete(key);
  return false;
};
// job: a job whose failure would be told: not while an earlier telling of it is on its way or was given up on.
export const phoneReaches = (job?: string): boolean => bridges > 0 && !!phoneConfig() && !(job && held(`job:${job}`));
export const phoneStatus = (): { failing?: Health & { waiting: number } } => (health && phoneConfig() ? { failing: { ...health, waiting } } : {});

// What's being sent, by key: a card's id (a later notification for the same card takes the
// earlier one's place, and its retries) or a key of its own. got: one under this key was taken.
// at: when it was first sent. then: told once how it ended, taken (true) or not.
type Parcel = { notice: Notice; n: number; at: number; got: boolean; quiet: boolean; card: boolean; then?: (got: boolean) => void; timer?: ReturnType<typeof setTimeout>; flying?: Promise<void> };
class Outbox {
  private parcels = new Map<string, Parcel>();
  private count = 0;
  private stopped = false;
  constructor(private retryMs: readonly number[] = RETRY_MS) {}

  // card: the id of the card it stands for, while that card is open: it's kept once sent, until
  // end() is asked whether it got through. after: the id of a card that's over, whose notification
  // this takes the place of. quiet: giving up on it isn't worth a line in the feed. then: called
  // once with whether ntfy took it, when it has, or when it's given up on or the bridge stops.
  send(notice: Notice, o: { card?: string; after?: string; quiet?: boolean; then?: (got: boolean) => void } = {}) {
    const key = o.card ?? o.after ?? `n${++this.count}`;
    const was = this.parcels.get(key);
    this.drop(key);
    const parcel: Parcel = { notice, n: 0, at: Date.now(), got: was?.got ?? false, quiet: !!o.quiet, card: !!o.card, ...(o.then ? { then: o.then } : {}) };
    this.parcels.set(key, parcel);
    this.go(key, parcel);
  }
  // The card is over: nothing more is tried for it. Whether its notification ever got through,
  // once anything on its way has landed: one that didn't has nothing on the phone to replace.
  async end(key: string): Promise<boolean> {
    const parcel = this.parcels.get(key);
    if (!parcel) return false;
    if (parcel.timer) this.drop(key); else await parcel.flying;
    this.drop(key);
    return parcel.got;
  }
  stop() { this.stopped = true; for (const key of [...this.parcels.keys()]) this.drop(key); }

  private drop(key: string) {
    const parcel = this.parcels.get(key);
    if (parcel?.timer) { clearTimeout(parcel.timer); waiting = Math.max(0, waiting - 1); }
    this.parcels.delete(key);
    if (parcel) this.ended(parcel, parcel.got);
  }
  private ended(parcel: Parcel, got: boolean) {
    const then = parcel.then;
    parcel.then = undefined;
    try { then?.(got); } catch (e) { failed("phone", e); }
  }
  private go(key: string, parcel: Parcel) {
    parcel.flying = (async () => {
      const cfg = phoneConfig();
      if (!cfg) { this.parcels.delete(key); return this.ended(parcel, false); } // switched off meanwhile: nothing to send, nothing lost
      // One that's late says from when: tried again, it can land most of an hour after what it tells of.
      const late = parcel.n ? { ...parcel.notice, message: `(From ${dateTime(new Date(parcel.at))}: it couldn't be sent until now.)\n\n${parcel.notice.message}` } : parcel.notice;
      const sent = await publish(cfg, late);
      if (sent.ok) { parcel.got = true; this.ended(parcel, true); }
      if (this.stopped || this.parcels.get(key) !== parcel) return; // a later one took its place, or the card ended
      if (sent.ok) {
        if (!parcel.card) this.parcels.delete(key);
        return this.through();
      }
      const wait = sent.again ? this.retryMs[parcel.n] : undefined;
      const began = !health;
      health = { since: health?.since ?? new Date().toISOString(), why: sent.why, lost: health?.lost ?? 0 };
      if (began) emit({ type: "changed", what: "settings" }); // Settings → Phone says so
      if (wait === undefined) {
        this.parcels.delete(key);
        this.ended(parcel, false);
        health.lost++;
        if (!parcel.quiet) lost(parcel.notice, sent.why, sent.again);
        return;
      }
      parcel.n++;
      waiting++;
      parcel.timer = setTimeout(() => { parcel.timer = undefined; waiting = Math.max(0, waiting - 1); this.go(key, parcel); }, Math.max(wait, sent.after ?? 0));
      parcel.timer.unref();
    })();
  }
  // One got through. If some were given up on before it, the phone is told how many it missed,
  // once, and nothing of what they said: they're in the outpost.
  private through() {
    const was = health;
    health = null;
    if (was) emit({ type: "changed", what: "settings" });
    if (!was?.lost) return;
    emit({ type: "notice", who: "Phone", emoji: "📱", depth: 0, text: "Phone notifications are getting through again." });
    this.send({ title: `${OUTPOST.name}: ${was.lost === 1 ? "a notification" : `${was.lost} notifications`} didn't reach this phone`,
      message: `Since ${dateTime(was.since)}, ${was.lost === 1 ? "one" : was.lost} couldn't be sent here (${was.why}). What ${was.lost === 1 ? "it was" : "they were"} about is in ${OUTPOST.name}.`, extra: { priority: 2 } }, { quiet: true });
  }
}
// A notification that was given up on is named in the feed: it's the one place left that can say so.
function lost(n: Notice, why: string, tried: boolean) {
  emit({ type: "notice", who: "Phone", emoji: "📱", depth: 0,
    text: `A phone notification never got through: "${n.title}" (${why}${tried ? ", and again on each later try" : ""}). Settings, Phone says whether they're getting through now.` });
}

// Whether nothing of what a job or a run said may leave the outpost for the phone: it's filed
// under a project marked confidential, the rule a chat app's answers go by (gateway-host.service.ts).
const hush = (project: string | undefined) => isConfidential(webAccessOf(project));
// (If that can't be read, nothing it said is sent: better a notification that says too little.)
const hushedRun = (thread: string) => { try { return hush(projectOf(thread).id); } catch { return true; } };
// For whoever sends a `job` event, which says itself what may leave (`away`, events.service.ts):
// whether a job filed under this project keeps what it says here, and whether any project does.
export const keptFromPhone = (project: string | undefined): boolean => { try { return hush(project); } catch { return true; } };
export const anyKeptFromPhone = (): boolean => { try { return history().projects.some((p) => hush(p.id)); } catch { return true; } };
export const KEPT_IN = () => `It's in a project marked confidential, so what it said stays in ${OUTPOST.name}.`;
// What a job's event may say on the phone. The sender's word comes first: it knew the job's project
// when the run ended. Without it, the job is looked up as it stands now, and one that isn't there
// (deleted while it ran, a file that can't be read, a name no job has) says only that it happened.
function jobSays(e: Extract<CampEvent, { type: "job" }>, kept: string): string {
  if (typeof e.away === "string") return e.away;
  if (e.away === true) return e.text || kept;
  let job: ReturnType<typeof loadJobs>[number] | undefined;
  try { job = loadJobs().find((j) => j.name === e.name); } catch { /* not known */ }
  if (!job) return `${kept} What it said is in ${OUTPOST.name}.`;
  return keptFromPhone(job.project) ? `${kept} ${KEPT_IN()}` : e.text || kept;
}

// The held memory changes a report's notification really names: those whose whole line is in what's
// sent, not in the part that's cut off, nor in a brief whose lines stay in the outpost.
function heldIn(e: Extract<CampEvent, { type: "job" }>, message: string): string[] {
  const sent = `${cutMessage(message)}\n`, out: string[] = [];
  let from = 0;
  for (const h of e.held ?? []) {
    const line = cutMessage(`${h.line}\n`), i = sent.indexOf(line, from);
    if (i < 0) continue;
    out.push(h.id);
    from = i + line.length;
  }
  return out;
}

const ASK_TITLES: Record<string, string> = { plan: "Plan to approve", shell: "Shell command waiting", job: "New scheduled job", tool: "Connector call waiting" };
const askTitle = (kind: string) => (kind === "question" ? `The ${CREW.quartermaster.name} has a question` : ASK_TITLES[kind] ?? "Decision needed");

// What a notification for an ask says and which buttons it carries: only the answers phoneTakes allows.
function askNotice(e: Extract<CampEvent, { type: "ask" }>, cfg: NonNullable<ReturnType<typeof phoneConfig>>) {
  const reply = `${cfg.server}/${cfg.topic}-reply`;
  const button = (label: string, a: "y" | "n") => ({ action: "http", label, url: reply, method: "POST", body: `${NONCE}:${e.id} ${a}`, clear: true });
  const actions = [...(phoneTakes(e, "y", cfg.approve) ? [button("Approve", "y")] : []), ...(phoneTakes(e, "n", cfg.approve) ? [button("Decline", "n")] : [])];
  // A no is taken from here but a yes isn't (a standing question): say where the yes is given.
  const yesThere = actions.length && !phoneTakes(e, "y", cfg.approve) ? refusedFromAway(e, "y") : null;
  const note = yesThere ? `\n\n(${yesThere.what} only at ${OUTPOST.name}'s own machine: say yes there. You can decline it here.)`
    : actions.length ? "" : `\n\n(Answer this one from ${w("hq")}.)`;
  return { title: `${OUTPOST.name}: ${askTitle(e.kind)}`, message: e.body + note, extra: { priority: 4, tags: ["compass"], ...(actions.length ? { actions } : {}) } };
}

// What takes a card's notification's place when the card ends any way but a press on it.
const ENDED: Record<AskEnd, () => string> = {
  you: () => "Answered elsewhere, so there's nothing to do here.",
  stopped: () => `Not answered: the ${w("expedition")} was stopped, so nothing was done.`,
  closed: () => `Not answered: the ${w("camp")} closed, so nothing was done.`,
  gone: () => "Not answered: what asked it had ended, so nothing was done.",
  lapsed: () => "Lapsed: nobody answered it in time, so nothing was done.",
};

// A trigger whose runs keep failing: told of the first, then once a day while it goes on (the
// scheduler's day for a failing job, and for the same reason: jobs.service.ts).

function onCampEvent(e: CampEvent, { started, notified, pressed, triggers, out }: Bridge) {
  const cfg = phoneConfig();
  if (!cfg) return;
  if (e.type === "ask") {
    const n = askNotice(e, cfg);
    notified.set(e.id, { title: n.title, body: e.body });
    out.send({ title: n.title, message: n.message, extra: { ...n.extra, sequence_id: e.id } }, { card: e.id });
  } else if (e.type === "answered") {
    const was = notified.get(e.id);
    notified.delete(e.id);
    const taken = pressed.delete(e.id); // a press on it took it down already (its button clears it)
    // One that never reached the phone has nothing there to replace.
    void out.end(e.id).then((got) => {
      if (was && !taken && got) out.send({ title: was.title, message: `${ENDED[askEnd(e)]()}\n\n${was.body}`, extra: { sequence_id: e.id, priority: 2 } }, { after: e.id, quiet: true });
    });
  } else if (e.type === "job" && e.outcome === "reported") {
    const message = jobSays(e, "It left a report."), named = heldIn(e, message);
    out.send({ title: `${OUTPOST.name}: ${e.name}`, message, extra: { tags: ["incoming_envelope"] } }, named.length ? { then: (got) => {
      if (got) try { markShown(named, "phone"); } catch (err) { failed("memory changes shown", err); }
    } } : {});
  } else if (e.type === "job" && e.outcome === "failed" && e.notify) {
    // (Only a failure the scheduler marks: the first of a job's, then one a day while it keeps
    // failing. The day starts when ntfy has taken it: one it never took leaves the phone untold.)
    const key = `job:${e.name}`;
    untold.set(key, { flying: true, gaveUp: 0 });
    out.send({ title: `${OUTPOST.name}: ${e.name} failed`, message: jobSays(e, "It failed."), extra: { priority: 4, tags: ["warning"] } }, { then: (got) => {
      if (!got) return void untold.set(key, { flying: false, gaveUp: Date.now() });
      untold.delete(key);
      try { toldOnPhone(e.name); } catch (err) { failed("phone", err); }
    } });
  } else if (e.type === "checks") {
    // A pull request's checks a conversation was watching: you asked to be told, however they came out.
    const well = e.outcome === "passed" || e.outcome === "merged";
    out.send({ title: `${OUTPOST.name}: ${e.outcome === "passed" ? "checks passed" : e.outcome === "failed" ? "checks failed" : "checks"}`, message: hushedRun(e.thread) ? KEPT_IN() : e.text, extra: well ? { tags: ["tent"] } : { priority: 4, tags: ["warning"] } });
  } else if (e.type === "expedition_start" && e.source !== "job") started.set(e.id, { at: Date.now(), ...(e.by ? { by: e.by } : {}), thread: e.thread ?? e.id });
  else if (e.type === "expedition_end") {
    const s = started.get(e.id);
    started.delete(e.id);
    if (!s) return;
    const long = Date.now() - s.at > 60_000;
    // (Ended on its own terms with steps of its plan not finished: that isn't "finished" with nothing more to say.)
    const how = e.status === "done" ? (e.stepsLeft ? `finished, with ${e.stepsLeft} ${e.stepsLeft > 1 ? "steps" : "step"} not finished` : "finished") : e.status.replace(/_/g, " ");
    const said = hushedRun(s.thread) ? KEPT_IN() : e.text;
    // A trigger's run has nobody watching it start: one that fails says so however short it was.
    // (stopped is you, or the outpost closing, which isn't a failure.)
    const trigger = s.by?.startsWith("trigger:") ? s.by.slice("trigger:".length) : null;
    if (trigger && e.status !== "done" && e.status !== "stopped") {
      const key = `trigger:${trigger}`;
      const t = triggers.get(trigger) ?? { times: 0, bad: 0, told: 0 };
      t.times++;
      t.bad++;
      triggers.set(trigger, t);
      if (held(key) || Math.abs(Date.now() - t.told) < TELL_AGAIN_MS) return;
      untold.set(key, { flying: true, gaveUp: 0 });
      const run = t.times > 1 ? `\n\n(${t.times} runs this trigger started have failed in a row.)`
        : t.bad > 1 ? `\n\n(Runs this trigger starts have been failing on and off: ${t.bad} lately.)` : "";
      return out.send({ title: `${OUTPOST.name}: ${w("expedition")} ${how}`, message: `Started by the trigger "${trigger}".\n\n${said}${run}`, extra: { priority: 4, tags: ["warning"] } }, { then: (got) => {
        if (!got) return void untold.set(key, { flying: false, gaveUp: Date.now() });
        untold.delete(key);
        t.told = Date.now();
      } });
    }
    // One that ends well ends the run of failures; what you were told stays for its day, as a job's does.
    if (trigger && e.status === "done") { const t = triggers.get(trigger); if (t && (held(`trigger:${trigger}`) || Math.abs(Date.now() - t.told) < TELL_AGAIN_MS)) t.times = 0; else triggers.delete(trigger); }
    if (long) out.send({ title: `${OUTPOST.name}: ${w("expedition")} ${how}`, message: said, extra: { tags: ["tent"] } });
  }
}

// Listen for button presses on the reply topic (a long-lived outgoing request), reconnecting as needed.
//
// Each time it's opened it asks for what it hasn't read: everything since the last press it read
// (`since=<its id>`), or everything ntfy still has when it has read none (`since=all`). So a press
// made while the request was down, or before it was first up, is read when it's back. What comes
// twice does nothing twice: a press is taken once by its id, it only answers a card that is still
// open, and it names its card by this launch's code and the card's own id, so an old one can't land
// on another card.
//
// A connection that has died without saying so (the machine slept, the network changed) would be
// waited on for ever: ntfy sends a line every 45 seconds, so one that has said nothing for IDLE_MS
// is closed and opened again.
//
// It reads the topic the settings name. When they change (or the phone is switched off, or on) the
// request it's in is ended and the next is opened at once: the buttons on new notifications post
// to the new reply topic, and a topic changed because it leaked must stop being listened to.
//
// A server that refuses the request (the topic needs a sign-in, the address is some other site) is
// asked again far less often, and the feed says once that presses aren't being read.
const IDLE_MS = 3 * 60_000;
const REFUSED_MS = 10 * 60_000;
const SEEN_MAX = 500;
const replyTopic = (cfg: Config | null) => (cfg ? `${cfg.server}/${cfg.topic}-reply` : "");
async function listen(answer: Answerer, stop: AbortSignal, pressed: Set<string>, live: Live, o: BridgeOptions = {}) {
  const first = o.reconnectMs ?? 2000;
  let wait = first;
  let last = "";                  // the last press read from the topic being read
  const seen = new Set<string>(); // the presses already read, by ntfy's id
  let refusedSaid = false;
  while (!stop.aborted) {
    const cfg = phoneConfig();
    const topic = replyTopic(cfg);
    if (topic !== live.topic) { live.topic = topic; last = ""; seen.clear(); wait = first; refusedSaid = false; }
    const conn = new AbortController();
    const end = () => conn.abort();
    stop.addEventListener("abort", end, { once: true });
    live.drop = end;
    const moved = () => replyTopic(phoneConfig()) !== topic;
    let idle: ReturnType<typeof setTimeout> | undefined;
    const heard = () => { clearTimeout(idle); idle = setTimeout(end, o.idleMs ?? IDLE_MS); idle.unref(); };
    let refused = 0;
    try {
      if (!cfg) { await sleep(30_000, conn.signal); continue; } // off: looked at again in a while, or as soon as it's switched on
      heard();
      const res = await fetch(`${topic}/json?since=${encodeURIComponent(last || "all")}`, { signal: conn.signal, redirect: "manual" });
      if (!res.ok || !res.body) {
        void res.body?.cancel().catch(() => {});
        if (res.status >= 300 && res.status < 500 && res.status !== 408 && res.status !== 429) refused = res.status;
        throw new Error(`ntfy answered ${res.status}`);
      }
      wait = first;
      refusedSaid = false;
      let pending = "";
      const decoder = new TextDecoder();
      for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) {
        if (moved()) break; // (settings changed by hand, with no event to say so: seen at ntfy's next line)
        heard();
        pending += decoder.decode(chunk, { stream: true });
        const lines = pending.split("\n");
        pending = lines.pop() ?? "";
        for (const line of lines) {
          let msg: any;
          try { msg = JSON.parse(line); } catch { continue; }
          if (msg?.event !== "message") continue;
          if (typeof msg.id === "string" && msg.id) {
            if (seen.has(msg.id)) continue;
            seen.add(msg.id);
            if (seen.size > SEEN_MAX) seen.delete(seen.values().next().value!);
            last = msg.id;
          }
          const r = parseReply(msg.message);
          // Whatever the message says, it's checked against the card as it waits here, by the same
          // rule its buttons were drawn from: a press for something the phone doesn't answer does nothing.
          const q = r && openAsks().find((a) => a.id === r.askId);
          const cfg = phoneConfig();
          if (!r || !q || !cfg || !phoneTakes(q, r.answer, cfg.approve)) continue;
          noteAsked(); // you're about, as when you answer on the page (the night shift waits for quiet)
          pressed.add(r.askId);
          if (!answer(r.askId, r.answer)) pressed.delete(r.askId);
        }
      }
    } catch { /* dropped: try again */ }
    finally { clearTimeout(idle); stop.removeEventListener("abort", end); }
    if (stop.aborted) return;
    if (moved()) continue; // the settings name another topic (or none): that one, now
    if (refused && !refusedSaid) {
      refusedSaid = true;
      emit({ type: "notice", who: "Phone", emoji: "📱", depth: 0, text: `Approve and Decline pressed on your phone aren't being read: the ntfy server answered ${refused} for the reply topic. Check the topic and the server in Settings, Phone.` });
    }
    // (The wait ends early when the settings change: live.drop is this wait's too.)
    const pause = new AbortController();
    const wake = () => pause.abort();
    stop.addEventListener("abort", wake, { once: true });
    live.drop = wake;
    await sleep(refused ? o.refusedMs ?? REFUSED_MS : wait, pause.signal);
    stop.removeEventListener("abort", wake);
    wait = Math.min(wait * 2, 60_000);
  }
}

// Wait, or until the bridge is stopped. The listener is taken off again when the wait is over: the
// bridge sleeps in a loop on one signal for as long as the outpost runs, and one left on each time
// would pile up for good.
export const sleep = (ms: number, stop: AbortSignal) => new Promise<void>((ok) => {
  if (stop.aborted) return ok();
  const wake = () => { clearTimeout(t); ok(); };
  const t = setTimeout(() => { stop.removeEventListener("abort", wake); ok(); }, ms);
  stop.addEventListener("abort", wake, { once: true });
});

// Mission control calls this once. Returns a function that stops it.
export function startPhoneBridge(answer: Answerer, o: BridgeOptions = {}): () => void {
  const bridge: Bridge = { started: new Map(), notified: new Map(), pressed: new Set(), triggers: new Map(), out: new Outbox(o.retryMs), live: { topic: "", drop: () => {} } };
  const stop = new AbortController();
  const off = onEvent((e) => {
    // The phone's settings changed: the reply stream moves to the topic they name now, and what
    // was failing under the old ones is forgotten (what's waiting is sent the new way when its turn comes).
    if (e.type === "changed" && e.what === "settings") {
      if (replyTopic(phoneConfig()) === bridge.live.topic) return;
      health = null;
      untold.clear();
      return bridge.live.drop();
    }
    onCampEvent(e, bridge);
  });
  void listen(answer, stop.signal, bridge.pressed, bridge.live, o);
  bridges++;
  let stopped = false;
  return () => { if (stopped) return; stopped = true; bridges--; off(); stop.abort(); bridge.out.stop(); health = null; waiting = 0; untold.clear(); };
}
