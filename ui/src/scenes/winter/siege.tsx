// The siege: how the castle comes down so the elves can build it again, once it's stood a while: a
// great snowball fight. A band of attackers marches in from the side facing the window's middle (or
// the other, if the Composer's in the way) with a line of snowball throwers who pelt the walls in
// volleys, a battering ram, a catapult that flings huge snowballs, and a ladder; defenders in the
// windows and on the battlements throw snowballs back as fast as they can, drop snow on the ladder
// and shake their fists. Every hit that lands takes a chunk off the castle
// (doing.build). Near the end the defenders surrender, nobody listens, the last boulder brings
// the castle down, and everyone ends up cheering round one big pile of snowballs. About fifty
// seconds, run by a clock of half-second beats (layout() says where everyone is on a beat, and
// events() what's thrown). Only for looks: it takes no clicks (styles/snow-siege.css).
import { useEffect, useRef, useState, type CSSProperties } from "react";
import { d } from "../../visitors/moves.ts";
import { cx } from "../../utils/format.ts";
import { Bubble, Visitor, Lob, Pixels } from "../bits.tsx";
import type { Activity, Doing, Stage, ViewProps } from "../scene.ts";

const BEAT_MS = 500;
const MARCH = 13;                   // beats to march in
const FIRST = 16, GAP = 3, HITS = 24; // the first hit, the beats between, and how many it takes
const LAST = FIRST + GAP * (HITS - 1); // the beat of the last, which brings the castle down
const END = LAST + 15;              // the beat it's done on, after the cheering
const SURRENDER = 18;               // the hit after which the defenders give up
const SURRENDER_BEAT = FIRST + GAP * (SURRENDER - 1); // the beat of the hit that makes them give up
const DEFENDERS = 5;
const THROWERS = 4;                 // the attackers' line of snowball throwers
const OUT = [80, 115, 155, 195];    // how far out from the wall each of them stands (px)
const LEAN = 11;                    // how far a ladder leans on the wall (degrees)
const RAM_ROOM = 90;                // clear snow the ram's crew need beside the castle's wall (px)
const PULL = [0, 14, 14, 10, 6, 3];  // how far the ram's drawn back, by beats since a strike (px)
const CLIMB = [0, 0, 0.25, 0.5, 0.75, 1, 0, 0]; // how far up the ladder, by beat of its 8-beat round (the 7th is the fall)

type Dir = -1 | 1;

// ---------- Drawings ----------
const span = (total: number, from: number, to: number, ch: string) => ".".repeat(from) + ch.repeat(to - from) + ".".repeat(total - to);
// The ram faces right: a log with iron bands and a head.
const RAM = d("n".repeat(17) + "SSS", "NNNNRNNNNNNRNNNNNsSS", "NNNNRNNNNNNRNNNNNsSS", "k".repeat(17) + "SSS");
const CATAPULT = d(
  ".......nn.......", "......nnnn......", ".....nn..nn.....", "....nn....nn....",
  "..NNNNNNNNNNNN..", ".kkkkkkkkkkkkkk.", "SSSS......SSSS..", "SKKS......SKKS..", "SSSS......SSSS..",
);
const ARM = d("n".repeat(13) + "k", "N".repeat(13) + "k");
const FIST = d("OO", "OO");
const WHITE_A = d("NWWWW.", "NWWWWW", "NWWWW.", ...Array<string>(4).fill("N....."));
const WHITE_B = d("NWWWWW", "NWWWW.", "NWWWWW", ...Array<string>(4).fill("N....."));
const PENNANT = d("NRRRRR", "NRRRR.", "NRR...", ...Array<string>(7).fill("N....."));
const PILE = d(span(24, 9, 15, "W"), span(24, 8, 16, "W"), "...WWWW.WWWWWWWW.WWWW...", span(24, 2, 22, "W"), span(24, 1, 23, "W"), span(24, 0, 24, "W"), span(24, 0, 24, "L"));

