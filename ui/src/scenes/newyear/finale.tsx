// The fireworks finale: how the party stage comes down so the dwarves can build it again (and what
// goes off at midnight, while it stands). Six dwarves come on from the side facing the window's
// middle (or the other, if the Composer's in the way), and one lights a long fuse that creeps up
// the stage to the big rocket. Everyone runs. It fizzles. They creep back to look, nobody wanting
// to be first, and it goes off after all, and so does everything else that was in the stage: it
// comes down in chunks from the top (doing.build), shells bursting over it and confetti piling where
// it falls (doing.pile). It ends with the dwarves cheering in the wreckage. About fifty seconds,
// run by a clock of half-second beats (layout() says where everyone is on a beat, and events()
// what goes off). Only for looks: it takes no clicks (styles/newyear-stage.css).
import { useEffect, useRef, useState, type CSSProperties } from "react";
import { cx } from "../../utils/format.ts";
import { DWARF, year } from "../../visitors/dwarves.ts";
import { d } from "../../visitors/moves.ts";
import { ROCKET_ART, STAGE_ROWS, TOWER_TOP, alongPath } from "../../utils/newyearstage.ts";
import type { Paint } from "../../visitors/visit.ts";
import { Bubble, Lob, Pixels, Visitor } from "../bits.tsx";
import { useSceneBeat } from "../clock.ts";
import { PX, type Activity, type Doing, type Stage, type ViewProps } from "../scene.ts";

const BEAT_MS = 500;
const ENTER = 8;                      // beats to walk on
const LIGHT = 10;                     // the beat the fuse is lit on, and everyone runs
const RUN = 5;                        // beats to run to safety
const FIZZLE = 20;                    // the spark gives out, just short of the rocket
const CREEP_FROM = 27, CREEP_TO = 40; // they creep back to look
const RELIGHT = 40;                   // the spark takes again
const RUN_AGAIN = 41;                 // and they run, faster
const LAUNCH = 43;                    // the rocket goes
const FIRST = 46, GAP = 3;            // the first chunk comes off, and the beats between
const AFTER = [38, 32, 26, 20, 15, 10, 6, 3, 0]; // rows (of 60) standing after each chunk
const LAST = FIRST + GAP * (AFTER.length - 1); // the beat of the last, which takes the rest
const RETURN = LAST + 2;              // they walk back to the wreckage
const CHEER = LAST + 8;               // and cheer
const END = 100;                      // the beat it's done on
const FUSE_AT = 0.93;                 // how far along the fuse the spark gets before it fizzles
const APART = 28;                     // px between one of them and the next, wherever they stand (a body's 27 wide)
const WHO = ["lit", "boss", "a", "b", "c", "e"] as const;
type Who = (typeof WHO)[number];
type Dir = -1 | 1;

// ---------- Drawings ----------
const TONES = ["#ffd84a", "#ff5fb0", "#45e0e6", "#b78cff", "#6fe27f", "#ff9a4d"];
const TOP = ["......1......", ".1....1....1.", "..1...Y...1..", "...1..Y..1...", "....1.Y.1....", ".....1Y1....."];
// A shell opened out: rays and sparks (1 is the colour it's dyed).
const BURST = [...TOP, "1111YYYYY1111", ...[...TOP].reverse()];
const burstPaint = (tone: number): Paint => ({ 1: TONES[tone % TONES.length], Y: "#fff6b0" });
// A fireball.
const FIREBALL = d("..OOO..", ".OYYYO.", "OYYWYYO", "OYYYYYO", ".OYYYO.", "..OOO..");
const ROCKET_PAINT: Paint = { R: "#d8382e", W: "#f3f5f8", g: "#8fd3ea", d: "#6e4521" };
const FLAME = d(".O.", "OYO", ".O.", ".Y.");
const MEGAPHONE = d("...RR", "KKRRR", "...RR");
const TORCH = d(".O.", "OYO", ".N.", ".N.", ".N.", ".N.");
const BOSS: Paint = { ...DWARF.paint, P: "#f1c84b", C: "#b8901f" };       // a hard hat
const PAINTS: Record<Who, Paint> = {
  lit: { ...DWARF.paint, J: "#d98a1f" }, boss: BOSS, a: { ...DWARF.paint, J: "#2f8f8f" }, b: { ...DWARF.paint, J: "#c9503a" }, c: { ...DWARF.paint, J: "#3b78b8" }, e: DWARF.paint,
};

