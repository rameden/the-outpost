// Blocking out parts of a JPEG for good: the boxes given are painted a flat grey in the picture
// itself, and what was there isn't in the file that comes back.
//
// It works on the picture's coefficients, without turning them into pixels: the scan is read
// (Huffman-decoded) block by block, every 8×8 block of every colour a box touches is replaced by
// one with no detail and a middle-grey value, and the whole scan is written again (with the
// standard tables, which can write any value a baseline JPEG holds). Blocks no box touches are
// written back exactly as they were, so the rest of the picture loses nothing; a box is rounded
// out to the picture's own grid (8 or 16 pixels), so what's covered is never less than asked.
//
// Baseline JPEGs only (8-bit, one scan holding every colour, or grey): what Chrome's screenshots
// and the recorder's are. A progressive or 12-bit one is refused, not passed through. Knows
// nothing about Outpost.

export type Box = { x: number; y: number; w: number; h: number };

export class JpegUnsupported extends Error {}

// The most pixels a picture may have for this: what it says of itself is checked before anything
// is decoded, since decoding costs time and memory by its size, not its bytes (a few hundred bytes
// can say 4096×4096 and decode). A report's pictures are screenshots: the recorder's are its tab's
// viewport at its scale (1280×800 by default, 2560×1600 at twice the scale), the extension's the
// visible tab at its CSS size. A 4K screen's worth (3840×2160) holds those; a bigger picture with a
// box on it is withheld, as one this can't read is.
const SCREEN = { w: 3840, h: 2160 };
export const MAX_PIXELS = SCREEN.w * SCREEN.h;

const SOI = 0xd8, EOI = 0xd9, SOS = 0xda, DQT = 0xdb, DHT = 0xc4, DRI = 0xdd;
const RST0 = 0xd0, RST7 = 0xd7;
const BASELINE = new Set([0xc0, 0xc1]); // (0xc1, extended, is the same scan at 8 bits)

type Table = { maxcode: Int32Array; valptr: Int32Array; mincode: Int32Array; vals: number[] };
type Component = { id: number; h: number; v: number; tq: number; td: number; ta: number; perLine: number; perColumn: number; blocks: Int16Array[] };
// A picture read as far as its coefficients: what's needed to write it again.
export type JpegBlocks = { width: number; height: number; marker: number; quant: Buffer[]; restart: number; components: Component[]; mcusX: number; mcusY: number; hmax: number; vmax: number };

function table(bits: number[], vals: number[]): Table {
  const maxcode = new Int32Array(18).fill(-1), valptr = new Int32Array(17), mincode = new Int32Array(17);
  let code = 0, k = 0;
  for (let l = 1; l <= 16; l++) {
    valptr[l] = k; mincode[l] = code;
    code += bits[l - 1]; k += bits[l - 1];
    maxcode[l] = bits[l - 1] ? code - 1 : -1;
    code <<= 1;
  }
  maxcode[17] = 0x7fffffff;
  return { maxcode, valptr, mincode, vals };
}

// The entropy-coded data between restarts, unstuffed, and where the scan ends.
function intervals(buf: Buffer, p: number): { parts: Buffer[]; end: number } {
  const parts: Buffer[] = [];
  const out = Buffer.allocUnsafe(buf.length - p); // (unstuffed, it's never longer than it was)
  let n = 0, from = 0;
  while (p < buf.length) {
    const b = buf[p];
    if (b !== 0xff) { out[n++] = b; p++; continue; }
    const next = buf[p + 1];
    if (next === 0x00) { out[n++] = 0xff; p += 2; continue; }
    if (next === 0xff) { p++; continue; } // a fill byte
    if (next >= RST0 && next <= RST7) { parts.push(out.subarray(from, n)); from = n; p += 2; continue; }
    break; // any other marker ends the scan
  }
  parts.push(out.subarray(from, n));
  return { parts, end: p };
}

