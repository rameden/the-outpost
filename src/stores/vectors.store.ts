// The vectors: what each remembered text means, as numbers, kept so a text is put through the
// embedding model once and not on every search (embedder.service.ts makes them, meaning.service.ts
// uses them).
//
// It is derived, never the record. A vector is kept under a hash of the text it was made from, so
// nothing here says where a text lives: a memory line that moves, or is in two places, has one
// vector, and a line that changes has a new hash and is embedded again while the others are left
// alone. The file can be deleted at any time: it's filled again from the camp's files.
//
// One file, camp/vectors.bin: a first line of JSON that names the model and how long its vectors
// are, then one fixed-size record per text (the 20 bytes of its SHA-1, then the vector as 32-bit
// floats). Records are added at the end; a file made by another model, or one that doesn't read
// right, is started again. What's no longer in the camp (a line forgotten, or changed, so its text
// is another) is dropped by keepOnly, which meaning.service.ts calls whenever the camp's files have
// changed: the file is written again only when something has gone.
//
// All of it is held in memory once read: at a camp's size (hundreds of texts, some thousands at
// most) that's a megabyte or a few, and looking through every vector is quicker than any index.
//
// No imports from the rest of the camp, so anything can use it without import cycles.

import { createHash } from "node:crypto";
import { appendFileSync, closeSync, existsSync, openSync, readFileSync, readSync, renameSync, rmSync, statSync, truncateSync, writeFileSync } from "node:fs";
import { PRIVATE_FILE, makeStateDir } from "../utils/atomic.js";
import { campDir, campFile } from "../config/paths.js";

export const VECTORS_PATH = campFile("vectors.bin");
const HASH = 20;

type Held = { model: string; dims: number; head: number; size: number; ino: number; map: Map<string, Float32Array> };
// One per camp folder (tests move between folders; a camp server stays in one).
const held = new Map<string, Held>();
const at = () => `${process.cwd()}|${VECTORS_PATH}`;

// What a text is kept under: its words, however they're spaced.
export const vectorKey = (text: string) => createHash("sha1").update(text.replace(/\s+/g, " ").trim()).digest("hex");

const headOf = (model: string, dims: number) => Buffer.from(JSON.stringify({ outpostVectors: 1, model, dims }) + "\n");

function records(h: Held, buf: Buffer) {
  const size = HASH + h.dims * 4;
  for (let o = 0; o + size <= buf.length; o += size) {
    // (Copied out: the buffer isn't kept, and a Float32Array needs its bytes on a 4-byte boundary.)
    const v = new Float32Array(h.dims);
    for (let k = 0; k < h.dims; k++) v[k] = buf.readFloatLE(o + HASH + k * 4);
    h.map.set(buf.toString("hex", o, o + HASH), v);
  }
}

// The vectors of this camp for one model, in step with the file (another process of the same camp
// may have added to it). A file that isn't this model's, or doesn't read right, counts as empty
// and is replaced by the next write.
function open(model: string, dims: number): Held {
  let h = held.get(at());
  let st: { size: number; ino: number } | null = null;
  try { const s = statSync(VECTORS_PATH); st = { size: s.size, ino: Number(s.ino) }; } catch { /* not there yet */ }
  if (h && h.model === model && h.dims === dims && st && st.ino === h.ino && st.size >= h.size) {
    if (st.size > h.size) {
      // Added to since: read only what's new, in whole records.
      const size = HASH + dims * 4;
      const more = Math.floor((st.size - h.size) / size) * size;
      if (more > 0) {
        const buf = Buffer.alloc(more);
        const fd = openSync(VECTORS_PATH, "r");
        try { readSync(fd, buf, 0, more, h.size); } finally { closeSync(fd); }
        records(h, buf);
        h.size += more;
      }
    }
    return h;
  }
  h = { model, dims, head: 0, size: 0, ino: 0, map: new Map() };
  held.set(at(), h);
  if (!st) return h;
  try {
    const buf = readFileSync(VECTORS_PATH);
    const nl = buf.indexOf(0x0a);
    const head = nl > 0 && nl < 400 ? JSON.parse(buf.toString("utf8", 0, nl)) : null;
    if (head?.outpostVectors !== 1 || head.model !== model || head.dims !== dims) return h; // another model's: started again on the next write
    const size = HASH + dims * 4;
    const whole = Math.floor((buf.length - nl - 1) / size) * size; // a record cut short at the end is left out
    records(h, buf.subarray(nl + 1, nl + 1 + whole));
    h.head = nl + 1;
    h.size = nl + 1 + whole;
    h.ino = st.ino;
  } catch { /* unreadable: as good as empty */ }
  return h;
}