// ---------- What's said ----------
// By beat, who says what, and for how many beats ({year} is the year being seen in).
export const SAYS: readonly { t: number; who: Who; text: string; len?: number }[] = [
  { t: 1, who: "boss", text: "Right. Fireworks. How hard can it be?" },
  { t: 3, who: "lit", text: "I've got a lighter and a plan." },
  { t: 5, who: "a", text: "Is the plan in writing?" },
  { t: 7, who: "boss", text: "Stand well back. Further. Further." },
  { t: LIGHT - 1, who: "lit", text: "Lighting the fuse. Nobody panic.", len: 2 },
  { t: LIGHT + 1, who: "lit", text: "RUN!" },
  { t: LIGHT + 3, who: "b", text: "I'm running. This is me running." },
  { t: 14, who: "c", text: "Why is the rocket so big?" },
  { t: 16, who: "boss", text: "It's fine. It's a certified rocket." },
  { t: 18, who: "e", text: "Certified by who?" },
  { t: FIZZLE + 1, who: "a", text: "...Did it stop?" },
  { t: 23, who: "boss", text: "It's out. Nobody go and look." },
  { t: 25, who: "b", text: "Not it." },
  { t: 26, who: "c", text: "Not it either." },
  { t: CREEP_FROM + 1, who: "lit", text: "Why is it always me?" },
  { t: 30, who: "boss", text: "Somebody check it. Gently." },
  { t: 33, who: "lit", text: "Hello? Rocket? Are we doing this?" },
  { t: 36, who: "e", text: "Maybe it's shy." },
  { t: 38, who: "boss", text: "Duds are very safe. Everyone knows." },
  { t: RELIGHT, who: "lit", text: "Oh. It's... doing a thing." },
  { t: RUN_AGAIN, who: "lit", text: "It's doing the thing! RUN!", len: 2 },
  { t: RUN_AGAIN + 2, who: "boss", text: "TOLD YOU. CERTIFIED.", len: 2 },
  { t: LAUNCH + 2, who: "c", text: "Wheee... oh no.", len: 2 },
  { t: FIRST + 1, who: "a", text: "That's a lot of rocket." },
  { t: FIRST + 3, who: "e", text: "There were MORE rockets?!" },
  { t: FIRST + 5, who: "boss", text: "Who packed the stage with rockets?" },
  { t: FIRST + 8, who: "lit", text: "Fire safety was a suggestion!" },
  { t: FIRST + 10, who: "a", text: "Not the sign! Not the sign!" },
  { t: FIRST + 13, who: "b", text: "My eyebrows! Oh. Shades held." },
  { t: FIRST + 16, who: "c", text: "Is this in the contract?" },
  { t: FIRST + 19, who: "boss", text: "Nobody mention the insurance." },
  { t: FIRST + 22, who: "e", text: "Mind the confetti!" },
  { t: LAST - 1, who: "lit", text: "Last one. I'm sure. Probably." },
  { t: RETURN + 1, who: "boss", text: "Headcount! One... two... lots." },
  { t: RETURN + 4, who: "a", text: "Happy {year}...?" },
  { t: CHEER, who: "lit", text: "Happy {year}!" },
  { t: CHEER + 2, who: "b", text: "Best fireworks ever." },
  { t: CHEER + 4, who: "c", text: "Best stage ever. Briefly." },
  { t: CHEER + 7, who: "boss", text: "Same time next year?" },
  { t: CHEER + 10, who: "e", text: "We'll rebuild. Tomorrow." },
  { t: CHEER + 13, who: "a", text: "Cheers, boss!" },
];

