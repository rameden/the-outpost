// The live feed: the newest events kept in memory, and the pages' open event streams they go out on.
// Mission control (server.ts) starts it, replays the buffer to a page that opens, and hands it each stream.
import type { ServerResponse } from "node:http";
import { randomBytes } from "node:crypto";
import { onEvent, continueSeqFrom, type CampEvent } from "./events.service.js";
import { keepInFeed, loadFeed, saveToFeed } from "../../stores/feed.store.js";
import { closeCutOff, runningOnRecord } from "../../stores/threads.store.js";

// A new one each start: a page that was open across a restart sees it change and reloads what it holds.
export const BOOT_ID = randomBytes(6).toString("hex");

const BUFFER_SIZE = 800;
const STREAM_BACKLOG_MAX = 8_000_000;

let buffer: CampEvent[] = [];
// The number of the newest event that has fallen out of the buffer: a page that has seen less than
// that can't be replayed what it missed (see missedSince).
let dropped = 0;
const streams = new Set<ServerResponse>();

// The feed is saved to camp/feed.jsonl and reloaded here, so it survives a restart. Called once,
// as mission control starts: from then on every event is buffered, saved and sent to the open pages.
// A run the last outpost went down under is closed in the feed and in its conversation's record,
// however far back in the feed it began.
export function startLiveFeed() {
  buffer = loadFeed(BUFFER_SIZE, closeCutOff, runningOnRecord());
  continueSeqFrom(buffer.reduce((m, e) => Math.max(m, e.seq), 0));
  onEvent(onCampEvent);
}

function onCampEvent(e: CampEvent) {
  // Live streaming text goes out as it happens but isn't replayed (the final "text" event is).
  if (e.type !== "text_delta") {
    buffer.push(e);
    if (buffer.length > BUFFER_SIZE) dropped = buffer.shift()!.seq;
  }
  if (keepInFeed(e)) saveToFeed(e);
  const line = sseEvent(e);
  for (const res of streams) {
    // A tab that has stopped reading (asleep, or stalled) would otherwise have every event held
    // in memory for it. Past a few megabytes it's dropped: the page reconnects and is replayed the feed.
    if (res.writableLength > STREAM_BACKLOG_MAX) { streams.delete(res); res.destroy(); continue; }
    res.write(line);
  }
}

// The newest events, oldest first: what a page that opens now is replayed.
export const recentEvents = (): readonly CampEvent[] => buffer;

// One event as a page's stream carries it. The id is this start of the camp and the event's number,
// so a browser that reconnects by itself says (in Last-Event-ID) how far it had got, and with which
// start: the next one carries on from the last number saved, so some numbers are given out twice.
export const sseEvent = (e: CampEvent) => `id: ${BOOT_ID}-${e.seq}\ndata: ${JSON.stringify(e)}\n\n`;

// Named SSE control frames sent on /events alongside CampEvent messages:
// - hello: connection metadata and the runs still going when the stream opens
// - replay_done: sent right after all replayed events and before live subscription begins
// - ping: keep-alive heartbeat
export type SseHello = { bootId: string; build?: string | null; running?: string[]; missed?: boolean };
export type SseReplayDone = { bootId: string; running?: string[]; lastSeq?: number };
export const sseNamed = (name: "hello" | "replay_done" | "ping", data: unknown) =>
  `event: ${name}\ndata: ${JSON.stringify(data)}\n\n`;

// Whether a page that has seen the events up to `since` was away so long that some of what came
// after has already left the buffer. Replaying the buffer can't fill that gap: the page has to read
// what it shows again (the hello it's sent says so).
export const missedSince = (since: number) => since < dropped;

// A conversation moved to another outpost: its runs' events leave this one's live feed too.
export function forgetRuns(runs: Set<string>) {
  for (let i = buffer.length - 1; i >= 0; i--) {
    const e = buffer[i] as { type: string; id?: string; expeditionId?: string };
    if (runs.has(e.expeditionId ?? (e.type === "expedition_start" || e.type === "expedition_end" ? e.id ?? "" : ""))) buffer.splice(i, 1);
  }
}

// A page's open event stream: it gets every event from here on, until it closes (or is closed with the camp).
export const addStream = (res: ServerResponse) => { streams.add(res); };
export const dropStream = (res: ServerResponse) => { streams.delete(res); };
export function endStreams() {
  for (const res of streams) res.end();
}