// ---------- What's said ----------
// By beat, who (a guy's id) says what, and for how many beats.
const SAYS: readonly { t: number; who: string; text: string; len?: number }[] = [
  { t: 2, who: "d0", text: "Hold the line!" },
  { t: 4, who: "d1", text: "Is that a LADDER?" },
  { t: 6, who: "cap", text: "Charge!", len: 2 },
  { t: 12, who: "t0", text: "Snowballs, ready!" },
  { t: 8, who: "cap", text: "...after lunch." },
  { t: 10, who: "d2", text: "We have cocoa!" },
  { t: 14, who: "ramF", text: "Heave!" },
  { t: 19, who: "d3", text: "That was the east wall!" },
  { t: 17, who: "t2", text: "Fire at will!" },
  { t: 21, who: "sling", text: "Eat snow!" },
  { t: 23, who: "t1", text: "Who's Will?" },
  { t: 25, who: "d4", text: "Is that a BOULDER?!" },
  { t: 29, who: "ramB", text: "My back!" },
  { t: 32, who: "d0", text: "Not the ceiling!" },
  { t: 37, who: "ladder", text: "Going up!" },
  { t: 38, who: "d1", text: "NOT THE FLAG!" },
  { t: 41, who: "ladder", text: "Got the flag!" },
  { t: 44, who: "t3", text: "I'm out of snow!" },
  { t: 47, who: "op", text: "Fire the big one!" },
  { t: 49, who: "t0", text: "You're STANDING in it." },
  { t: 52, who: "d2", text: "Structural damage!" },
  { t: 56, who: "cap", text: "It's wobbling!" },
  { t: 60, who: "d3", text: "Cocoa's going cold..." },
  { t: 64, who: "d4", text: "Mum will be furious." },
  { t: 68, who: "d0", text: "We surrender!" },
  { t: 70, who: "cap", text: "Did they say something?" },
  { t: 72, who: "ramF", text: "Can't hear you!" },
  { t: 74, who: "d1", text: "WE SURRENDER!" },
  { t: 77, who: "ramB", text: "Ram's stuck, sorry." },
  { t: 82, who: "d2", text: "...Oh no." },
  { t: LAST + 2, who: "d0", text: "Best siege ever." },
  { t: LAST + 4, who: "cap", text: "Same time next year?" },
  { t: LAST + 6, who: "op", text: "Cocoa?" },
  { t: LAST + 8, who: "d1", text: "We HAVE cocoa!" },
  { t: LAST + 10, who: "sling", text: "Hooray!" },
];
const FALLS = ["Aaaah!", "Not again!", "Whoa-oa-oa!", "My hat!"];

// ---------- Where everyone is ----------
interface Plan {
  dir: Dir;                         // the way the attackers come from: 1 from the right
  width: number; left: number; right: number; foot: number; face: number; farFace: number;
  rows: number; flagX: number;
  start: number; farStart: number;  // where they march in from, off the window
  stand: { cap: number; op: number; sling: number; cata: number; throwers: number[] };
  ladderX: number; farX: number | null;
  jit: number[];                    // luck, fixed for the siege
  aim: Record<number, { x: number; y: number }>; // where each boulder was thrown
}
interface Guy { id: string; x: number; y: number; faces: Dir; frame: 0 | 1; hop?: number; cls?: string; hold?: "fist" | "flag" }
interface Ladder { x: number; y: number; len: number; lean: number }
interface Layout {
  atts: Guy[]; defs: Guy[]; ram: { x: number; y: number; faces: Dir }; cata: { x: number; y: number; fired: boolean; faces: Dir };
  ladders: Ladder[]; pennant: { x: number; y: number } | null; pile: { x: number; y: number } | null;
  top: Guy | null;                  // the one at the top of the ladder, about to be dropped on
  falls: string[];                  // who's falling, so they shout
}

const clamp01 = (n: number) => Math.min(1, Math.max(0, n));
const lerp = (a: number, b: number, q: number) => a + (b - a) * q;
const hitsBy = (t: number) => t < FIRST ? 0 : Math.min(HITS, Math.floor((t - FIRST) / GAP) + 1);
// Which hit lands on this beat, if one does.
const hitAt = (t: number) => { const k = (t - FIRST) / GAP; return Number.isInteger(k) && k >= 0 && k < HITS ? k : null; };
// The last beat at or before t of a round that began at `first` and comes every `gap`, up to `until`.
const lastOf = (t: number, first: number, gap: number, until: number) => { const u = Math.min(t, until); return u < first ? undefined : first + Math.floor((u - first) / gap) * gap; };