// ---------- Where everyone is ----------
interface Plan {
  dir: Dir;                         // the way they come from: 1 from the right
  width: number; left: number; right: number; foot: number; face: number; flagX: number; rows: number;
  rocketRows: number;               // the rows standing under the rocket
  rocketY: number;                  // where its cradle is, up from the window's bottom
  rise: number;                     // how high it goes above that
  start: number;                    // where they walk on from, off the window
  fuseX: number;                    // where the fuse is lit
  legs: Record<Who, { at: number; to: number; ahead?: number }[]>; // for each, where it goes and when (a beat to start, an x)
  jit: number[];                    // luck, fixed for the finale
}
interface Guy { id: Who; x: number; y: number; faces: Dir; frame: 0 | 1; hop?: number; cls?: string }

const clamp01 = (n: number) => Math.min(1, Math.max(0, n));
const lerp = (a: number, b: number, q: number) => a + (b - a) * q;
// The last beat at or before t of a round that began at `first` and comes every `gap`, up to `until`.
const lastOf = (t: number, first: number, gap: number, until: number) => { const u = Math.min(t, until); return u < first ? undefined : first + Math.floor((u - first) / gap) * gap; };
// Which chunk comes off on this beat, if one does.
const chunkAt = (t: number) => { const k = (t - FIRST) / GAP; return Number.isInteger(k) && k >= 0 && k < AFTER.length ? k : null; };

function planOf(stage: Stage, rand: () => number): Plan | null {
  const c = stage.build;
  if (!c) return null;
  const colWide = stage.width / Math.max(1, stage.columns);
  const clearAt = (x: number) => x > 0 && x < stage.width && stage.clear[Math.floor(x / colWide)] !== false;
  // How far the ground's clear out from the stage's side `way` (-1 its left), up to 300 px.
  const roomOut = (way: Dir) => { const from = way > 0 ? c.right : c.left; let n = 0; while (n < 300 && clearAt(from + way * (n + 3))) n += 3; return n; };
  // They come from the window's middle, unless the stage is hard up against the Composer there.
  const middle: Dir = c.side > 0 ? -1 : 1;
  const dir: Dir = roomOut(middle) >= 260 || roomOut(middle) >= roomOut(-middle as Dir) ? middle : (-middle as Dir);
  const face = dir > 0 ? c.right : c.left;
  const keep = (x: number) => Math.min(stage.width - 24, Math.max(24, x));
  // Six places in a row, from `out` px out from the stage: each the next spot along with nothing over it
  // (off the Composer), and a body's width from the last, so they never end up in a heap. The ones there's
  // no more window for go back in towards the stage from the first. Nearest the stage first.
  const row = (out: number) => {
    const from = face + dir * out, spots: number[] = [];
    const walk = (way: Dir) => {
      for (let x = from; x >= 24 && x <= stage.width - 24 && spots.length < WHO.length; x += way * 2) {
        if (clearAt(x) && spots.every((s) => Math.abs(s - x) >= APART)) spots.push(x);
      }
    };
    walk(dir);
    walk(-dir as Dir);
    while (spots.length < WHO.length) spots.push(keep(from)); // (nowhere left at all: a window too small for them)
    return spots.sort((a, b) => dir * (a - b));
  };
  const start = dir > 0 ? stage.width + 40 : -40;
  const mid = (c.left + c.right) / 2;
  const near = row(34), safe = row(150), safer = row(215);
  const fuseX = near[0];
  const legs = {} as Plan["legs"];
  WHO.forEach((id, i) => {
    const creep = i === 0 ? near[0] : lerp(safe[i], near[i], 0.65);
    const wreck = keep(mid + (i - 2.5) * APART);
    // Each gets going a little after the last, and the lighter first of all.
    legs[id] = [
      { at: 0.6 * i, to: near[i], ahead: ENTER },
      { at: LIGHT + 0.3 * i, to: safe[i], ahead: RUN },
      { at: CREEP_FROM + 0.4 * i, to: creep, ahead: CREEP_TO - CREEP_FROM },
      { at: RUN_AGAIN + 0.2 * i, to: safer[i], ahead: 4 },
      { at: RETURN + 0.5 * i, to: wreck, ahead: 6 },
    ];
  });
  const rows = c.built, scale = rows / STAGE_ROWS;
  return {
    dir, width: stage.width, left: c.left, right: c.right, foot: c.foot, face, flagX: c.flag?.x ?? mid, rows,
    rocketRows: Math.round(TOWER_TOP * scale), rocketY: c.foot + Math.round(TOWER_TOP * scale) * PX,
    rise: Math.min(260, Math.max(130, (typeof window === "undefined" ? 700 : window.innerHeight) * 0.42)),
    start, fuseX, legs, jit: Array.from({ length: 96 }, () => rand()),
  };
}

