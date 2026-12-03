// Blocking out parts of a JPEG: on pictures written by libjpeg (tests/fixtures/jpeg/), the blocks a
// box touches come back flat and grey, every other block comes back exactly as it was, and the
// picture given isn't changed.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { REPO } from "../../tests/helpers/sandbox.ts";
import { cleanJpeg } from "./jpeg.ts";
import { blockOut, JpegUnsupported, readBlocks, touched, unblockable, writeBlocks, type JpegBlocks } from "./jpegblock.ts";

const fixture = (name: string) => readFileSync(join(REPO, "tests", "fixtures", "jpeg", name));
const BASELINE = ["shot-420.jpg", "shot-restart.jpg", "shot-grey.jpg"];
const same = (a: Int16Array, b: Int16Array) => a.every((v, i) => v === b[i]);
const flat = (b: Int16Array) => b.every((v) => v === 0);

test("written again with nothing blocked out, a picture's every block is as it was (4:2:0, restarts, grey)", () => {
  for (const name of BASELINE) {
    const was = readBlocks(fixture(name)), again = readBlocks(blockOut(fixture(name), []));
    assert.deepEqual([again.width, again.height, again.restart, again.components.length], [was.width, was.height, was.restart, was.components.length], name);
    was.components.forEach((c, ci) => assert.ok(c.blocks.every((b, i) => same(b, again.components[ci].blocks[i])), `${name}: colour ${ci}`));
  }
  assert.ok(readBlocks(fixture("shot-restart.jpg")).restart > 0, "(the fixture does have restarts)");
});

test("a box's blocks are flat grey in the picture that comes back, the rest untouched, and the picture given is unchanged", () => {
  for (const name of BASELINE) {
    const stored = fixture(name), before = Buffer.from(stored);
    const box = { x: 3, y: 2, w: 60, h: 14 };
    const out = blockOut(stored, [box]);
    assert.deepEqual(stored, before, `${name}: the stored picture isn't touched`);
    assert.notDeepEqual(out, stored, name);
    assert.ok(cleanJpeg(out), `${name}: what comes back is a whole JPEG`);
    const was = readBlocks(stored), now = readBlocks(out);
    const hit = new Set(touched(was, box).map((t) => `${t.component}:${t.index}`));
    let changed = 0;
    was.components.forEach((c, ci) => c.blocks.forEach((b, i) => {
      if (hit.has(`${ci}:${i}`)) { assert.ok(flat(now.components[ci].blocks[i]), `${name}: block ${ci}:${i} is blocked out`); if (!same(b, now.components[ci].blocks[i])) changed++; }
      else assert.ok(same(b, now.components[ci].blocks[i]), `${name}: block ${ci}:${i} outside the box is as it was`);
    }));
    assert.ok(changed > 0, `${name}: what was under the box is gone`);
    // The fixtures are white where the box's corner is: a blocked-out block is no longer white.
    assert.ok(was.components[0].blocks[0][0] > 0 && now.components[0].blocks[0][0] === 0, `${name}: the top-left block went from light to the middle grey`);
  }
});

test("a box is rounded out to the picture's grid, never in", () => {
  const j = readBlocks(fixture("shot-420.jpg")); // 4:2:0: 16×16 groups, four light blocks and one of each colour
  assert.deepEqual([j.hmax, j.vmax], [2, 2]);
  assert.equal(touched(j, { x: 17, y: 17, w: 1, h: 1 }).length, 6, "one pixel: its whole group");
  assert.equal(touched(j, { x: 15, y: 0, w: 2, h: 1 }).length, 12, "two pixels across a group's edge: both groups");
  const g = readBlocks(fixture("shot-grey.jpg"));
  assert.equal(touched(g, { x: 0, y: 0, w: 9, h: 8 }).length, 2, "grey: 8×8 blocks");
});

