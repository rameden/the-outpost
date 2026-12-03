// A JPEG's structure, written by hand: enough of one for what only walks its markers (utils/jpeg.ts),
// with room for what a test wants riding along (metadata, a comment, bytes after the end).
const seg = (marker: number, body: Buffer | number[]) => { const b = Buffer.from(body); const head = Buffer.alloc(4); head[0] = 0xff; head[1] = marker; head.writeUInt16BE(b.length + 2, 2); return Buffer.concat([head, b]); };

export function fakeJpeg(o: { width?: number; height?: number; exif?: string; comment?: string; after?: string | Buffer; end?: boolean } = {}): Buffer {
  const { width = 640, height = 400 } = o;
  const frame = Buffer.from([8, height >> 8, height & 255, width >> 8, width & 255, 3, 1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1]);
  return Buffer.concat([
    Buffer.from([0xff, 0xd8]),
    seg(0xe0, [...Buffer.from("JFIF\0"), 1, 1, 0, 0, 1, 0, 1, 0, 0]),
    ...(o.exif ? [seg(0xe1, Buffer.from(`Exif\0\0${o.exif}`))] : []),
    ...(o.comment ? [seg(0xfe, Buffer.from(o.comment))] : []),
    seg(0xdb, [0, ...new Array(64).fill(1)]),
    seg(0xc0, frame),
    seg(0xc4, [0, ...new Array(16).fill(0)]),
    seg(0xda, [3, 1, 0, 2, 0x11, 3, 0x11, 0, 63, 0]),
    Buffer.from([0x12, 0x34, 0xff, 0x00, 0x56, 0xff, 0xd0, 0x78]), // the scan: a stuffed zero and a restart in it
    ...(o.end === false ? [] : [Buffer.from([0xff, 0xd9])]),
    ...(o.after ? [Buffer.from(o.after)] : []),
  ]);
}
