// Dictation (listen.service.ts): whether the outpost can hear, and a clip of speech turned into its words.

import { CLIP_MAX, hear, listenState, tooLong } from "../services/integrations/listen.service.js";
import { fixableOr, readBytes, refuse, send } from "../utils/http.js";
import { get, post, type Route } from "./router.js";

export const listenRoutes: Route[] = [
  // { ready, engine, provider, providerName, reason? }: reason, one line, when it can't (no key).
  get("/api/listen/state", ({ res }) => send(res, 200, listenState())),

  // The body is the clip as it is (audio/wav: 16 kHz mono 16-bit PCM). Answers { text }, "" for a
  // clip with nothing said in it. Held in memory for the call and let go: never written anywhere.
  post("/api/listen/clip", async ({ req, res }) => {
    if (Number(req.headers["content-length"]) > CLIP_MAX) throw refuse(413, tooLong());
    const clip = await readBytes(req, CLIP_MAX).catch((e) => { throw e?.status === 413 ? refuse(413, tooLong()) : e; });
    return send(res, 200, await hear(clip));
  }, { raw: true, fails: (e) => ((e as { tooBig?: unknown } | null)?.tooBig ? 413 : (e as { passing?: unknown } | null)?.passing ? 502 : fixableOr(500)(e)) }),
];
