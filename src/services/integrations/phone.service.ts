// Approvals away from your desk, through ntfy (https://ntfy.sh, or your own ntfy server).
// Off unless you set a topic in camp/settings.json:
//   "phone": { "topic": "camp-<long random string>", "server": "https://ntfy.sh", "approve": ["plan", "job", "question"] }
// Subscribe to that topic in the ntfy app. You then get a notification when the camp needs a
// decision, when a scheduled job reports, and when a long expedition ends. Approve / Decline
// buttons on the notification answer it. A decision's notification is sent under its card's id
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

import { randomBytes } from "node:crypto";
import { onEvent, type CampEvent } from "../run/events.service.js";
import { openAsks, refusedFromAway, type Question } from "../run/ask.service.js";
import { phoneSettings } from "../outposts/settings.service.js";
import { CREW } from "../crew/crew.service.js";
import { OUTPOST } from "../../config/outpost.js";
import { w } from "../crew/words.service.js";
import { noteAsked } from "../jobs/nightshift.service.js";
import { askEnd, type AskEnd } from "../../shared/askend.js";

const DEFAULT_APPROVE = ["plan", "job", "question"];
// What goes on GitHub under your name is read and approved in mission control, whatever "approve" lists.
const AT_YOUR_DESK = ["post", "describe"];
const NONCE = randomBytes(4).toString("hex"); // replies only count for this launch's questions

type Answerer = (askId: string, answer: string) => boolean;
// What the bridge keeps while it runs. started: when each long expedition began. notified: the cards
// that have a notification up, and what it said. pressed: the cards answered by a press on theirs.
type Bridge = { started: Map<string, number>; notified: Map<string, { title: string; body: string }>; pressed: Set<string> };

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

async function publish(cfg: NonNullable<ReturnType<typeof phoneConfig>>, title: string, message: string, extra: Record<string, unknown> = {}) {
  try {
    await fetch(cfg.server, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ topic: cfg.topic, title, message: message.replace(/\s+\n/g, "\n").slice(0, 1500), ...extra }),
      signal: AbortSignal.timeout(15_000),
    });
  } catch { /* no network: the dashboard still has it */ }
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

function onCampEvent(e: CampEvent, { started, notified, pressed }: Bridge) {
  const cfg = phoneConfig();
  if (!cfg) return;
  if (e.type === "ask") {
    const n = askNotice(e, cfg);
    notified.set(e.id, { title: n.title, body: e.body });
    void publish(cfg, n.title, n.message, { ...n.extra, sequence_id: e.id });
  } else if (e.type === "answered") {
    const was = notified.get(e.id);
    notified.delete(e.id);
    if (!was || pressed.delete(e.id)) return; // a press on it took it down already (its button clears it)
    void publish(cfg, was.title, `${ENDED[askEnd(e)]()}\n\n${was.body}`, { sequence_id: e.id, priority: 2 });
  } else if (e.type === "job" && e.outcome === "reported") void publish(cfg, `${OUTPOST.name}: ${e.name}`, e.text ?? "", { tags: ["incoming_envelope"] });
  else if (e.type === "expedition_start" && e.source !== "job") started.set(e.id, Date.now());
  else if (e.type === "expedition_end") {
    const t = started.get(e.id);
    started.delete(e.id);
    if (t && Date.now() - t > 60_000) void publish(cfg, `${OUTPOST.name}: ${w("expedition")} ${e.status === "done" ? "finished" : e.status.replace(/_/g, " ")}`, e.text, { tags: ["tent"] });
  }
}

// Listen for button presses on the reply topic (a long-lived outgoing request), reconnecting as needed.
async function listen(answer: Answerer, stop: AbortSignal, pressed: Set<string>) {
  let wait = 2000;
  while (!stop.aborted) {
    const cfg = phoneConfig();
    if (!cfg) { await sleep(30_000, stop); continue; }
    try {
      const res = await fetch(`${cfg.server}/${cfg.topic}-reply/json`, { signal: stop });
      if (!res.ok || !res.body) throw new Error(`ntfy answered ${res.status}`);
      wait = 2000;
      let pending = "";
      const decoder = new TextDecoder();
      for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) {
        pending += decoder.decode(chunk, { stream: true });
        const lines = pending.split("\n");
        pending = lines.pop() ?? "";
        for (const line of lines) {
          let msg: any;
          try { msg = JSON.parse(line); } catch { continue; }
          if (msg?.event !== "message") continue;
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
    await sleep(wait, stop);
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
export function startPhoneBridge(answer: Answerer): () => void {
  const bridge: Bridge = { started: new Map(), notified: new Map(), pressed: new Set() };
  const stop = new AbortController();
  const off = onEvent((e) => onCampEvent(e, bridge));
  void listen(answer, stop.signal, bridge.pressed);
  return () => { off(); stop.abort(); };
}
