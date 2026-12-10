// Text pasted into the message box that's too long to sit in it: it goes in as a file instead
// (the crew opens it with read_file), and the box says so with a way to keep it in the message after all.

export const LONG_PASTE = 20_000; // characters

export const isLongPaste = (text: string) => text.length > LONG_PASTE;

const two = (n: number) => String(n).padStart(2, "0");
// pasted-<date>-<time>.txt, by the clock here.
export function pastedFile(text: string, at = new Date()): File {
  const stamp = `${at.getFullYear()}${two(at.getMonth() + 1)}${two(at.getDate())}-${two(at.getHours())}${two(at.getMinutes())}${two(at.getSeconds())}`;
  return new File([text], `pasted-${stamp}.txt`, { type: "text/plain" });
}

// "23k characters", for the note.
export const pasteSize = (text: string) => `${text.length >= 1000 ? `${Math.round(text.length / 1000)}k` : text.length} characters`;
