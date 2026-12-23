// /parallel @artificer @wizard @scout <brief>, or /parallel <a brief that names them>: the same brief to several of the crew at once, each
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

// A seat named in the middle of a sentence: the same @word, with whatever punctuation ends it
// ("…and @wizard:gpt-6.2-sol." or "(@scout)"). A file (@README.md, @src/importer.ts) or anything
// else that's more than a name (@wizard's) isn't one.
const NAMED = /(?:^|[\s(])@([\w-]+)(?::(\S*[^\s.,;:!?)]))?[.,;:!?)]*(?=\s|$)/g;

// The run of seats the text opens with, and what's left after it.
function opening(text: string): { seats: Seat[]; rest: string } {
  let rest = text;
  const seats: Seat[] = [];
  for (;;) {
    const word = rest.match(/^(\S+)(?:\s+|$)/);
    const typed = word?.[1].match(SEAT);
    if (!word || !typed) break;
    add(seats, typed[1], typed[2]);
    rest = rest.slice(word[0].length);
  }
  return { seats, rest: rest.trim() };
}
function add(seats: Seat[], name: string, model?: string) {
  const seat: Seat = model ? { name, model } : { name };
  if (!seats.some((s) => same(s, seat))) seats.push(seat);
}

// "/parallel @scout @wizard:gpt-6.2-sol is the importer safe?" → those two seats, and the brief.
// null: not a /parallel. Names first: the seats are the run of @words straight after the command.
// The first word that isn't one starts the brief, and an @word after that is part of it (a file, or
// someone the brief is about). Or names in the sentence ("/parallel can we send @scout and @wizard to
// review this?"): with no @word straight after the command, every name in the text is a seat, and
// the brief is the whole of it as typed, names and all, since it doesn't read without them. A seat
// given twice counts once; the same name on another model is a seat of its own.
export function parseParallel(text: string): Parallel | null {
  const m = text.trim().match(/^\/parallel(?:\s+([\s\S]*))?$/);
  if (!m) return null;
  const said = (m[1] ?? "").trim();
  const first = opening(said);
  if (first.seats.length) return { seats: first.seats, brief: first.rest };
  const seats: Seat[] = [];
  for (const named of said.matchAll(NAMED)) add(seats, named[1], named[2]);
  return { seats, brief: said };
}

// Where the caret is among /parallel's seats, given the text up to it: in a seat's name ("name": the
// @ list offers the crew), after a seat's colon ("model", with what's typed of it so far: the list
// offers models), or null, anywhere else: once names came first and the brief after them has started,
// an @word is part of the brief. With no names first, one anywhere in the sentence is a seat.
export function seatAt(before: string): { part: "name" } | { part: "model"; typed: string } | null {
  const m = before.match(/^([\s\S]*\s)@(?:[\w-]*|[\w-]+:(\S*))$/);
  const sofar = m && m[1].match(/^\s*\/parallel\s+([\s\S]*)$/);
  const first = sofar && opening(sofar[1]);
  if (!m || !first || (first.seats.length && first.rest)) return null;
  return m[2] === undefined ? { part: "name" } : { part: "model", typed: m[2] };
}