function pack(dims: number, list: [string, Float32Array][]): Buffer {
  const size = HASH + dims * 4;
  const buf = Buffer.alloc(list.length * size);
  list.forEach(([key, v], n) => {
    buf.write(key, n * size, HASH, "hex");
    for (let k = 0; k < dims; k++) buf.writeFloatLE(v[k], n * size + HASH + k * 4);
  });
  return buf;
}

// The whole file, written beside it and moved into place.
function rewrite(h: Held) {
  makeStateDir(campDir());
  const tmp = `${VECTORS_PATH}.${process.pid}.tmp`;
  const head = headOf(h.model, h.dims);
  writeFileSync(tmp, Buffer.concat([head, pack(h.dims, [...h.map])]), { mode: PRIVATE_FILE });
  renameSync(tmp, VECTORS_PATH);
  const st = statSync(VECTORS_PATH);
  h.head = head.length; h.size = st.size; h.ino = Number(st.ino);
}

// A reader over the vectors as they are now: the one kept for a text, if there is one.
export function vectors(model: string, dims: number): { of: (text: string) => Float32Array | undefined; has: (text: string) => boolean; count: number } {
  const h = open(model, dims);
  return { of: (text) => h.map.get(vectorKey(text)), has: (text) => h.map.has(vectorKey(text)), count: h.map.size };
}

// Keep these (each a text and its vector). A write must never fail whoever asked: the vectors are
// in memory either way, and what didn't reach the file is embedded again another time.
export function putVectors(model: string, dims: number, list: { text: string; vector: Float32Array }[]) {
  const h = open(model, dims);
  const fresh: [string, Float32Array][] = [];
  for (const { text, vector } of list) {
    const key = vectorKey(text);
    if (vector.length !== dims || h.map.has(key)) continue;
    h.map.set(key, vector);
    fresh.push([key, vector]);
  }
  if (!fresh.length) return;
  try {
    const size = HASH + dims * 4;
    let st: { size: number; ino: number } | null = null;
    try { const s = statSync(VECTORS_PATH); st = { size: s.size, ino: Number(s.ino) }; } catch { /* not there yet */ }
    // Nothing of this model's there, or it's been replaced under us: write all of what's held.
    if (!st || !h.head || st.ino !== h.ino) return rewrite(h);
    const torn = (st.size - h.head) % size;
    if (torn) truncateSync(VECTORS_PATH, st.size - torn); // a record another write left cut short
    appendFileSync(VECTORS_PATH, pack(dims, fresh));
    // (What another process added in between is read by the next open: h.size stays where our reading stopped.)
    if (st.size - torn === h.size) h.size += fresh.length * size;
  } catch { /* kept in memory only this time */ }
}

// Drop what isn't one of these texts any more, and write the file again without it. How many went.
// An empty list drops nothing (that's dropVectors): a camp with no pieces at all is more likely a
// list that couldn't be read than one where everything was forgotten at once.
export function keepOnly(model: string, dims: number, texts: Iterable<string>): number {
  const h = open(model, dims);
  const wanted = new Set<string>();
  for (const t of texts) wanted.add(vectorKey(t));
  if (!wanted.size) return 0;
  const gone = [...h.map.keys()].filter((k) => !wanted.has(k));
  if (!gone.length) return 0;
  for (const k of gone) h.map.delete(k);
  try { rewrite(h); } catch { /* the next keepOnly does it */ }
  return gone.length;
}

// Forget what's held in memory, so the next use reads the file (tests; nothing is lost).
export function closeVectors() { held.delete(at()); }

// Throw them all away (they're made again from the camp's files).
export function dropVectors() {
  held.delete(at());
  rmSync(VECTORS_PATH, { force: true });
}

export function vectorStats(model: string, dims: number): { count: number; bytes: number } {
  const h = open(model, dims);
  return { count: h.map.size, bytes: existsSync(VECTORS_PATH) ? statSync(VECTORS_PATH).size : 0 };
}
