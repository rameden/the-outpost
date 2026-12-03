// A JPEG from outside, checked and rewritten: only the picture is kept.
import { test } from "node:test";
import assert from "node:assert/strict";
import { fakeJpeg } from "../../tests/helpers/jpeg.ts";
import { cleanJpeg } from "./jpeg.ts";

test("a JPEG comes back with its size, without its metadata, its comment or anything after its end", () => {
  const plain = cleanJpeg(fakeJpeg())!;
  assert.deepEqual([plain.width, plain.height], [640, 400]);
  const loaded = cleanJpeg(fakeJpeg({ exif: "GPS 51.5,-0.1", comment: "<script>alert(1)</script>", after: "PK\x03\x04 a zip rides behind" }))!;
  assert.deepEqual(loaded.data, plain.data, "the same picture, whatever rode along");
  for (const gone of ["GPS", "script", "PK"]) assert.ok(!loaded.data.includes(gone), gone);
  assert.deepEqual(cleanJpeg(plain.data)!.data, plain.data, "and cleaning it again changes nothing");
  assert.deepEqual([...plain.data.subarray(0, 4)], [0xff, 0xd8, 0xff, 0xe0]);
  assert.deepEqual([...plain.data.subarray(-2)], [0xff, 0xd9]);
});

test("what isn't a whole JPEG of a sane size is refused", () => {
  assert.equal(cleanJpeg(Buffer.from("not a picture at all")), null);
  assert.equal(cleanJpeg(Buffer.from([0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10, 0, 0, 0, 13])), null, "a PNG");
  assert.equal(cleanJpeg(Buffer.from("<svg xmlns='http://www.w3.org/2000/svg'><script/></svg>")), null);
  assert.equal(cleanJpeg(fakeJpeg({ end: false })), null, "no end");
  assert.equal(cleanJpeg(fakeJpeg().subarray(0, 60)), null, "cut short");
  assert.equal(cleanJpeg(fakeJpeg({ width: 60_000 })), null, "wider than any screen");
  assert.equal(cleanJpeg(fakeJpeg({ width: 9000 }), 8192), null);
  assert.equal(cleanJpeg(Buffer.from([0xff, 0xd8, 0xff, 0xd9])), null, "no picture in it");
  const lied = fakeJpeg(); lied.writeUInt16BE(60_000, 4); // a segment that says it's longer than the file
  assert.equal(cleanJpeg(lied), null);
});
