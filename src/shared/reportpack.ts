// A bug report as one file, to hand to someone or send to an outpost: a zip holding report.json
// (./bugreport.ts) and its pictures in shots/, the same layout a report has on disk
// (stores/bugreports.store.ts). Written here with nothing but bytes, so the recorder extension
// packs with the same code the tests unpack with; the outpost reads it back in
// services/browser/reportimport.service.ts, trusting none of it.
//
// The files are stored, not deflated: the pictures are JPEGs already, and it keeps this small.

import type { BugReport } from "./bugreport.js";

export const REPORT_FILE = "report.json";
export const SHOTS_DIR = "shots/";
// A picture's name: a step's number, or the page as it was left.
export const SHOT_NAME = /^(?:\d{1,4}|end)\.jpg$/;
export const REPORT_ARCHIVE_TYPE = "application/zip";

const CRC = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
function crc(bytes: Uint8Array): number { let c = 0xffffffff; for (let i = 0; i < bytes.length; i++) c = CRC[(c ^ bytes[i]) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; }

// A zip of the files as they are: each one's header and bytes, then the list of them all, then
// where the list is.
export function zipStored(files: { name: string; data: Uint8Array }[]): Uint8Array {
  const enc = new TextEncoder();
  const parts: Uint8Array[] = [], list: Uint8Array[] = [];
  let at = 0;
  for (const f of files) {
    const name = enc.encode(f.name), sum = crc(f.data);
    const head = new Uint8Array(30 + name.length), h = new DataView(head.buffer);
    h.setUint32(0, 0x04034b50, true); h.setUint16(4, 20, true); h.setUint16(6, 0x0800, true); // names in UTF-8
    h.setUint32(14, sum, true); h.setUint32(18, f.data.length, true); h.setUint32(22, f.data.length, true); h.setUint16(26, name.length, true);
    head.set(name, 30);
    const line = new Uint8Array(46 + name.length), l = new DataView(line.buffer);
    l.setUint32(0, 0x02014b50, true); l.setUint16(4, 20, true); l.setUint16(6, 20, true); l.setUint16(8, 0x0800, true);
    l.setUint32(16, sum, true); l.setUint32(20, f.data.length, true); l.setUint32(24, f.data.length, true); l.setUint16(28, name.length, true); l.setUint32(42, at, true);
    line.set(name, 46);
    parts.push(head, f.data); list.push(line);
    at += head.length + f.data.length;
  }
  const listed = list.reduce((n, x) => n + x.length, 0);
  const end = new Uint8Array(22), e = new DataView(end.buffer);
  e.setUint32(0, 0x06054b50, true); e.setUint16(8, files.length, true); e.setUint16(10, files.length, true); e.setUint32(12, listed, true); e.setUint32(16, at, true);
  const out = new Uint8Array(at + listed + 22);
  let p = 0;
  for (const x of [...parts, ...list, end]) { out.set(x, p); p += x.length; }
  return out;
}

// The report and its pictures (name → JPEG) as one archive. A picture no step names, or with a
// name that isn't a picture's, is left out.
export function packReport(report: BugReport, shots: Iterable<[string, Uint8Array]>): Uint8Array {
  const named = new Set([...report.steps.map((s) => s.shot), report.endShot].filter(Boolean));
  const files: { name: string; data: Uint8Array }[] = [{ name: REPORT_FILE, data: new TextEncoder().encode(JSON.stringify(report)) }];
  for (const [name, data] of shots) if (SHOT_NAME.test(name) && named.has(name)) files.push({ name: SHOTS_DIR + name, data });
  return zipStored(files);
}

// What to call the file: bug-report-save-does-nothing.zip.
export const archiveName = (report: Pick<BugReport, "title">) =>
  `bug-report-${report.title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40) || "untitled"}.zip`;