function planOf(stage: Stage, rand: () => number): Plan | null {
  const c = stage.build;
  if (!c) return null;
  const colWide = stage.width / Math.max(1, stage.columns);
  const clearAt = (x: number) => x > 0 && x < stage.width && stage.clear[Math.floor(x / colWide)] !== false;
  // How far the snow's clear out from the castle's side `way` (-1 its left), up to 300 px.
  const roomOut = (way: Dir) => { const from = way > 0 ? c.right : c.left; let n = 0; while (n < 300 && clearAt(from + way * (n + 3))) n += 3; return n; };
  // They come from the window's middle, unless the castle's hard up against the Composer there.
  const middle: Dir = c.side > 0 ? -1 : 1;
  const dir: Dir = roomOut(middle) >= RAM_ROOM || roomOut(middle) >= roomOut(-middle as Dir) ? middle : (-middle as Dir);
  const face = dir > 0 ? c.right : c.left, farFace = dir > 0 ? c.left : c.right;
  const keep = (x: number) => Math.min(stage.width - 24, Math.max(24, x));
  // Out from the castle to the first spot with nothing over it (off the Composer).
  const nudge = (x: number) => { for (let i = 0; i < 40; i++) { const at = x + dir * i * 6; if (clearAt(at)) return keep(at); } return keep(x); };
  const cata = nudge(face + dir * 175);
  const room = roomOut(-dir as Dir);
  return {
    dir, width: stage.width, left: c.left, right: c.right, foot: c.foot, face, farFace, rows: c.built, flagX: c.flag?.x ?? (c.left + c.right) / 2,
    start: dir > 0 ? stage.width + 40 : -40, farStart: dir > 0 ? -40 : stage.width + 40,
    stand: { cap: nudge(face + dir * 135), op: keep(cata + dir * 32), sling: nudge(face + dir * 100), cata, throwers: OUT.map((o) => nudge(face + dir * o)) },
    ladderX: face + dir * 20, farX: room >= 70 ? farFace - dir * 20 : null,
    jit: Array.from({ length: 64 }, () => rand()), aim: {},
  };
}

// The castle as it is now, or what's left of its place once it's gone.
function geoOf(p: Plan, stage: Stage) {
  const c = stage.build;
  return { top: c?.top ?? stage.surface((p.left + p.right) / 2), windows: c?.windows ?? [], roof: c ? c.roof : stage.surface };
}

// Where a boulder thrown for hit k lands on the castle.
function aimOf(k: number, p: Plan, stage: Stage) {
  const g = geoOf(p, stage), w = p.right - p.left, h = Math.max(30, g.top - p.foot);
  return { x: p.left + (0.15 + 0.7 * p.jit[k % p.jit.length]) * w, y: p.foot + (0.2 + 0.7 * p.jit[(k + 7) % p.jit.length]) * h };
}