// Where the fuse runs: from where it's lit, up the stage's outward end and along its top to the rocket.
function fuseOf(p: Plan, stage: Stage): [number, number][] {
  const ground = stage.surface(p.fuseX);
  return [[p.fuseX, ground + 4], [p.face + p.dir * 3, ground + 4], [p.face + p.dir * 3, p.rocketY + 2], [p.flagX, p.rocketY + 2], [p.flagX, p.rocketY + 9]];
}

// How far along the fuse the spark is, as of beat t (0 to 1), and whether it's lit.
function spark(t: number): { q: number; lit: boolean } {
  if (t < LIGHT) return { q: 0, lit: false };
  if (t < FIZZLE) return { q: FUSE_AT * (t - LIGHT) / (FIZZLE - LIGHT), lit: true };
  if (t < RELIGHT) return { q: FUSE_AT, lit: false };
  if (t < LAUNCH) return { q: lerp(FUSE_AT, 1, (t - RELIGHT) / (LAUNCH - RELIGHT)), lit: true };
  return { q: 1, lit: false };
}

// Where one of them is on beat t: its legs, a walk from wherever it was to wherever it's off to.
function xAt(p: Plan, id: Who, t: number): number {
  let x = p.start;
  for (const leg of p.legs[id]) {
    if (t <= leg.at) break;
    const q = clamp01((t - leg.at) / (leg.ahead ?? 1));
    x = lerp(x, leg.to, q);
    if (q < 1) break;
  }
  return x;
}

function layout(t: number, p: Plan, stage: Stage): Guy[] {
  const toward: Dir = p.dir > 0 ? -1 : 1;
  const cheering = t >= CHEER;
  return WHO.map((id, i) => {
    const x = xAt(p, id, t), before = xAt(p, id, t - 1);
    const moving = Math.abs(x - before) > 0.5;
    const hits = lastOf(t, FIRST, GAP, LAST);
    return {
      id, x, y: stage.surface(x),
      faces: moving ? (x > before ? 1 : -1) : toward,
      frame: moving ? ((t + i) % 2) as 0 | 1 : 0,
      hop: cheering ? t : t >= FIRST && t <= LAST ? hits : t === LAUNCH + 1 ? t : undefined,
      cls: t >= RUN_AGAIN && t < RETURN && !moving ? "ny-flinch" : undefined,
    };
  });
}

// ---------- What goes off ----------
interface Fx { id: string; until: number; kind: "burst" | "boom" | "smoke" | "rocket" | "debris" | "fleck"; x: number; y: number; to?: readonly [number, number]; tone: number; size: number; ms: number }

// What a chunk does: the rows left standing after it, where the fireballs are, and where its pieces come down.
function chunkOf(k: number, p: Plan) {
  const after = Math.round((AFTER[k] * p.rows) / STAGE_ROWS), before = k === 0 ? p.rocketRows : Math.round((AFTER[k - 1] * p.rows) / STAGE_ROWS);
  const y = p.foot + ((after + before) / 2) * PX, w = p.right - p.left;
  const booms = [0, 1, 2].map((j) => p.left + (0.1 + 0.8 * p.jit[(k * 7 + j) % p.jit.length]) * w);
  const lands = booms.map((x, j) => Math.min(p.width - 24, Math.max(24, x + (p.jit[(k * 5 + j + 30) % p.jit.length] - 0.5) * 150)));
  return { after, before, y, booms, lands };
}

