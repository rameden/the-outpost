// A pull request's checks, watched for a conversation after its run has ended (checkwatch.service.ts).

import { checksFor } from "../services/projects/checkrows.service.js";
import { stopWatchingChecks } from "../services/projects/checkwatch.service.js";
import { refuse, send } from "../utils/http.js";
import { text } from "../utils/body.js";
import { get, post, type Route } from "./router.js";

export const checksRoutes: Route[] = [
  // The watches of a conversation (?thread=<conversation id>), going and ended, oldest first.
  get("/api/checks", ({ res, url }) => send(res, 200, { checks: checksFor(url.searchParams.get("thread") ?? "") })),

  // Stop one ({ thread, stop: <watch id> }): the checks go on at GitHub, and nothing says how they came out.
  post("/api/checks", { thread: text, stop: text }, ({ res, body }) => {
    if (!stopWatchingChecks(body.stop)) throw refuse(409, "That had finished already.");
    return send(res, 200, { checks: checksFor(body.thread) });
  }),
];
