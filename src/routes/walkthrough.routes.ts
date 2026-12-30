// Walkthroughs: a branch explained before it's pushed (services/walkthrough/walkthrough.service.ts).
// Each route names a work folder as the repository routes do ({ link, path }): a linked folder by
// name and the worktree of it, checked to be one before git runs there.

import { buildWalkthrough, keepWalk, placeOfConversation, stopWalkthrough, walkEstimate, walkStatus } from "../services/walkthrough/walkthrough.service.js";
import { refuse, send } from "../utils/http.js";
import { isTrue, optionalText } from "../utils/body.js";
import { get, post, type Route } from "./router.js";

const at = (q: URLSearchParams) => ({ link: q.get("link") ?? "", path: q.get("path") ?? "" });

export const walkthroughRoutes: Route[] = [
  // Where the branch's walkthrough stands (?link=&path=): { state, branch, head, behind, walkthrough?, error? }.
  // state: none, building, done, unchecked (kept, but its stops failed the check: walkthrough.failed says how)
  // or failed (the last build came to nothing: error says why; beside done or unchecked, error is why a
  // build asked for over the kept one did). behind: the one given explains an earlier commit.
  get("/api/walkthrough", async ({ res, url }) => send(res, 200, await walkStatus(at(url.searchParams))), { fails: 503 }),

  // How big a build would be, from the facts alone (?link=&path=): files, lines, pieces, edits, a
  // rough token count, the likely size and model, and whether this commit already has one kept.
  get("/api/walkthrough/size", async ({ res, url }) => send(res, 200, await walkEstimate(at(url.searchParams))), { fails: 503 }),

  // Build it ({ link, path }): under way when this answers, beside whatever is running. A commit that
  // has one kept is given it back, and no model is asked. { again: true }: build it anew all the same.
  // { action: "stop" }: stop what's being built in the folder, wherever the folder is now ({ ok }: whether anything was).
  // { thread }: asked for in a conversation (the Walk through button, /walkthrough). Its card is kept
  // on the conversation, under the run named by after (its latest, without one), and the answer has
  // it as walk. With a thread and no path, the folder is the conversation's own branch (link: only
  // the one in that linked folder), and a conversation with none is refused in a sentence.
  post("/api/walkthrough", { link: optionalText, path: optionalText, thread: optionalText, after: optionalText, again: isTrue, action: optionalText }, async ({ res, body }) => {
    if (body.action && body.action !== "stop") throw refuse(400, "Unknown action");
    if (!(body.link && body.path) && !body.thread) throw refuse(400, "Name a folder (link and path) or a conversation (thread).");
    const where = body.link && body.path ? { link: body.link, path: body.path } : await placeOfConversation(body.thread!, body.link);
    if (body.action === "stop") return send(res, 200, { ok: await stopWalkthrough(where) });
    const status = await buildWalkthrough(where, { again: body.again, thread: body.thread || undefined });
    const walk = body.thread ? keepWalk(body.thread, where, status.branch, body.after) : undefined;
    return send(res, 200, { ok: true, ...status, ...(walk ? { walk } : {}) });
  }, { fails: 503 }),
];
