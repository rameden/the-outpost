// Live words (listenlive.service.ts): a listen is started, its sound comes in as small POSTs, its
// reports go out on an event stream, and a stop answers with the final text. Events out and POSTs
// in, the way the terminal pane does it: every request goes through the router like any other.

import { SOUND_MAX, liveCancel, liveSound, liveStop, startListening, streamListening } from "../services/integrations/listenlive.service.js";
import { fixableOr, readBytes, refuse, send } from "../utils/http.js";
import { isTrue, sent } from "../utils/body.js";
import { get, post, type Route } from "./router.js";

// What the service throws: no such listen (404), one that's over (409), too many at once (429),
// the provider's passing trouble (502), or something the person can put right (400).
const fails = (e: unknown) => {
  const x = e as { live?: unknown; passing?: unknown } | null;
  return x?.live === "none" ? 404 : x?.live === "over" ? 409 : x?.live === "busy" ? 429 : x?.passing ? 502 : fixableOr(500)(e);
};
const tooBig = () => refuse(413, `That piece of sound is too big (${SOUND_MAX / 1024 / 1024} MB at most). Send it in smaller pieces.`);

export const listenLiveRoutes: Route[] = [
  // Start a listen with the chosen provider: { id, provider, providerName, maxSeconds }. A 400 with
  // one line when it has no live words or no key (the page then sends a clip instead). { velocity:
  // true }: a listen of Velocity's, heard with its words (the crew's names now) as well as dictation's.
  // { for: <provider id> }: who the page said would hear. A 400 when someone else would now.
  post("/api/listen/live/start", { velocity: isTrue, for: sent }, ({ res, body }) => {
    const { id, provider, providerName, maxSeconds } = startListening({ velocity: body.velocity, spokenFor: typeof body.for === "string" && body.for ? body.for : undefined });
    return send(res, 200, { id, provider, providerName, maxSeconds });
  }, { fails }),

  // The listen's reports (?id=): start, words (all so far), level, then final, cancel or failed,
  // and the stream ends. Closing it before a stop cancels the listen: the page has gone.
  get("/api/listen/live/events", ({ req, res, url }) => {
    if (!streamListening(String(url.searchParams.get("id") ?? ""), res, (fn) => req.on("close", fn))) throw refuse(404, "There's no such listen: it ended a while ago, or the outpost has restarted since.");
  }, { keyInAddress: true }),

  // A piece of sound (?id=&seq=): the body is 16 kHz mono 16-bit PCM as it is, seq counts the
  // pieces from 0. Passed on to the provider and let go: never written anywhere.
  post("/api/listen/live/sound", async ({ req, res, url }) => {
    if (Number(req.headers["content-length"]) > SOUND_MAX) throw tooBig();
    const pcm = await readBytes(req, SOUND_MAX).catch((e) => { throw e?.status === 413 ? tooBig() : e; });
    const seq = url.searchParams.get("seq");
    liveSound(String(url.searchParams.get("id") ?? ""), seq === null || seq === "" ? NaN : Number(seq), pcm);
    return send(res, 200, { ok: true });
  }, { raw: true, fails }),

  // No more sound ({ id, pieces: how many were sent }): answers { text } once the final text is in.
  post("/api/listen/live/stop", { id: sent, pieces: sent }, async ({ res, body }) => send(res, 200, await liveStop(String(body.id ?? ""), body.pieces)), { fails }),

  // Throw the listen away ({ id }). Fine for one that's already over.
  post("/api/listen/live/cancel", { id: sent }, ({ res, body }) => { liveCancel(String(body.id ?? "")); return send(res, 200, { ok: true }); }),
];