class Bits {
  private p = 0; private acc = 0; private n = 0;
  private data: Buffer;
  constructor(data: Buffer) { this.data = data; }
  bit(): number {
    if (!this.n) { this.acc = this.p < this.data.length ? this.data[this.p++] : 0xff; this.n = 8; } // (past the end reads as the 1s a scan is padded with)
    this.n--;
    return (this.acc >> this.n) & 1;
  }
  bits(k: number): number { let v = 0; for (let i = 0; i < k; i++) v = (v << 1) | this.bit(); return v; }
  decode(t: Table): number {
    let code = this.bit(), l = 1;
    while (l <= 16 && code > t.maxcode[l]) { code = (code << 1) | this.bit(); l++; }
    if (l > 16) throw new JpegUnsupported("The picture's data doesn't read as its tables say.");
    return t.vals[t.valptr[l] + code - t.mincode[l]];
  }
}
const extend = (v: number, s: number) => (s && v < 1 << (s - 1) ? v - (1 << s) + 1 : v);

// Whether a JPEG is one blockOut can do, from its headers alone (nothing is decoded): the reason
// it isn't, or nothing. (Its data can still turn out not to read; blockOut throws then.)
export function unblockable(buf: Buffer): string | null {
  if (buf.length < 4 || buf[0] !== 0xff || buf[1] !== SOI) return "That isn't a JPEG.";
  let p = 2, colours = 0;
  while (p + 4 <= buf.length) {
    if (buf[p] !== 0xff) return "The picture's markers don't read.";
    while (buf[p] === 0xff) p++;
    const marker = buf[p++];
    if (p + 10 > buf.length) return "The picture is cut short.";
    const len = buf.readUInt16BE(p);
    if (len < 2) return "The picture's markers don't read.";
    if (marker >= 0xc0 && marker <= 0xcf && marker !== DHT && marker !== 0xc8 && marker !== 0xcc) {
      if (!BASELINE.has(marker) || buf[p + 2] !== 8) return "Only a baseline JPEG's parts can be blocked out (this one is progressive or more than 8-bit).";
      if (buf.readUInt16BE(p + 3) * buf.readUInt16BE(p + 5) > MAX_PIXELS) return `The picture has more pixels than a ${SCREEN.w}×${SCREEN.h} screen.`;
      colours = buf[p + 7];
    } else if (marker === SOS) return colours && buf[p + 2] === colours ? null : "Only a picture with all its colours in one scan can be blocked out.";
    p += len;
  }
  return "The picture has no scan.";
}

// Read a baseline JPEG as far as its coefficients (in zigzag order, the DC as its value, not its difference).
export function readBlocks(buf: Buffer): JpegBlocks {
  if (buf.length < 4 || buf[0] !== 0xff || buf[1] !== SOI) throw new JpegUnsupported("That isn't a JPEG.");
  const quant: Buffer[] = [], dc = new Map<number, Table>(), ac = new Map<number, Table>();
  let p = 2, restart = 0, frame: { width: number; height: number; marker: number; components: Component[] } | null = null;
  while (p < buf.length) {
    if (buf[p] !== 0xff) throw new JpegUnsupported("The picture's markers don't read.");
    while (buf[p] === 0xff) p++;
    const marker = buf[p++];
    if (marker === EOI || marker === undefined) break;
    if (p + 2 > buf.length) throw new JpegUnsupported("The picture is cut short.");
    const len = buf.readUInt16BE(p);
    const body = buf.subarray(p + 2, p + len);
    if (len < 2 || body.length !== len - 2) throw new JpegUnsupported("The picture is cut short.");
    p += len;
    if (marker === DQT) quant.push(Buffer.from(body));
    else if (marker === DHT) {
      let q = 0;
      while (q < body.length) {
        const tc = body[q] >> 4, th = body[q] & 15;
        const bits = [...body.subarray(q + 1, q + 17)];
        const count = bits.reduce((a, b) => a + b, 0);
        const vals = [...body.subarray(q + 17, q + 17 + count)];
        if (bits.length !== 16 || vals.length !== count) throw new JpegUnsupported("A table in the picture is cut short.");
        (tc === 0 ? dc : ac).set(th, table(bits, vals));
        q += 17 + count;
      }
    } else if (marker === DRI) { if (body.length < 2) throw new JpegUnsupported("The picture's restart interval is cut short."); restart = body.readUInt16BE(0); }
    else if (marker >= 0xc0 && marker <= 0xcf && marker !== DHT && marker !== 0xc8 && marker !== 0xcc) {
      if (!BASELINE.has(marker) || body[0] !== 8) throw new JpegUnsupported("Only a baseline JPEG's parts can be blocked out (this one is progressive or more than 8-bit).");
      if (frame) throw new JpegUnsupported("The picture has two frames.");
      const height = body.readUInt16BE(1), width = body.readUInt16BE(3), n = body[5];
      if (!width || !height || !n || n > 4) throw new JpegUnsupported("The picture's frame doesn't read.");
      const components: Component[] = [];
      for (let i = 0; i < n; i++) {
        const o = 6 + i * 3;
        components.push({ id: body[o], h: body[o + 1] >> 4, v: body[o + 1] & 15, tq: body[o + 2], td: 0, ta: 0, perLine: 0, perColumn: 0, blocks: [] });
      }
      frame = { width, height, marker, components };
    } else if (marker === SOS) {
      if (!frame) throw new JpegUnsupported("The picture's scan comes before its frame.");
      const ns = body[0];
      if (ns !== frame.components.length) throw new JpegUnsupported("Only a picture with all its colours in one scan can be blocked out.");
      for (let i = 0; i < ns; i++) {
        const c = frame.components.find((x) => x.id === body[1 + i * 2]);
        if (!c) throw new JpegUnsupported("The picture's scan names a colour it doesn't have.");
        c.td = body[2 + i * 2] >> 4; c.ta = body[2 + i * 2] & 15;
      }
      const { parts, end } = intervals(buf, p);
      p = end;
      return decodeScan({ ...frame, quant, restart }, parts, dc, ac);
    }
  }
  throw new JpegUnsupported("The picture has no scan.");
}