function layout(t: number, p: Plan, stage: Stage): Layout {
  const tb = Math.min(t, LAST + 1);              // the battle's beat (the cheering's after it)
  const g = geoOf(p, stage), toward: Dir = p.dir > 0 ? -1 : 1, hits = hitsBy(tb);
  const ground = (x: number) => stage.surface(x);
  const walk = (i: number) => clamp01((tb - i * 0.6) / MARCH);
  const marching = (i: number) => walk(i) < 1;
  const cheer = t >= LAST + 5 ? t : undefined;
  const falls: string[] = [];
  let top: Guy | null = null;

  const put = (id: string, to: number, i: number, over: Partial<Guy> = {}): Guy => {
    const x = lerp(p.start, to, walk(i));
    return { id, x, y: ground(x), faces: toward, frame: marching(i) ? ((tb % 2) as 0 | 1) : 0, hop: cheer, ...over };
  };
  // The ram: its head at the castle's wall, drawn back and driven again.
  const strike = lastOf(tb, FIRST, 6, LAST);
  const pull = !marching(3) && tb >= FIRST && tb <= LAST ? PULL[(tb - FIRST) % 6] : 0;
  const head = lerp(p.start, p.face + p.dir * 2, walk(3)) + p.dir * pull;
  const pushing = ((marching(3) || pull > 0) ? tb % 2 : 0) as 0 | 1;
  const ramHop = strike ?? cheer;

  const len = (x: number) => Math.min(150, Math.max(24, g.roof(p.face - p.dir * 3) - ground(x) - 4));
  const ladders: Ladder[] = [];

  // --- ladders and who's on them ---
  const mainBase = p.ladderX, mainLen = len(mainBase);
  let ladderGuy: Guy;
  {
    let prog = 0, tumble = false, onTop = false;
    if (!marching(2) && tb >= MARCH + 2) { const c = (tb - MARCH - 2) % 8; prog = CLIMB[c]; tumble = c === 6; onTop = c === 5; }
    let x = lerp(p.start, mainBase, walk(2)) + toward * 0.2 * mainLen * prog, y = ground(mainBase) + mainLen * 0.97 * prog;
    let hop: number | undefined = cheer;
    if (tb >= 36 && tb <= 38) { prog = (tb - 35) / 3; x = mainBase + toward * 0.2 * mainLen * prog; y = ground(mainBase) + mainLen * 0.97 * prog; tumble = false; onTop = false; }
    if (tb >= 39 && tb <= 44) { x = p.flagX; y = g.roof(p.flagX); tumble = false; onTop = false; hop = tb === 39 ? 39 : undefined; }
    if (tb === 45) { x = mainBase; y = ground(mainBase); hop = 45; tumble = false; }
    ladderGuy = { id: "ladder", x, y, faces: toward, frame: 0, hop: cheer ?? hop, cls: tumble ? "siege-tumble" : undefined };
    if (tumble) falls.push("ladder");
    if (onTop) top = ladderGuy;
  }
  if (hits < HITS) ladders.push({ x: mainBase, y: ground(mainBase), len: mainLen, lean: toward * LEAN });
  const atts: Guy[] = [
    put("cap", p.stand.cap, 0, { x: lerp(p.start, p.stand.cap, walk(0)) + (!marching(0) && tb % 4 < 2 ? p.dir * 8 : 0), hop: cheer ?? lastOf(tb, 6, 8, LAST), cls: "siege-rant" }),
    put("op", p.stand.op, 1, { hop: cheer ?? lastOf(tb, 17, 6, LAST) }),
    ladderGuy,
    put("ramF", head + p.dir * 26, 3, { x: head + p.dir * 26, frame: pushing, hop: ramHop }),
    put("ramB", head + p.dir * 52, 3, { x: head + p.dir * 52, frame: pushing, hop: ramHop }),
    put("sling", p.stand.sling, 5, { hop: cheer ?? lastOf(tb, 17, 3, LAST) }),
    // The throwers: each throws every fourth beat, one after the other, so a snowball's always in the air.
    ...p.stand.throwers.map((x, i) => put(`t${i}`, x, 4 + i * 0.5, { hop: cheer ?? lastOf(tb, 16 + i, THROWERS, LAST) })),
  ];
  for (const a of atts) a.y = a.id === "ladder" ? a.y : ground(a.x);
  if (p.farX != null && hits < HITS) {
    // A second ladder on the far side, leaning the other way.
    const base = p.farX, l = len(base);
    let prog = 0, tumble = false;
    if (!marching(6) && tb >= MARCH + 2) { const c = (tb - MARCH - 2 + 4) % 8; prog = CLIMB[c]; tumble = c === 6; }
    const x = lerp(p.farStart, base, walk(6)) - toward * 0.2 * l * prog;
    atts.push({ id: "far", x, y: ground(base) + l * 0.97 * prog, faces: p.dir, frame: marching(6) ? ((tb % 2) as 0 | 1) : 0, hop: cheer, cls: tumble ? "siege-tumble" : undefined });
    ladders.push({ x: base, y: ground(base), len: l, lean: -toward * LEAN });
    if (tumble) falls.push("far");
  }

  // --- the defenders: two at windows (the highest standing) and three on the battlements ---
  const w = p.right - p.left;
  const wins = [...g.windows].sort((a, b) => b.y - a.y);
  const spot = (i: number) => {
    const win = i < 2 ? wins[i] : undefined;
    if (win) return { x: win.x + win.w / 2, y: win.y };
    const x = p.left + w * ([0.3, 0.7, 0.12, 0.5, 0.88][i]);
    return { x, y: g.roof(x) };
  };
  const surrendered = hits >= SURRENDER && t <= LAST + 1;
  const defs: Guy[] = Array.from({ length: DEFENDERS }, (_, i) => {
    const s = spot(i);
    return {
      id: `d${i}`, x: s.x, y: s.y, faces: p.dir, frame: 0, cls: "siege-rant",
      hop: cheer ?? lastOf(tb, 15 + 2 * i, 2 * DEFENDERS, SURRENDER_BEAT - 1),
      hold: surrendered ? "flag" : "fist",
    };
  });

  // --- after the last hit: everyone to the heap of snowballs where the castle stood ---
  let pile: Layout["pile"] = null;
  if (t > LAST) {
    const cx = (p.left + p.right) / 2, q = clamp01((t - LAST) / 4);
    pile = { x: cx, y: ground(cx) };
    [...atts, ...defs].forEach((a, i) => {
      const to = cx + (i % 2 ? -1 : 1) * (42 + 16 * Math.floor(i / 2));
      a.x = lerp(a.x, to, q); a.y = lerp(a.y, ground(to), q);
      a.faces = to > cx ? -1 : 1; a.hold = "fist"; a.cls = "siege-guy"; a.frame = q < 1 ? ((t % 2) as 0 | 1) : 0;
    });
  }
  const flagTop = tb >= 42 ? { x: p.flagX, y: g.roof(p.flagX) } : null;
  return {
    atts, defs, ram: { x: head, y: ground(head), faces: toward }, cata: { x: p.stand.cata, y: ground(p.stand.cata), faces: toward, fired: tb >= 17 && (tb - 17) % 6 < 2 && tb <= LAST + 1 },
    ladders: hits < HITS ? ladders : [], pennant: flagTop, pile, top, falls,
  };
}

