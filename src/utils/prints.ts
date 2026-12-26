// What a process that stays up prints, once nobody is reading it.
//
// A server another program started prints into pipes that program holds. If that program is
// killed outright, each line printed from then on fails, and says so as an "error" on the stream.
// With nobody listening, that error is an uncaught one: a process that logs those and carries on
// prints it, which fails the same way, and so on for good, a whole processor's worth.

/** A line that can't be printed is let go, for the life of the process: it carries on, unheard. */
export function letPrintsGo(prints: NodeJS.WritableStream[] = [process.stdout, process.stderr]): void {
  for (const out of prints) out.on("error", () => {});
}
