// A regular expression somebody else wrote (a crew member's grep pattern), tested with a time limit.
// JavaScript's regex can take hours over one short line when a pattern holds a repeat inside a
// repeat, and it runs on the server's one thread: nothing else is answered meanwhile. Only node's
// vm can stop one part-way, so the lines are tested from inside a vm script that's given a timeout.
//
// Starting such a run costs about as much as reading a small file, however little it tests, so
// lines are handed over many at a time, never one by one. The script and its context are made once.

import { Script, createContext, type Context } from "node:vm";

export class TooSlow extends Error {
  constructor() { super("it takes too long to run, so it was stopped. Try a simpler one: the usual cause is a repeat inside a repeat, like (a+)+, or several .* in one pattern."); }
}

// What a pattern is given for the text it goes through, on top of `ms`: a millisecond for every
// 10,000 characters, several times what a heavy but ordinary pattern needs (one with a
// back-reference gets through about 90,000). So a search through a great deal of text isn't called
// slow for its size, and a slow pattern still has only `ms` to spare, however much text there is.
const CHARS_A_MS = 10_000;

// The script only calls back into the loop below: it's stopped just the same, and being ordinary
// code it runs as fast as the same loop would outside.
const script = new Script("test()");
let context: Context | undefined;
let re: RegExp, lines: string[], hit: boolean[], took = 0;
// (It times itself: what starting a run costs isn't the pattern's doing, and over the thousands of
// looks of a long wait it would add up to the whole limit.)
const test = () => {
  const began = performance.now();
  for (let i = 0; i < lines.length; i++) { re.lastIndex = 0; hit[i] = re.test(lines[i]); }
  took = performance.now() - began;
};

// Which of the lines it's asked about match `pattern`, each tested from its start. All that one matcher is asked shares one
// limit (a search's files, a wait's looks): `ms` more than its text allows for, and then it throws
// TooSlow, from then on.
export function matcher(pattern: RegExp, ms = 250): (lines: string[]) => boolean[] {
  let left = ms;
  return (asked) => {
    if (!asked.length) return [];
    let chars = 0;
    for (const l of asked) chars += l.length;
    const allowed = left + chars / CHARS_A_MS;
    if (allowed <= 0) throw new TooSlow();
    const found: boolean[] = new Array(asked.length);
    re = pattern; lines = asked; hit = found;
    try { script.runInContext(context ??= createContext({ test }), { timeout: Math.ceil(allowed) }); }
    catch (e: any) {
      if (e?.code !== "ERR_SCRIPT_EXECUTION_TIMEOUT") throw e;
      left = -Infinity;
      throw new TooSlow();
    } finally { lines = hit = []; }
    // (time it didn't need isn't saved up: what's to spare never grows past `ms`)
    left = Math.min(ms, allowed - took);
    return found;
  };
}
