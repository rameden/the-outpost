// Makes the README's looping GIFs of docs/films/stars-to-mark.html, one per theme:
//   npx electron scripts/film-gif.cjs      (or: npm run film:gif)
// The film is opened in a hidden window, sought frame by frame through its scrub bar, and each frame is read off
// the canvas. Nothing else on the machine is needed: the GIF encoder is the second half of this file.
'use strict';
const { app, BrowserWindow, nativeImage } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const FILM = path.join(__dirname, '..', 'docs', 'films', 'stars-to-mark.html');
const OUT = theme => path.join(__dirname, '..', 'docs', 'films', 'stars-to-mark-' + theme + '.gif');
const WIDTH = 560, HEIGHT = 315;   // the GIF's size
const SUPER = 2;                   // the canvas is drawn this many times larger and averaged down, so the small stars stay soft
const FPS = 20, DELAY_CS = 100 / FPS;   // a GIF counts its delays in hundredths of a second
const COLOURS = 255;               // the palette; the 256th entry is "same as the frame before"
const TRANSPARENT = 255;

// ---- reading the frames ----

async function capture(theme) {
  const win = new BrowserWindow({ show: false, width: WIDTH, height: HEIGHT, useContentSize: true, webPreferences: { backgroundThrottling: false } });
  // the film asks for web fonts it never draws with: nothing leaves this machine
  win.webContents.session.webRequest.onBeforeRequest((d, done) => done({ cancel: !/^(file|devtools):/.test(d.url) }));
  await win.loadURL(pathToFileURL(FILM).href + '?embed&theme=' + theme);
  const loop = await win.webContents.executeJavaScript(`(() => {
    const play = document.getElementById('play');
    if (play.textContent === 'Pause') play.click();
    return parseFloat(document.getElementById('scrub').max);
  })()`);
  const count = Math.round(loop * FPS), frames = [];
  for (let i = 0; i < count; i++) {
    // frame i is t = i * loop / count, and t = loop is never drawn: the last frame is one step short of the first
    const url = await win.webContents.executeJavaScript(`(() => {
      const cv = document.getElementById('stage'), scrub = document.getElementById('scrub');
      if (cv.width !== ${WIDTH * SUPER}) { cv.width = ${WIDTH * SUPER}; cv.height = ${HEIGHT * SUPER}; }
      scrub.value = ${(i * loop / count).toFixed(4)};
      scrub.dispatchEvent(new Event('input'));
      return cv.toDataURL('image/png');
    })()`);
    const img = nativeImage.createFromDataURL(url), size = img.getSize();
    if (size.width !== WIDTH * SUPER || size.height !== HEIGHT * SUPER) throw new Error('frame ' + i + ' came back ' + size.width + 'x' + size.height);
    frames.push(shrink(img.toBitmap()));
    if (i % 20 === 0) process.stdout.write('\r' + theme + ': frame ' + i + '/' + count);
  }
  process.stdout.write('\r' + theme + ': ' + count + ' frames read      \n');
  win.destroy();
  return frames;
}

// BGRA at SUPER times the size -> RGB at the GIF's size, each pixel the mean of its block
function shrink(bgra) {
  const out = new Uint8Array(WIDTH * HEIGHT * 3), sw = WIDTH * SUPER, n = SUPER * SUPER;
  for (let y = 0; y < HEIGHT; y++) for (let x = 0; x < WIDTH; x++) {
    let r = 0, g = 0, b = 0;
    for (let dy = 0; dy < SUPER; dy++) for (let dx = 0; dx < SUPER; dx++) {
      const p = ((y * SUPER + dy) * sw + x * SUPER + dx) * 4;
      b += bgra[p]; g += bgra[p + 1]; r += bgra[p + 2];
    }
    const o = (y * WIDTH + x) * 3;
    out[o] = Math.round(r / n); out[o + 1] = Math.round(g / n); out[o + 2] = Math.round(b / n);
  }
  return out;
}

// ---- one palette for the whole loop ----

// Every colour in every frame is counted, then the colours are cut into COLOURS boxes: each time, the box whose
// colours lie furthest from their mean is cut in two at that mean, along the channel it is widest in.
// A colour's weight is the root of its count, so the background's slow gradient does not take every entry
// from the stars and the gold.
function palette(frames) {
  const counts = new Uint32Array(1 << 24);
  for (const f of frames) for (let p = 0; p < f.length; p += 3) counts[f[p] << 16 | f[p + 1] << 8 | f[p + 2]]++;
  const all = [];
  for (let c = 0; c < counts.length; c++) if (counts[c]) all.push([c >> 16, c >> 8 & 255, c & 255, Math.sqrt(counts[c])]);
  const box = items => {
    let w = 0; const m = [0, 0, 0], v = [0, 0, 0];
    for (const it of items) { w += it[3]; for (let k = 0; k < 3; k++) m[k] += it[k] * it[3]; }
    for (let k = 0; k < 3; k++) m[k] /= w;
    for (const it of items) for (let k = 0; k < 3; k++) v[k] += it[3] * (it[k] - m[k]) * (it[k] - m[k]);
    const axis = v[0] >= v[1] && v[0] >= v[2] ? 0 : v[1] >= v[2] ? 1 : 2;
    return { items, mean: m, axis, spread: v[axis] };
  };
  const boxes = [box(all)];
  while (boxes.length < COLOURS) {
    let at = -1;
    for (let i = 0; i < boxes.length; i++) if (boxes[i].spread > 0 && (at < 0 || boxes[i].spread > boxes[at].spread)) at = i;
    if (at < 0) break;   // fewer colours than the palette holds
    const b = boxes[at], lo = [], hi = [];
    for (const it of b.items) (it[b.axis] <= b.mean[b.axis] ? lo : hi).push(it);
    boxes.splice(at, 1, box(lo), box(hi));
  }
  const pal = new Uint8Array(256 * 3);
  boxes.forEach((b, i) => { for (let k = 0; k < 3; k++) pal[i * 3 + k] = Math.round(b.mean[k]); });
  return { pal, used: boxes.length };
}