function events(t: number, p: Plan, stage: Stage): Fx[] {
  const out: Fx[] = [];
  const add = (kind: Fx["kind"], x: number, y: number, over: Partial<Fx> = {}, life = 3) => out.push({ id: `${kind}${t}-${out.length}`, until: t + life, kind, x, y, tone: 0, size: 1, ms: 700, ...over });
  const sky = (k: number) => {
    // A shell somewhere over the stage (or what's left of it).
    const x = p.left - 40 + (p.right - p.left + 80) * p.jit[(k * 3 + 11) % p.jit.length];
    const y = p.rocketY + 30 + (p.rise - 20) * p.jit[(k * 3 + 12) % p.jit.length];
    add("burst", x, y, { tone: Math.floor(p.jit[(k * 3 + 13) % p.jit.length] * 6), size: 1.5 + p.jit[(k + 40) % p.jit.length], ms: 1400 }, 3);
  };
  if (t === FIZZLE) add("smoke", p.flagX, p.rocketY + 9, {}, 6);
  if (t === LAUNCH) add("rocket", p.flagX, p.rocketY, { ms: 1500, size: p.rise }, 4);
  if (t === LAUNCH + 3) add("burst", p.flagX, p.rocketY + p.rise, { tone: 0, size: 3.2, ms: 1600 }, 4);
  const k = chunkAt(t);
  if (k != null) {
    const c = chunkOf(k, p);
    c.booms.forEach((x, j) => {
      add("boom", x, c.y + (j - 1) * 12, { size: 1.6, ms: 700 });
      add("debris", x, c.y, { to: [c.lands[j], stage.surface(c.lands[j])], ms: 1000 });
      for (let n = 0; n < 3; n++) add("fleck", x, c.y, { to: [c.lands[j] + (n - 1) * 14, stage.surface(c.lands[j])], tone: (j + n + k) % 6, ms: 800 + 200 * n });
    });
    sky(k * 2); sky(k * 2 + 1);
  }
  // The last of it: a salvo over the wreckage.
  if (t >= LAST + 2 && t < CHEER + 6) { sky(t); if (t % 2 === 0) sky(t + 50); }
  return out;
}

