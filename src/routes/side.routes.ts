// Side questions: something asked about a conversation without touching it (side.service.ts).

import { addSideToConversation, askSide, sideThread, stopSide } from "../services/run/side.service.js";
import { refuse, send } from "../utils/http.js";
import { optionalText, text } from "../utils/body.js";
import { get, post, type Route } from "./router.js";

export const sideRoutes: Route[] = [
  // A conversation's side thread (?thread=<conversation id>), oldest first.
  get("/api/side", ({ res, url }) => send(res, 200, { side: sideThread(url.searchParams.get("thread") ?? "") })),

  // Ask one ({ thread, text }): it starts at once, whatever the conversation has going, and is answered on the side thread.
  // { thread, action: "add", id }: put a finished answer into the conversation, as a note its next turn reads.
  // { thread, action: "stop", id }: stop one that's still being answered.
  post("/api/side", { thread: text, text: optionalText, action: optionalText, id: optionalText }, ({ res, body }) => {
    if (body.action === "add") { addSideToConversation(body.thread, body.id ?? ""); return send(res, 200, { ok: true, side: sideThread(body.thread) }); }
    if (body.action === "stop") return send(res, 200, { ok: stopSide(body.id ?? ""), side: sideThread(body.thread) });
    if (body.action) throw refuse(400, "Unknown action");
    const turn = askSide(body.thread, body.text ?? "");
    return send(res, 200, { ok: true, id: turn.id, side: sideThread(body.thread) });
  }),
];