test("a picture it can't do this to is refused, not passed through", () => {
  assert.throws(() => blockOut(fixture("shot-progressive.jpg"), [{ x: 0, y: 0, w: 8, h: 8 }]), JpegUnsupported);
  assert.match(unblockable(fixture("shot-progressive.jpg"))!, /progressive/, "and its headers alone say so");
  for (const name of BASELINE) assert.equal(unblockable(fixture(name)), null, name);
  assert.ok(unblockable(Buffer.from("not a picture")));
  assert.throws(() => blockOut(Buffer.from("not a picture"), []), JpegUnsupported);
  assert.throws(() => blockOut(fixture("shot-420.jpg").subarray(0, 300), []), JpegUnsupported);
});

test("what it writes reads back as it was written", () => {
  const j: JpegBlocks = readBlocks(fixture("shot-420.jpg"));
  j.components[0].blocks[3][5] = -700; j.components[1].blocks[0][0] = 1000; // (values far from the fixture's own)
  const back = readBlocks(writeBlocks(j));
  assert.equal(back.components[0].blocks[3][5], -700);
  assert.equal(back.components[1].blocks[0][0], 1000);
});

test("nothing inside a box survives: two pictures that differ only inside it come out byte for byte the same", () => {
  // Written by libjpeg from one picture with different writing in one place (a card number, a key).
  const a = fixture("pair-a.jpg"), b = fixture("pair-b.jpg"), box = { x: 16, y: 16, w: 64, h: 16 };
  assert.notDeepEqual(a, b);
  assert.notDeepEqual(blockOut(a, []), blockOut(b, []), "(they do differ, as pictures)");
  assert.deepEqual(blockOut(a, [box]), blockOut(b, [box]));
  // And the same of any change inside, made here: random values in every block the box touches.
  const j = readBlocks(fixture("shot-restart.jpg")), inside = { x: 20, y: 10, w: 40, h: 30 };
  for (const { component, index } of touched(j, inside)) j.components[component].blocks[index].forEach((_, k, blk) => { blk[k] = Math.round(Math.sin(index * 64 + k) * (k ? 40 : 900)); });
  assert.deepEqual(blockOut(writeBlocks(j), [inside]), blockOut(fixture("shot-restart.jpg"), [inside]));
});

test("a picture's size is judged from what it says of itself before anything is decoded; a broken header is the same refusal as any other", async () => {
  const { fakeJpeg } = await import("../../tests/helpers/jpeg.ts");
  const huge = fakeJpeg({ width: 5000, height: 4000 }); // a few hundred bytes that say they're 20 million pixels
  assert.match(unblockable(huge)!, /more pixels than a 3840×2160 screen/);
  const t = performance.now();
  assert.throws(() => blockOut(huge, [{ x: 0, y: 0, w: 8, h: 8 }]), JpegUnsupported);
  assert.ok(performance.now() - t < 50, "refused without decoding");
  // A restart interval cut short.
  const shot = fixture("shot-420.jpg"), at = shot.indexOf(Buffer.from([0xff, 0xda]));
  const dri = Buffer.concat([shot.subarray(0, at), Buffer.from([0xff, 0xdd, 0x00, 0x02]), shot.subarray(at)]);
  assert.throws(() => blockOut(dri, []), JpegUnsupported);
  assert.throws(() => readBlocks(dri), JpegUnsupported);
});

test("the most pixels a picture with a box may have is a screen's: a few hundred bytes that decode to 4096×4096 are refused before decoding", async () => {
  const { paddedJpeg } = await import("../../tests/helpers/jpeg.ts");
  const box = [{ x: 0, y: 0, w: 8, h: 8 }];
  // (It does decode: a small one comes back with the box blocked out.)
  assert.ok(readBlocks(blockOut(paddedJpeg(64, 64), box)).components[0].blocks.length);
  const tall = paddedJpeg(4096, 4096);
  assert.ok(tall.length < 200);
  assert.match(unblockable(tall)!, /more pixels than a 3840×2160 screen/);
  const t = performance.now();
  assert.throws(() => blockOut(tall, box), JpegUnsupported);
  assert.ok(performance.now() - t < 50, "refused without decoding");
  assert.equal(unblockable(paddedJpeg(3840, 2160)), null, "a 4K screen's picture can have parts blocked out");
  assert.equal(unblockable(paddedJpeg(2560, 1600)), null, "the recorder's default tab at twice the scale can");
});
