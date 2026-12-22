// Dictation (listen.service.ts): whether the outpost can hear, and a clip of speech turned into its words.

import { CLIP_MAX, chooseListener, fetchListenModel, hear, listenState, removeListenModel, tooLong } from "../services/integrations/listen.service.js";
import { withLive } from "../services/integrations/listenlive.service.js";
import { fixableOr, readBytes, refuse, send } from "../utils/http.js";
import { sent } from "../utils/body.js";
import { get, post, type Route } from "./router.js";

export const listenRoutes: Route[] = [
  // { ready, engine, provider, providerName, reason?, where, providers: [{ id, name, ready, reason?, where }], machine, live }:
  // who hears (engine "provider" or "machine"; with the machine, provider is "machine"), then all
  // three providers (Gemini, ElevenLabs, OpenAI). reason, one line, when it can't (no key, no model);
  // where, one line on where your voice goes with it. machine: { ready, reason?, state, model,
  // models: [{ id, name, about, bytes, fetched, words }], fetch?: { model, got, bytes, failed? },
  // language, languages, where }. live: whether who hears can give words as you speak
  // (listenlive.routes.ts): a provider with a live service and its key. When not, and always with
  // the machine, the page sends a clip. Every state these routes answer has it.
  get("/api/listen/state", ({ res }) => send(res, 200, withLive(listenState()))),

  // Choose who hears ({ provider } or { engine }, and { model } for the machine), from wherever the
  // page is open: it's a choice, not a key. Answers { ok, listen: <the state> }; a provider, engine
  // or model there's no such one of is a 400.
  post("/api/listen/set", { provider: sent, engine: sent, model: sent }, ({ res, body }) => send(res, 200, { ok: true, listen: withLive(chooseListener(body.provider, { engine: body.engine, model: body.model })) }), { fails: fixableOr(500) }),

  // Fetch an on-machine model ({ model }, the chosen one when none is named), only when the person
  // asks. Answers at once, { ok, listen }; the state says how far it's got. One at a time.
  post("/api/listen/fetch", { model: sent }, ({ res, body }) => send(res, 200, { ok: true, listen: withLive(fetchListenModel(body.model)) }), { fails: fixableOr(500) }),

  // Remove an on-machine model's files ({ model }), a fetch partway through too. Answers { ok, listen }.
  post("/api/listen/remove", { model: sent }, async ({ res, body }) => send(res, 200, { ok: true, listen: withLive(await removeListenModel(body.model)) }), { fails: fixableOr(500) }),

  // The body is the clip as it is (audio/wav: 16 kHz mono 16-bit PCM). Answers { text }, "" for a
  // clip with nothing said in it. Held in memory for the call and let go: never written anywhere.
  // ?velocity=1: a clip of Velocity's, heard with its words (the crew's names now) as well as dictation's.
  // ?for=<provider id or "machine">: who the page said would hear it. A 409 when someone else would now: nothing is sent.
  post("/api/listen/clip", async ({ req, res, url }) => {
    if (Number(req.headers["content-length"]) > CLIP_MAX) throw refuse(413, tooLong());
    const clip = await readBytes(req, CLIP_MAX).catch((e) => { throw e?.status === 413 ? refuse(413, tooLong()) : e; });
    return send(res, 200, await hear(clip, { velocity: url.searchParams.get("velocity") === "1", spokenFor: url.searchParams.get("for") || undefined }));
  }, { raw: true, fails: (e) => ((e as { tooBig?: unknown } | null)?.tooBig ? 413 : (e as { hearer?: unknown } | null)?.hearer ? 409 : (e as { passing?: unknown } | null)?.passing ? 502 : fixableOr(500)(e)) }),
];