function decodeScan(f: { width: number; height: number; marker: number; components: Component[]; quant: Buffer[]; restart: number }, parts: Buffer[], dc: Map<number, Table>, ac: Map<number, Table>): JpegBlocks {
  const single = f.components.length === 1;
  if (single) { f.components[0].h = 1; f.components[0].v = 1; } // (one colour is read block by block, whatever its factors say)
  const hmax = Math.max(...f.components.map((c) => c.h)), vmax = Math.max(...f.components.map((c) => c.v));
  if (f.components.some((c) => c.h < 1 || c.h > 4 || c.v < 1 || c.v > 4)) throw new JpegUnsupported("The picture's sampling doesn't read.");
  const mcusX = Math.ceil(f.width / (8 * hmax)), mcusY = Math.ceil(f.height / (8 * vmax));
  for (const c of f.components) {
    c.perLine = mcusX * c.h; c.perColumn = mcusY * c.v;
    const all = new Int16Array(c.perLine * c.perColumn * 64); // (one buffer for all of them: a buffer each costs far more than its 128 bytes)
    c.blocks = Array.from({ length: c.perLine * c.perColumn }, (_, i) => all.subarray(i * 64, i * 64 + 64));
    if (!dc.has(c.td) || !ac.has(c.ta)) throw new JpegUnsupported("The picture's scan names a table it doesn't have.");
  }
  const total = mcusX * mcusY, every = f.restart || total;
  let part = 0, bits = new Bits(parts[0] ?? Buffer.alloc(0));
  const pred = f.components.map(() => 0);
  for (let m = 0; m < total; m++) {
    if (m && m % every === 0) { part++; bits = new Bits(parts[part] ?? Buffer.alloc(0)); pred.fill(0); }
    const mx = m % mcusX, my = Math.floor(m / mcusX);
    f.components.forEach((c, ci) => {
      const dt = dc.get(c.td)!, at = ac.get(c.ta)!;
      for (let by = 0; by < c.v; by++) for (let bx = 0; bx < c.h; bx++) {
        const blk = c.blocks[(my * c.v + by) * c.perLine + mx * c.h + bx];
        const s = bits.decode(dt);
        if (s > 11) throw new JpegUnsupported("The picture's data doesn't read as its tables say.");
        pred[ci] += extend(bits.bits(s), s);
        blk[0] = pred[ci];
        for (let k = 1; k < 64;) {
          const rs = bits.decode(at), r = rs >> 4, size = rs & 15;
          if (!size) { if (r !== 15) break; k += 16; continue; }
          k += r;
          if (k > 63) throw new JpegUnsupported("The picture's data doesn't read as its tables say.");
          blk[k++] = extend(bits.bits(size), size);
        }
      }
    });
  }
  return { width: f.width, height: f.height, marker: f.marker, quant: f.quant, restart: f.restart, components: f.components, mcusX, mcusY, hmax, vmax };
}

