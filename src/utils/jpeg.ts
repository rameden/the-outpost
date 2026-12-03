// A JPEG from someone else, checked and rewritten before it's kept: walked marker by marker, and
// put back together from only what makes the picture (its tables, its frame, its scans). Whatever
// else rode along is dropped: metadata and comments (APPn, COM), and anything after the picture
// ends, which is where a file that is also something else keeps the something else. A file that
// isn't a whole JPEG of a sane size is refused.
//
// It isn't decoded: the pixels are as sent. What this makes certain is that the bytes kept are a
// JPEG's and nothing more. Knows nothing about Outpost.

export type Jpeg = { data: Buffer; width: number; height: number };

const SOI = 0xd8, EOI = 0xd9, SOS = 0xda, DQT = 0xdb, DHT = 0xc4, DRI = 0xdd;
const FRAMES = new Set([0xc0, 0xc1, 0xc2]); // baseline, extended, progressive (Huffman): what browsers write and read
// The header a plain JFIF file opens with: version 1.1, no density, no thumbnail.
const JFIF = Buffer.from([0xff, 0xe0, 0, 16, 0x4a, 0x46, 0x49, 0x46, 0, 1, 1, 0, 0, 1, 0, 1, 0, 0]);

export function cleanJpeg(buf: Buffer, maxSide = 16_384): Jpeg | null {
  if (buf.length < 4 || buf[0] !== 0xff || buf[1] !== SOI) return null;
  const out: Buffer[] = [Buffer.from([0xff, SOI]), JFIF];
  let p = 2, width = 0, height = 0, frames = 0, scans = 0;
  while (p < buf.length) {
    if (buf[p] !== 0xff) return null;
    while (buf[p] === 0xff) p++; // (fill bytes before a marker)
    const marker = buf[p++];
    if (marker === undefined) return null;
    if (marker === EOI) {
      if (!frames || !scans) return null;
      out.push(Buffer.from([0xff, EOI]));
      return { data: Buffer.concat(out), width, height };
    }
    if (p + 2 > buf.length) return null;
    const len = buf.readUInt16BE(p);
    if (len < 2 || p + len > buf.length) return null;
    const segment = buf.subarray(p, p + len);
    const keep = () => out.push(Buffer.from([0xff, marker]), segment);
    if (FRAMES.has(marker)) {
      if (frames++ || len < 8) return null;
      height = buf.readUInt16BE(p + 3); width = buf.readUInt16BE(p + 5);
      const parts = buf[p + 7];
      if (!width || !height || width > maxSide || height > maxSide || (parts !== 1 && parts !== 3) || len !== 8 + parts * 3) return null;
      keep();
    } else if (marker === DQT || marker === DHT || marker === DRI) keep();
    else if ((marker >= 0xe0 && marker <= 0xef) || marker === 0xfe) { /* metadata, a comment: dropped */ }
    else if (marker === SOS) {
      if (!frames) return null;
      scans++;
      // The scan's header, then its data: up to the next marker that isn't a stuffed zero or a restart.
      let q = p + len;
      while (q < buf.length) {
        if (buf[q] !== 0xff) { q++; continue; }
        const next = buf[q + 1];
        if (next === 0 || (next !== undefined && next >= 0xd0 && next <= 0xd7)) { q += 2; continue; }
        break;
      }
      if (q >= buf.length) return null; // it never ends
      out.push(Buffer.from([0xff, marker]), buf.subarray(p, q));
      p = q;
      continue;
    } else return null; // arithmetic coding, lossless, hierarchical, or not a marker at all
    p += len;
  }
  return null; // no end
}
