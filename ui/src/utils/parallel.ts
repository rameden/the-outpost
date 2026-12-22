// /parallel @artificer @wizard @scout <brief>: the same brief to several of the crew at once, each
// working alone, then one answer that compares what they found. The message box reads the line
// itself (Composer.tsx), as it does /goal's (goal.ts): the names go to the outpost beside the brief,
// as they were typed, and it's the outpost that knows who they are and says so when it can't use them.

// One name as it's typed: @scout, with a comma after it if they're written as a list.
const NAME = /^@([\w-]+),?$/;

export type Parallel = { names: string[]; brief: string };

// "/parallel @scout @wizard is the importer safe?" → those two, and the brief. null: not a /parallel.
// The names are the run of @words straight after the command. The first word that isn't one starts
// the brief, and an @word after that is part of it (a file, or someone the brief is about). A name
// given twice counts once.
export function parseParallel(text: string): Parallel | null {
  const m = text.trim().match(/^\/parallel(?:\s+([\s\S]*))?$/);
  if (!m) return null;
  let rest = m[1] ?? "";
  const names: string[] = [];
  for (;;) {
    const word = rest.match(/^(\S+)(?:\s+|$)/);
    const name = word?.[1].match(NAME)?.[1];
    if (!word || !name) break;
    if (!names.some((n) => n.toLowerCase() === name.toLowerCase())) names.push(name);
    rest = rest.slice(word[0].length);
  }
  return { names, brief: rest.trim() };
}

// The @word the caret is in is one of /parallel's names: everything typed before it is the command
// and names, so the brief hasn't started. Given the text up to the caret, it answers with the names
// so far (the @ list leaves them out), or null when the caret is anywhere else.
export function namedSoFar(before: string): string[] | null {
  const m = before.match(/^([\s\S]*\s)@[\w-]*$/);
  const typed = m && parseParallel(m[1]);
  return typed && !typed.brief ? typed.names : null;
}