// ---- writing ----

// The standard tables (ITU T.81, Annex K): between them they hold every symbol a baseline scan can need.
const STD = {
  dcL: { bits: [0, 1, 5, 1, 1, 1, 1, 1, 1, 0, 0, 0, 0, 0, 0, 0], vals: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11] },
  dcC: { bits: [0, 3, 1, 1, 1, 1, 1, 1, 1, 1, 1, 0, 0, 0, 0, 0], vals: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11] },
  acL: { bits: [0, 2, 1, 3, 3, 2, 4, 3, 5, 5, 4, 4, 0, 0, 1, 0x7d], vals: [
    0x01, 0x02, 0x03, 0x00, 0x04, 0x11, 0x05, 0x12, 0x21, 0x31, 0x41, 0x06, 0x13, 0x51, 0x61, 0x07, 0x22, 0x71, 0x14, 0x32, 0x81, 0x91, 0xa1, 0x08,
    0x23, 0x42, 0xb1, 0xc1, 0x15, 0x52, 0xd1, 0xf0, 0x24, 0x33, 0x62, 0x72, 0x82, 0x09, 0x0a, 0x16, 0x17, 0x18, 0x19, 0x1a, 0x25, 0x26, 0x27, 0x28,
    0x29, 0x2a, 0x34, 0x35, 0x36, 0x37, 0x38, 0x39, 0x3a, 0x43, 0x44, 0x45, 0x46, 0x47, 0x48, 0x49, 0x4a, 0x53, 0x54, 0x55, 0x56, 0x57, 0x58, 0x59,
    0x5a, 0x63, 0x64, 0x65, 0x66, 0x67, 0x68, 0x69, 0x6a, 0x73, 0x74, 0x75, 0x76, 0x77, 0x78, 0x79, 0x7a, 0x83, 0x84, 0x85, 0x86, 0x87, 0x88, 0x89,
    0x8a, 0x92, 0x93, 0x94, 0x95, 0x96, 0x97, 0x98, 0x99, 0x9a, 0xa2, 0xa3, 0xa4, 0xa5, 0xa6, 0xa7, 0xa8, 0xa9, 0xaa, 0xb2, 0xb3, 0xb4, 0xb5, 0xb6,
    0xb7, 0xb8, 0xb9, 0xba, 0xc2, 0xc3, 0xc4, 0xc5, 0xc6, 0xc7, 0xc8, 0xc9, 0xca, 0xd2, 0xd3, 0xd4, 0xd5, 0xd6, 0xd7, 0xd8, 0xd9, 0xda, 0xe1, 0xe2,
    0xe3, 0xe4, 0xe5, 0xe6, 0xe7, 0xe8, 0xe9, 0xea, 0xf1, 0xf2, 0xf3, 0xf4, 0xf5, 0xf6, 0xf7, 0xf8, 0xf9, 0xfa] },
  acC: { bits: [0, 2, 1, 2, 4, 4, 3, 4, 7, 5, 4, 4, 0, 1, 2, 0x77], vals: [
    0x00, 0x01, 0x02, 0x03, 0x11, 0x04, 0x05, 0x21, 0x31, 0x06, 0x12, 0x41, 0x51, 0x07, 0x61, 0x71, 0x13, 0x22, 0x32, 0x81, 0x08, 0x14, 0x42, 0x91,
    0xa1, 0xb1, 0xc1, 0x09, 0x23, 0x33, 0x52, 0xf0, 0x15, 0x62, 0x72, 0xd1, 0x0a, 0x16, 0x24, 0x34, 0xe1, 0x25, 0xf1, 0x17, 0x18, 0x19, 0x1a, 0x26,
    0x27, 0x28, 0x29, 0x2a, 0x35, 0x36, 0x37, 0x38, 0x39, 0x3a, 0x43, 0x44, 0x45, 0x46, 0x47, 0x48, 0x49, 0x4a, 0x53, 0x54, 0x55, 0x56, 0x57, 0x58,
    0x59, 0x5a, 0x63, 0x64, 0x65, 0x66, 0x67, 0x68, 0x69, 0x6a, 0x73, 0x74, 0x75, 0x76, 0x77, 0x78, 0x79, 0x7a, 0x82, 0x83, 0x84, 0x85, 0x86, 0x87,
    0x88, 0x89, 0x8a, 0x92, 0x93, 0x94, 0x95, 0x96, 0x97, 0x98, 0x99, 0x9a, 0xa2, 0xa3, 0xa4, 0xa5, 0xa6, 0xa7, 0xa8, 0xa9, 0xaa, 0xb2, 0xb3, 0xb4,
    0xb5, 0xb6, 0xb7, 0xb8, 0xb9, 0xba, 0xc2, 0xc3, 0xc4, 0xc5, 0xc6, 0xc7, 0xc8, 0xc9, 0xca, 0xd2, 0xd3, 0xd4, 0xd5, 0xd6, 0xd7, 0xd8, 0xd9, 0xda,
    0xe2, 0xe3, 0xe4, 0xe5, 0xe6, 0xe7, 0xe8, 0xe9, 0xea, 0xf2, 0xf3, 0xf4, 0xf5, 0xf6, 0xf7, 0xf8, 0xf9, 0xfa] },
};
type Codes = { code: Uint16Array; size: Uint8Array };
function codes({ bits, vals }: { bits: number[]; vals: number[] }): Codes {
  const code = new Uint16Array(256), size = new Uint8Array(256);
  let c = 0, k = 0;
  for (let l = 1; l <= 16; l++) { for (let i = 0; i < bits[l - 1]; i++) { code[vals[k]] = c++; size[vals[k]] = l; k++; } c <<= 1; }
  return { code, size };
}
const ENC = { dcL: codes(STD.dcL), dcC: codes(STD.dcC), acL: codes(STD.acL), acC: codes(STD.acC) };