// each frame as palette indices: the nearest entry to each pixel, worked out once per colour
function indexed(frames, pal, used) {
  const near = new Int16Array(1 << 24).fill(-1);
  return frames.map(f => {
    const out = new Uint8Array(WIDTH * HEIGHT);
    for (let i = 0, p = 0; i < out.length; i++, p += 3) {
      const r = f[p], g = f[p + 1], b = f[p + 2], c = r << 16 | g << 8 | b;
      let n = near[c];
      if (n < 0) {
        let best = Infinity;
        for (let k = 0; k < used; k++) {
          const dr = r - pal[k * 3], dg = g - pal[k * 3 + 1], db = b - pal[k * 3 + 2], d = dr * dr + dg * dg + db * db;
          if (d < best) { best = d; n = k; }
        }
        near[c] = n;
      }
      out[i] = n;
    }
    return out;
  });
}

// ---- GIF89a ----

// LZW as a GIF wants it: codes that grow from 9 bits to 12, packed low bit first, the table cleared when it is full
function lzw(data) {
  const MIN = 8, CLEAR = 1 << MIN, END = CLEAR + 1;
  const out = [];
  let size = MIN + 1, next = END + 1, cur = 0, bits = 0, table = new Map();
  const emit = code => { cur |= code << bits; bits += size; while (bits >= 8) { out.push(cur & 255); cur >>>= 8; bits -= 8; } };
  emit(CLEAR);
  let prefix = data[0];
  for (let i = 1; i < data.length; i++) {
    const k = data[i], key = prefix << 8 | k, code = table.get(key);
    if (code !== undefined) { prefix = code; continue; }
    emit(prefix);
    if (next < 4096) { table.set(key, next++); if (next > (1 << size) && size < 12) size++; }
    else { emit(CLEAR); table = new Map(); next = END + 1; size = MIN + 1; }
    prefix = k;
  }
  emit(prefix); emit(END);
  if (bits > 0) out.push(cur & 255);
  return { min: MIN, bytes: out };
}

// The first frame is whole. Each later one is only the rectangle that changed, and inside it a pixel that did not
// change is the transparent index, so the frame before shows through (disposal 1: leave it in place).
function encode(frames, pal) {
  const parts = [];
  const push = (...bytes) => parts.push(Buffer.from(bytes));
  const u16 = n => [n & 255, n >> 8];
  parts.push(Buffer.from('GIF89a', 'latin1'));
  push(...u16(WIDTH), ...u16(HEIGHT), 0xf7, 0, 0);   // a global table of 256 colours
  parts.push(Buffer.from(pal));
  push(0x21, 0xff, 11); parts.push(Buffer.from('NETSCAPE2.0', 'latin1')); push(3, 1, 0, 0, 0);   // loop for ever
  frames.forEach((f, n) => {
    let x0 = 0, y0 = 0, x1 = WIDTH - 1, y1 = HEIGHT - 1, data = f;
    if (n > 0) {
      const prev = frames[n - 1];
      x0 = WIDTH; y0 = HEIGHT; x1 = -1; y1 = -1;
      for (let y = 0, i = 0; y < HEIGHT; y++) for (let x = 0; x < WIDTH; x++, i++) if (f[i] !== prev[i]) {
        if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
      }
      if (x1 < 0) { x0 = y0 = x1 = y1 = 0; }   // nothing changed: one transparent pixel keeps the time
      const w = x1 - x0 + 1, h = y1 - y0 + 1;
      data = new Uint8Array(w * h);
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
        const i = (y0 + y) * WIDTH + x0 + x;
        data[y * w + x] = f[i] === prev[i] ? TRANSPARENT : f[i];
      }
    }
    push(0x21, 0xf9, 4, n > 0 ? 0x05 : 0x04, ...u16(DELAY_CS), TRANSPARENT, 0);
    push(0x2c, ...u16(x0), ...u16(y0), ...u16(x1 - x0 + 1), ...u16(y1 - y0 + 1), 0);
    const { min, bytes } = lzw(data);
    push(min);
    for (let p = 0; p < bytes.length; p += 255) { const n = Math.min(255, bytes.length - p); push(n); parts.push(Buffer.from(bytes.slice(p, p + n))); }
    push(0);
  });
  push(0x3b);
  return Buffer.concat(parts);
}

// ---- run ----

app.disableHardwareAcceleration();
if (app.dock) app.dock.hide();
app.on('window-all-closed', () => {});   // the window between the two themes closing is not the end
app.whenReady().then(async () => {
  for (const theme of ['dark', 'light']) {
    const frames = await capture(theme);
    const { pal, used } = palette(frames);
    const gif = encode(indexed(frames, pal, used), pal);
    fs.writeFileSync(OUT(theme), gif);
    console.log(path.relative(process.cwd(), OUT(theme)) + ': ' + WIDTH + 'x' + HEIGHT + ', ' + frames.length + ' frames at ' + FPS + ' fps, ' + used + ' colours, ' + (gif.length / 1048576).toFixed(2) + ' MB');
  }
  app.quit();
}).catch(err => { console.error(err); app.exit(1); });
