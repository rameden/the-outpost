// What the page keeps open or asks for as it runs: the event stream, the state, the last day of the feed, and its own errors.

import { FEED_PAGE_RUNS, feedBefore, feedEventsOf, feedSince } from "../stores/feed.store.js";
import { addressOf } from "../services/outposts/access.service.js";
import { countPageError, logError, pageErrorRoom } from "../stores/errlog.store.js";
import { state } from "../services/outposts/campstate.service.js";
import { BOOT_ID, addStream, dropStream, missedSince, recentEvents, sseEvent, sseNamed, type SseHello, type SseReplayDone } from "../services/run/livefeed.service.js";
import { runningWork } from "../services/run/queue.service.js";
import { uiBuildId } from "../services/outposts/ui-files.service.js";
import { send, readJson } from "../utils/http.js";
import { ACCESS, PORT, fromHere } from "../services/outposts/here.service.js";
import { freshenUsage } from "../services/outposts/usage-refresh.service.js";
import { get, post, type Route } from "./router.js";

const MAX_PAGE_ERROR_BODY = 32_000;  // the page reporting an error of its own: a message and a stack, nothing more

export const liveRoutes: Route[] = [
  // Is this browser's key still good? (The page asks as it opens.)
  get("/api/ping", ({ res }) => send(res, 200, { ok: true, bootId: BOOT_ID })),

  get("/events", ({ req, res, url }) => {
    res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-store", connection: "keep-alive" });
    // How far a reconnecting page had got: the browser says so itself when it retries (Last-Event-ID),
    // and a page opening a new stream puts it in the address (?since=). A page opening for the first
    // time sends neither.
    const lastId = req.headers["last-event-id"], sinceAt = url.searchParams.get("since");
    const [, idBoot, idSeq] = /^(?:(\w+)-)?(\d+)$/.exec(String(lastId ?? "")) ?? [];
    const since = Math.max(Number(idSeq) || 0, Number(sinceAt) || 0);
    // Whether that number is one to go by: each one it gave reads as a number and names this start of
    // the camp (an event's id does; in the address it's ?boot=). A number from another start, one
    // that doesn't say which, and anything that can't be read are not.
    const sure = (lastId === undefined || idBoot === BOOT_ID)
      && (sinceAt === null || (url.searchParams.get("boot") === BOOT_ID && /^\d+$/.test(sinceAt)));
    // build: which build of the page is served now, so a tab left open across a rebuild can say so.
    // running: the runs still going, so a page that was away longer than the replay reaches can
    // close the ones that finished meanwhile (their end is no longer in the buffer).
    // missed: some of what came after `since` has left the buffer, so the replay can't bring the page
    // up to date: it starts its feed over from the replay and reads the state and conversation again.
    const missed = since > 0 && missedSince(since);
    const running = [...runningWork().keys()];
    res.write(sseNamed("hello", { bootId: BOOT_ID, build: uiBuildId(), running, ...(missed ? { missed } : {}) } satisfies SseHello));
    // The buffer is the newest events only, so a long run's start can have scrolled out of it. A
    // page that loads then would have nowhere to put that run's events: send the earlier part of
    // every running expedition first (from the feed on disk), then the buffer. Events arrive in
    // order, and a page that's only reconnecting skips the ones it has by number.
    // So a page that's still on this start of the camp, and missed nothing, isn't sent those again:
    // only what came after the last one it has. Any other page starts its feed over or has nothing
    // yet, and is sent it all.
    const has = sure && !missed ? since : 0;
    const buffer = recentEvents();
    const from = buffer[0]?.seq ?? Infinity;
    const begun = new Set(buffer.flatMap((e) => (e.type === "expedition_start" ? [e.id] : [])));
    const cutOff = running.filter((id) => !begun.has(id));
    if (cutOff.length && has < from) {
      try { for (const e of feedEventsOf(cutOff)) if (e.seq < from && e.seq > has) res.write(sseEvent(e)); }
      catch { /* the feed file couldn't be read: the page shows what the buffer has */ }
    }
    for (const e of buffer) if (e.seq > has) res.write(sseEvent(e));
    // Every replayed event has now been written, and live subscription has not started yet:
    // announce replay completion so the page can reconcile open runs without guessing on a timer.
    res.write(sseNamed("replay_done", { bootId: BOOT_ID, running: [...runningWork().keys()], lastSeq: buffer.at(-1)?.seq ?? 0 } satisfies SseReplayDone));
    addStream(res);
    // A named event, not a comment: the page can't see comments, and uses these to tell a quiet
    // camp from a connection that has silently died. (A page that doesn't know the name ignores it.)
    const ping = setInterval(() => res.write(sseNamed("ping", {})), 20_000);
    req.on("close", () => {
      clearInterval(ping);
      dropStream(res);
    });
    return;
  }, { keyInAddress: true }),

  // The last day of the feed, for Orbit to play back.
  get("/api/feed/day", ({ res }) => send(res, 200, { events: feedSince(Date.now() - 86_400_000) })),

  // Older runs, a page at a time, for a page that let its oldest finished cards go (?before=<seq>&runs=<n>).
  get("/api/feed/before", ({ res, url }) => send(res, 200, feedBefore(
    Number(url.searchParams.get("before")) || 0,
    Math.min(50, Math.max(1, Number(url.searchParams.get("runs")) || FEED_PAGE_RUNS))))),

  get("/api/state", async ({ req, res, url }) => {
    freshenUsage(); return send(res, 200, await state(url.searchParams.get("full") !== "0", url.searchParams.get("history") ?? undefined, fromHere(req), ACCESS.lan ? ACCESS.names.map((n) => addressOf(n, PORT)) : null, url.searchParams.get("finished") ?? undefined));
  }),

  // The page reporting an error of its own ({ message, stack?, source?: "render" | "window" |
  // "promise", view? }): put on file beside the server's (errlog.store.ts). The answer is always
  // empty. A page that's already failing shouldn't be handed another failure to deal with, so a
  // report that's too big, isn't JSON or says nothing is dropped without a word; so is anything
  // past a few a minute, since a page stuck failing reports as fast as it can.
  post("/api/client-error", async ({ req, res }) => {
    const report = pageErrorRoom() ? await readJson(req, MAX_PAGE_ERROR_BODY).catch(() => null) : null;
    if (report && typeof report === "object" && typeof report.message === "string" && report.message.trim()) {
      countPageError();
      const source = ["render", "window", "promise"].includes(report.source) ? report.source : "window";
      logError(`page:${source}`, { message: report.message, stack: typeof report.stack === "string" ? report.stack : undefined },
        typeof report.view === "string" && report.view.trim() ? { view: report.view.trim().slice(0, 80) } : undefined);
    }
    res.writeHead(204, { "cache-control": "no-store" });
    return void res.end();
  }, { raw: true }),
];
