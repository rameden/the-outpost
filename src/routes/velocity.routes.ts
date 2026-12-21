// Velocity (velocity.service.ts): how it's set and changing that, and its crew member's turn: an
// ask, your answer to a read-back, and a cancel. All of it only from the outpost's own machine:
// Velocity works the page in front of you. While it's off, the turn's routes answer 409.

import { askVelocity, cancelVelocity, confirmVelocity, setVelocity, velocityState } from "../services/run/velocity.service.js";
import { velocityOn } from "../stores/velocity.store.js";
import { fixableOr, refuse, send } from "../utils/http.js";
import { flag, optionalText, sent, text } from "../utils/body.js";
import { get, post, type Route } from "./router.js";

export const velocityRoutes: Route[] = [
  // { on, model, talkKey: { code, ctrl?, alt?, shift?, meta? }, readBack, spokenYes: ("plan" | "question")[],
  // spokenReplies, modelNow, defaultModel, defaultTalkKey, kinds, crew: { id, name, emoji } }: the
  // settings as kept, what the model comes to when none is chosen, and its crew member as the pack
  // that's on calls them. /api/state carries the same under `velocity`.
  get("/api/velocity/state", ({ res }) => send(res, 200, velocityState()), { localOnly: true }),

  // Change any of { on, model, talkKey, readBack, spokenYes, spokenReplies }: only what's sent
  // changes. model: null, or talkKey: null, puts the default back. Answers { ok, velocity: <the state> };
  // a value that isn't what it should be (a model the outpost hasn't got, a kind of card a spoken yes
  // may never answer) is a 400 with a line saying so, and nothing is kept.
  post("/api/velocity/set", { on: sent, model: sent, talkKey: sent, readBack: sent, spokenYes: sent, spokenReplies: sent },
    async ({ res, body }) => send(res, 200, { ok: true, velocity: await setVelocity(body) }), { localOnly: true, fails: fixableOr(500) }),

  // Ask the Outrider: { text, id?, heard?, view?, panes?, sections? }. text: what was said (heard:
  // true) or typed. id: the page's own id for this ask (6 to 80 letters, digits, - or _), so it can
  // cancel it before the answer comes; one is made if it isn't sent. view: { name, conversation?,
  // project?, section? } for the page that heard it. panes: { files, terminal, history, notes,
  // browser, focus } as booleans, true for open. sections: Settings' sections [{ id, label }] as the
  // page names them. The page shows "working" from the moment it sends this; it's answered when the
  // turn is over, with
  // { ok, id, status, line, actions, did?, readBack?, tool?, model?, runtime?, ms? } (VelocityReply):
  // status done | said | confirm | refused | cancelled | failed; line for the bar; actions for the
  // page to carry out in order; did what was done here; readBack what waits for your yes.
  // "yes", "cancel" or "change it to …" said while a read-back waits answers it, as confirm does.
  post("/api/velocity/ask", { text, id: optionalText, heard: flag, view: sent, panes: sent, sections: sent },
    async ({ res, body }) => send(res, 200, await askVelocity(body)), { localOnly: true }),

  // Your answer to the read-back that waits: { id?, action: "yes" | "change" | "cancel", words? }.
  // yes carries it out; change replaces its words (words) and it goes on waiting; cancel drops it.
  // Answers as an ask does. 409 when none waits (it lapsed: a new ask, a cancel, Velocity off).
  post("/api/velocity/confirm", { id: optionalText, action: text, words: optionalText },
    async ({ res, body }) => send(res, 200, await confirmVelocity(body)), { localOnly: true }),

  // Esc, or speaking again: { id? }. The turn in flight ends where it is and nothing more is done,
  // and a read-back that waits is dropped (with an id, only that ask's). Answers { ok, cancelled, dropped }.
  post("/api/velocity/cancel", { id: optionalText }, ({ res, body }) => {
    if (!velocityOn()) throw refuse(409, "Velocity is off.");
    return send(res, 200, { ok: true, ...cancelVelocity(body.id) });
  }, { localOnly: true }),
];
