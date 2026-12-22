// File names as git prints them. Unless it's asked for NUL-ended output (-z), git writes a name that
// isn't plain ASCII, or that holds a quote, a backslash or a control character, in double quotes with
// escapes ("caf\303\251.md"), which is no path on disk. Ask for -z where git has it; this reads the
// names where it doesn't: the headers of a diff.
const ESCAPED: Record<string, number> = { a: 7, b: 8, t: 9, n: 10, v: 11, f: 12, r: 13, '"': 34, "\\": 92 };

/** The name git meant: a quoted one with its escapes undone, any other as it is. */
export function gitName(said: string): string {
  if (said.length < 2 || !said.startsWith('"') || !said.endsWith('"')) return said;
  const bytes = said.slice(1, -1).split(/(\\[0-7]{3}|\\.)/).filter(Boolean).map((part) =>
    part[0] !== "\\" ? Buffer.from(part) : Buffer.from([part.length === 4 ? parseInt(part.slice(1), 8) : ESCAPED[part[1]] ?? part.charCodeAt(1)]));
  return Buffer.concat(bytes).toString("utf8");
}

const QUOTED = String.raw`"(?:[^"\\]|\\.)*"`;
const HEADER = new RegExp(String.raw`^diff --git (${QUOTED}|a\/.+?) (${QUOTED}|b\/.+)$`, "m");

/** The two names in a file's "diff --git a/… b/…" line, without the a/ and b/; null when there's no such line. */
export function diffNames(part: string): [string, string] | null {
  const m = part.match(HEADER);
  return m && [gitName(m[1]).slice(2), gitName(m[2]).slice(2)];
}

/** A diff whose ---, +++ and "Binary files" lines carry the names as they are (git also ends one that has a space in it with a tab). */
export function plainHeaders(diff: string): string {
  let header = false; // only there: a removed line of text may start with "-- " too
  return diff.split("\n").map((line) => {
    if (line.startsWith("diff --git ")) header = true;
    else if (line.startsWith("@@")) header = false;
    if (header && line.startsWith("Binary files ")) return line.replace(new RegExp(QUOTED, "g"), (name) => gitName(name));
    return header && /^(---|\+\+\+) /.test(line) ? line.slice(0, 4) + gitName(line.slice(4).replace(/\t$/, "")) : line;
  }).join("\n");
}
