// /parallel @artificer @wizard @scout <brief>: the same brief to several of the crew at once, each
// working alone, then one answer that compares what they found. A name can carry a model after a
// colon (@wizard:gpt-6.2-sol), so one member can be asked on several models and those compared.
// The message box reads the line itself (Composer.tsx), as it does /goal's (goal.ts): the seats go
// to the outpost beside the brief, as they were typed, and it's the outpost that knows who and what
// they are and says so when it can't use them.

// A seat: one of the crew, and the model they're to answer on when one is named.
export type Seat = { name: string; model?: string };
export type Parallel = { seats: Seat[]; brief: string };

// One seat as it's typed: @scout or @wizard:gpt-6.2-sol, with a comma after it if they're written
// as a list. The model is everything after the first colon (a provider's has colons of its own:
// @wizard:openai:gpt-6.2-sol); a colon with nothing after it names none.
const SEAT = /^@([\w-]+)(?::(\S*?))?,?$/;
const same = (a: Seat, b: Seat) => a.name.toLowerCase() === b.name.toLowerCase() && (a.model ?? "").toLowerCase() === (b.model ?? "").toLowerCase();

// "/parallel @scout @wizard:gpt-6.2-sol is the importer safe?" → those two seats, and the brief.
// null: not a /parallel. The seats are the run of @words straight after the command. The first word
// that isn't one starts the brief, and an @word after that is part of it (a file, or someone the
// brief is about). A seat given twice counts once; the same name on another model is a seat of its own.
export function parseParallel(text: string): Parallel | null {
  const m = text.trim().match(/^\/parallel(?:\s+([\s\S]*))?$/);
  if (!m) return null;
  let rest = m[1] ?? "";
  const seats: Seat[] = [];
  for (;;) {
    const word = rest.match(/^(\S+)(?:\s+|$)/);
    const typed = word?.[1].match(SEAT);
    if (!word || !typed) break;
    const seat: Seat = typed[2] ? { name: typed[1], model: typed[2] } : { name: typed[1] };
    if (!seats.some((s) => same(s, seat))) seats.push(seat);
    rest = rest.slice(word[0].length);
  }
  return { seats, brief: rest.trim() };
}

// Where the caret is among /parallel's seats, given the text up to it: in a seat's name ("name": the
// @ list offers the crew), after a seat's colon ("model", with what's typed of it so far: the list
// offers models), or null, anywhere else. Everything typed before that @word is the command and
// seats, so the brief hasn't started.
export function seatAt(before: string): { part: "name" } | { part: "model"; typed: string } | null {
  const m = before.match(/^([\s\S]*\s)@(?:[\w-]*|[\w-]+:(\S*))$/);
  const sofar = m && parseParallel(m[1]);
  if (!m || !sofar || sofar.brief) return null;
  return m[2] === undefined ? { part: "name" } : { part: "model", typed: m[2] };
}