// ---------- What's thrown, and where it lands ----------
interface Fx { id: string; until: number; kind: "ball" | "boulder" | "chunk" | "puff"; from: readonly [number, number]; to: readonly [number, number]; ms: number; peak: number }

function events(t: number, L: Layout, p: Plan, stage: Stage): Fx[] {
  const out: Fx[] = [];
  const find = (list: Guy[], id: string) => list.find((g) => g.id === id);
  const throws = (id: string, kind: Fx["kind"], from: Guy, to: { x: number; y: number }, ms: number, peak: number, up = 20, life = 3) =>
    out.push({ id: `${id}${t}`, until: t + life, kind, from: [from.x + from.faces * 10, from.y + up], to: [to.x, to.y], ms, peak });
  // The defenders, turn about, throw at whoever's below, a snowball a beat, until they surrender.
  if (t >= 15 && t < SURRENDER_BEAT) {
    const j = t - 15, from = L.defs[j % DEFENDERS], at = L.atts[(j * 5) % L.atts.length];
    throws("dball", "ball", from, { x: at.x, y: at.y + 14 }, 900, 30);
  }
  // The throwers' volleys at the walls, one of them each beat.
  if (t >= 16 && t <= LAST) {
    const i = (t - 16) % THROWERS, from = find(L.atts, `t${i}`);
    const w = p.right - p.left, top = Math.max(p.foot + 30, geoOf(p, stage).top);
    if (from) throws("vball", "ball", from, { x: p.left + w * (0.1 + 0.8 * p.jit[(t * 3) % p.jit.length]), y: p.foot + (top - p.foot) * (0.2 + 0.7 * p.jit[(t * 7) % p.jit.length]) }, 850, 34);
  }
  // The slinger throws back at the defenders.
  if (t >= 17 && t <= LAST && (t - 17) % 3 === 0) {
    const j = (t - 17) / 3, from = find(L.atts, "sling")!, at = L.defs[j % DEFENDERS];
    throws("aball", "ball", from, { x: at.x, y: at.y + 14 }, 800, 24);
  }
  // A block of snow dropped on whoever's at the top of the ladder.
  if (L.top && t < SURRENDER_BEAT) {
    const from = L.defs[2 + Math.floor(t / 8) % 3];
    out.push({ id: `chunk${t}`, until: t + 2, kind: "chunk", from: [from.x, from.y + 10], to: [L.top.x, L.top.y + 18], ms: 500, peak: 4 });
  }
  // The catapult flings a boulder, two beats before it lands.
  const k = (t - 14) / GAP;
  if (Number.isInteger(k) && k % 2 === 1 && k < HITS) {
    const at = aimOf(k, p, stage), cata = L.cata;
    p.aim[k] = at;
    out.push({ id: `boulder${k}`, until: t + 4, kind: "boulder", from: [cata.x + cata.faces * 28, cata.y + 36], to: [at.x, at.y], ms: 1000, peak: 50 });
  }
  // A hit: the ram's, or the boulder's, bursts where it lands.
  const hit = hitAt(t);
  if (hit != null) {
    const at = hit % 2 === 0 ? { x: p.face, y: L.ram.y + 14 } : p.aim[hit] ?? aimOf(hit, p, stage);
    out.push({ id: `puff${hit}`, until: t + 2, kind: "puff", from: [at.x, at.y], to: [at.x, at.y], ms: 0, peak: 0 });
  }
  return out;
}