class Writer {
  private buf = Buffer.allocUnsafe(1 << 16); private len = 0; private acc = 0; private n = 0;
  byte(b: number) {
    if (this.len === this.buf.length) { const bigger = Buffer.allocUnsafe(this.buf.length * 2); this.buf.copy(bigger); this.buf = bigger; }
    this.buf[this.len++] = b;
  }
  get out() { return this.buf.subarray(0, this.len); }
  put(v: number, k: number) {
    for (let i = k - 1; i >= 0; i--) {
      this.acc = (this.acc << 1) | ((v >> i) & 1); this.n++;
      if (this.n === 8) { this.byte(this.acc); if (this.acc === 0xff) this.byte(0); this.acc = 0; this.n = 0; }
    }
  }
  sym(t: Codes, s: number) { if (!t.size[s]) throw new JpegUnsupported("A value in the picture can't be written."); this.put(t.code[s], t.size[s]); }
  flush() { if (this.n) this.put(0x7f, 8 - this.n); } // (padded with 1s)
}
const category = (v: number) => { let a = Math.abs(v), s = 0; while (a) { s++; a >>= 1; } return s; };
const amount = (v: number, s: number) => (v < 0 ? v + (1 << s) - 1 : v);
const seg = (marker: number, body: Buffer | number[]) => { const b = Buffer.from(body); const head = Buffer.alloc(4); head[0] = 0xff; head[1] = marker; head.writeUInt16BE(b.length + 2, 2); return Buffer.concat([head, b]); };
const JFIF = [0x4a, 0x46, 0x49, 0x46, 0, 1, 1, 0, 0, 1, 0, 1, 0, 0];

