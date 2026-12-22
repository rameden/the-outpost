// A stream read a line at a time, where a line ends at "\n" (or "\r\n") and nowhere else. Node's
// readline also ends one at U+2028, U+2029 and a lone "\r"; JSON may carry the first two as they
// are, so a message holding one came apart into halves that are neither of them JSON.
import { StringDecoder } from "node:string_decoder";

// Hands each line of `input` to `onLine`, without its ending. A character split between two chunks
// is put back together, and a last line with no newline after it is handed over at the end.
// `end` is for output whose pieces end in something else ("\0", for file names).
export function readLines(input: NodeJS.ReadableStream, onLine: (line: string) => void, end = "\n"): void {
  const decoder = new StringDecoder("utf8");
  let held: string[] = []; // the line so far, in pieces: joined once, however long it gets
  const take = (text: string) => {
    let from = 0;
    for (let at; (at = text.indexOf(end, from)) >= 0; from = at + 1) {
      held.push(text.slice(from, at));
      const line = held.join("");
      held = [];
      onLine(end === "\n" && line.endsWith("\r") ? line.slice(0, -1) : line);
    }
    if (from < text.length) held.push(text.slice(from));
  };
  input.on("data", (chunk: Buffer | string) => take(typeof chunk === "string" ? chunk : decoder.write(chunk)));
  input.on("end", () => { take(decoder.end()); if (held.length) take(end); });
}