// ---------- The View ----------
function Play({ plan, stage, doing }: { plan: Plan; stage: Stage; doing: Doing }) {
  const live = useRef({ stage, doing });
  live.current = { stage, doing };
  const now = useSceneBeat(BEAT_MS), done = useRef(0); // the beat it is, and the last one seen to
  const [{ t, fx }, setSeen] = useState<{ t: number; fx: readonly Fx[] }>({ t: 0, fx: [] });
  useEffect(() => {
    // (Every beat's seen to in turn, one missed while the page was busy too: nothing's left standing.)
    while (done.current < Math.min(now, END)) {
      const t = ++done.current, { stage: s, doing: act } = live.current;
      const made = events(t, plan, s), c = s.build;
      // The rocket goes, and the stage comes down a chunk at a time, the confetti piling where it falls.
      if (t === LAUNCH && c && plan.rocketRows < c.built) act.build(plan.rocketRows);
      const k = chunkAt(t);
      if (k != null && c) {
        const chunk = chunkOf(k, plan);
        if (chunk.after < c.built) act.build(chunk.after);
        chunk.lands.forEach((x) => act.pile(x, 36, 2));
      }
      if (t === LAST + 2) act.pile((plan.left + plan.right) / 2, 60, 3);
      setSeen((was) => ({ t, fx: [...was.fx.filter((f) => f.until > t), ...made] }));
      if (t === END) act.done();
    }
  }, [now, plan]);

  const guys = layout(t, plan, stage);
  const says = SAYS.filter((s) => t >= s.t && t < s.t + (s.len ?? 3)).map((s) => ({ key: `s${s.t}`, who: s.who, text: s.text.replace("{year}", year()) }));
  const fuse = fuseOf(plan, stage), sp = spark(t), at = alongPath(fuse, sp.q);
  const high = plan.rocketY + 40;
  const prefix = (len: number) => {
    const pts: [number, number][] = [fuse[0]];
    let left = len;
    for (let i = 1; i < fuse.length && left > 0; i++) {
      const seg = Math.hypot(fuse[i][0] - fuse[i - 1][0], fuse[i][1] - fuse[i - 1][1]);
      const q = Math.min(1, left / (seg || 1));
      pts.push([lerp(fuse[i - 1][0], fuse[i][0], q), lerp(fuse[i - 1][1], fuse[i][1], q)]);
      left -= seg;
    }
    return pts;
  };
  const line = (pts: readonly (readonly [number, number])[]) => pts.map(([x, y]) => `${x},${high - y}`).join(" ");
  const torch = t >= LIGHT - 2 && t < LIGHT + 2;
  return (
    <>
      {t >= 4 && t < FIRST && (
        <svg className="ny-fuse" width={plan.width} height={high} viewBox={`0 0 ${plan.width} ${high}`} focusable="false">
          <polyline className="ny-fuse-line" points={line(fuse)} />
          {at.burnt > 0 && <polyline className="ny-fuse-burnt" points={line(prefix(at.burnt))} />}
        </svg>
      )}
      {sp.lit && <b className="ny-spark" style={{ left: at.x, bottom: at.y }} />}
      {guys.map((g) => (
        <Visitor key={g.id} look={DWARF} paint={PAINTS[g.id]} x={g.x} y={g.y} faces={g.faces} frame={g.frame} hop={g.hop} className={cx("ny-guy", g.cls)}>
          {g.id === "boss" && <span className="ny-hold"><Pixels rows={MEGAPHONE.rows} paint={MEGAPHONE.paint} /></span>}
          {g.id === "lit" && torch && <span className="ny-hold ny-torch"><Pixels rows={TORCH.rows} paint={TORCH.paint} /></span>}
        </Visitor>
      ))}
      {fx.map((f) => {
        if (f.kind === "burst") return <div key={f.id} className="ny-burst" style={{ left: f.x, bottom: f.y, "--s": f.size, "--ms": `${f.ms}ms` } as CSSProperties}><Pixels rows={BURST} paint={burstPaint(f.tone)} /></div>;
        if (f.kind === "boom") return <div key={f.id} className="ny-boom" style={{ left: f.x, bottom: f.y, "--s": f.size } as CSSProperties}><Pixels rows={FIREBALL.rows} paint={FIREBALL.paint} /></div>;
        if (f.kind === "smoke") return <b key={f.id} className="ny-smoke" style={{ left: f.x, bottom: f.y }} />;
        if (f.kind === "rocket") {
          return (
            <div key={f.id} className="ny-flier" style={{ left: f.x, bottom: f.y, "--rise": `${f.size}px`, "--ms": `${f.ms}ms` } as CSSProperties}>
              <Pixels className="ny-flier-body" rows={ROCKET_ART} paint={ROCKET_PAINT} />
              <Pixels className="ny-flier-flame" rows={FLAME.rows} paint={FLAME.paint} />
            </div>
          );
        }
        const to = f.to ?? [f.x, f.y];
        return (
          <Lob key={f.id} from={[f.x, f.y]} to={to} ms={f.ms} peak={f.kind === "debris" ? 70 : 40}>
            {f.kind === "debris" ? <i className="ny-plank" /> : <i className={`ny-fleck t${f.tone}`} />}
          </Lob>
        );
      })}
      {says.map((s) => {
        const g = guys.find((x) => x.id === s.who);
        return g ? <Bubble key={s.key} x={g.x} y={g.y + 41} text={s.text} /> : null;
      })}
    </>
  );
}

function Finale({ stage, doing, rand }: ViewProps) {
  const [plan] = useState(() => planOf(stage, rand));
  const live = useRef(doing);
  live.current = doing;
  useEffect(() => { if (!plan) live.current.done(); }, [plan]);
  return plan ? <Play plan={plan} stage={stage} doing={doing} /> : null;
}

export const FINALE: Activity = {
  name: "finale",
  ms: 60_000,
  share: 3,
  ending: true,
  can: (stage) => !!stage.build?.done,
  View: Finale,
};