// ---------- The View ----------
function Play({ plan, stage, doing }: { plan: Plan; stage: Stage; doing: Doing }) {
  const live = useRef({ stage, doing });
  live.current = { stage, doing };
  const [now, setNow] = useState<{ t: number; fx: readonly Fx[] }>({ t: 0, fx: [] });
  useEffect(() => {
    let t = 0;
    const id = setInterval(() => {
      t += 1;
      const { stage: s, doing: act } = live.current;
      const made = events(t, layout(t, plan, s), plan, s);
      // Each hit that lands takes a chunk off what stands; the last takes the rest.
      const k = hitAt(t), c = s.build;
      if (k != null && c) {
        const rows = Math.min(c.built, Math.round(plan.rows * (1 - (k + 1) / HITS)));
        if (rows < c.built) act.build(rows);
      }
      setNow((was) => ({ t, fx: [...was.fx.filter((f) => f.until > t), ...made] }));
      if (t >= END) { clearInterval(id); act.done(); }
    }, BEAT_MS);
    return () => clearInterval(id);
  }, [plan]);

  const { t, fx } = now;
  const L = layout(t, plan, stage);
  const guys = [...L.atts, ...L.defs];
  const says = SAYS.filter((s) => t >= s.t && t < s.t + (s.len ?? 3)).map((s) => ({ key: `s${s.t}`, who: s.who, text: s.text }));
  L.falls.forEach((id) => { if (!says.some((s) => s.who === id)) says.push({ key: `f${id}${t}`, who: id, text: FALLS[Math.floor(t / 8) % FALLS.length] }); });
  return (
    <>
      {L.ladders.map((l, i) => <div key={i} className="siege-ladder" style={{ left: l.x, bottom: l.y, height: l.len, "--lean": `${l.lean}deg` } as CSSProperties} />)}
      <div className="siege-ram" style={{ left: L.ram.x, bottom: L.ram.y + 8, transform: `scaleX(${-L.ram.faces})` }}><div className="siege-ram-in"><Pixels {...RAM} /></div></div>
      <div className="siege-cata" style={{ left: L.cata.x, bottom: L.cata.y, transform: `scaleX(${-L.cata.faces})` }}>
        <div className="siege-cata-in"><Pixels {...CATAPULT} /></div>
        <div className={cx("siege-arm", L.cata.fired && "fired")}><Pixels {...ARM} /><i className="siege-boulder" /></div>
      </div>
      {t >= MARCH && L.pile && <div className="siege-pile" style={{ left: L.pile.x, bottom: L.pile.y }}><Pixels {...PILE} /></div>}
      {L.pennant && <div className="siege-pennant" style={{ left: L.pennant.x, bottom: L.pennant.y }}><Pixels {...PENNANT} /></div>}
      {guys.map((g) => (
        <Visitor key={g.id} x={g.x} y={g.y} faces={g.faces} frame={g.frame} hop={g.hop} className={cx("siege-guy", g.cls)}>
          {g.hold === "fist" && <span className="siege-hold siege-fist"><Pixels {...FIST} /></span>}
          {g.hold === "flag" && <span className="siege-hold siege-white"><Pixels className="siege-wave-a" {...WHITE_A} /><Pixels className="siege-wave-b" {...WHITE_B} /></span>}
        </Visitor>
      ))}
      {fx.map((f) => f.kind === "puff"
        ? <b key={f.id} className="siege-puff" style={{ left: f.from[0], bottom: f.from[1] }} />
        : (
          <Lob key={f.id} from={f.from} to={f.to} ms={f.ms} peak={f.peak} splat={f.kind !== "chunk"}>
            {f.kind === "boulder" ? <i className="siege-boulder" /> : f.kind === "chunk" ? <i className="siege-chunk" /> : undefined}
          </Lob>
        ))}
      {says.map((s) => {
        const g = guys.find((x) => x.id === s.who);
        return g ? <Bubble key={s.key} x={g.x} y={g.y + 41} text={s.text} /> : null;
      })}
    </>
  );
}

function Siege({ stage, doing, rand }: ViewProps) {
  const [plan] = useState(() => planOf(stage, rand));
  const live = useRef(doing);
  live.current = doing;
  useEffect(() => { if (!plan) live.current.done(); }, [plan]);
  return plan ? <Play plan={plan} stage={stage} doing={doing} /> : null;
}

export const SIEGE: Activity = {
  name: "siege",
  ms: 60_000,
  share: 3,
  ending: true, // (it comes once the castle's stood a while: scenes/Ground.tsx)
  can: (stage) => !!stage.build?.done,
  View: Siege,
};
