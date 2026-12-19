// Velocity (velocity.service.ts): how it's set, and changing that. All of it only from the outpost's
// own machine: Velocity works the page in front of you.

import { setVelocity, velocityState } from "../services/run/velocity.service.js";
import { fixableOr, send } from "../utils/http.js";
import { sent } from "../utils/body.js";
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
];