// Write a picture read with readBlocks (its coefficients changed or not) as a baseline JPEG.
export function writeBlocks(j: JpegBlocks): Buffer {
  const w = new Writer();
  const total = j.mcusX * j.mcusY, every = j.restart || total;
  const pred = j.components.map(() => 0);
  let rst = 0;
  for (let m = 0; m < total; m++) {
    if (m && m % every === 0) { w.flush(); w.byte(0xff); w.byte(RST0 + (rst++ & 7)); pred.fill(0); }
    const mx = m % j.mcusX, my = Math.floor(m / j.mcusX);
    j.components.forEach((c, ci) => {
      const dt = ci === 0 ? ENC.dcL : ENC.dcC, at = ci === 0 ? ENC.acL : ENC.acC;
      for (let by = 0; by < c.v; by++) for (let bx = 0; bx < c.h; bx++) {
        const blk = c.blocks[(my * c.v + by) * c.perLine + mx * c.h + bx];
        const diff = blk[0] - pred[ci]; pred[ci] = blk[0];
        const s = category(diff);
        w.sym(dt, s); if (s) w.put(amount(diff, s), s);
        let run = 0;
        for (let k = 1; k < 64; k++) {
          const v = blk[k];
          if (!v) { run++; continue; }
          while (run > 15) { w.sym(at, 0xf0); run -= 16; }
          const size = category(v);
          w.sym(at, (run << 4) | size); w.put(amount(v, size), size);
          run = 0;
        }
        if (run) w.sym(at, 0x00);
      }
    });
  }
  w.flush();
  const frame = [8, j.height >> 8, j.height & 255, j.width >> 8, j.width & 255, j.components.length, ...j.components.flatMap((c) => [c.id, (c.h << 4) | c.v, c.tq])];
  const dht = (tc: number, th: number, t: { bits: number[]; vals: number[] }) => [(tc << 4) | th, ...t.bits, ...t.vals];
  const chroma = j.components.length > 1;
  return Buffer.concat([
    Buffer.from([0xff, SOI]), seg(0xe0, JFIF),
    ...j.quant.map((q) => seg(DQT, q)),
    seg(j.marker, frame),
    seg(DHT, [...dht(0, 0, STD.dcL), ...dht(1, 0, STD.acL), ...(chroma ? [...dht(0, 1, STD.dcC), ...dht(1, 1, STD.acC)] : [])]),
    ...(j.restart ? [seg(DRI, [j.restart >> 8, j.restart & 255])] : []),
    seg(SOS, [j.components.length, ...j.components.flatMap((c, i) => [c.id, i === 0 ? 0x00 : 0x11]), 0, 63, 0]),
    w.out, Buffer.from([0xff, EOI]),
  ]);
}

// The blocks a box touches, rounded out to whole groups of blocks (the picture's grid), for each colour.
export function touched(j: JpegBlocks, box: Box): { component: number; index: number }[] {
  const mw = 8 * j.hmax, mh = 8 * j.vmax;
  const x0 = Math.max(0, Math.floor(box.x / mw)), y0 = Math.max(0, Math.floor(box.y / mh));
  const x1 = Math.min(j.mcusX - 1, Math.floor((box.x + box.w - 1) / mw)), y1 = Math.min(j.mcusY - 1, Math.floor((box.y + box.h - 1) / mh));
  const out: { component: number; index: number }[] = [];
  for (let my = y0; my <= y1; my++) for (let mx = x0; mx <= x1; mx++) {
    j.components.forEach((c, ci) => {
      for (let by = 0; by < c.v; by++) for (let bx = 0; bx < c.h; bx++) out.push({ component: ci, index: (my * c.v + by) * c.perLine + mx * c.h + bx });
    });
  }
  return out;
}

// The picture with every box blocked out: a new JPEG; the one given is left as it was.
// Throws JpegUnsupported for a picture it can't do this to.
export function blockOut(jpeg: Buffer, boxes: Box[]): Buffer {
  const why = unblockable(jpeg);
  if (why) throw new JpegUnsupported(why);
  let j: JpegBlocks;
  try { j = readBlocks(jpeg); } catch (e) { throw e instanceof JpegUnsupported ? e : new JpegUnsupported("The picture doesn't read."); }
  for (const box of boxes) for (const { component, index } of touched(j, box)) j.components[component].blocks[index].fill(0); // (all zero: no detail, and the middle grey)
  return writeBlocks(j);
}
