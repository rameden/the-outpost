// Getting things out of the browser: onto the clipboard (as the rest of the page copies, with
// navigator.clipboard), or into a file the page downloads.

// What's said when the clipboard says no: a page that isn't in front, a browser that asks first and
// was told no, or an address that isn't https or this machine's (where there's no clipboard at all).
export const CLIPBOARD_REFUSED = "The clipboard was refused, so nothing was copied. Bring this window to the front and try again, or allow this page to use the clipboard.";

export async function copyText(text: string): Promise<void> {
  try { await navigator.clipboard.writeText(text); }
  catch { throw new Error(CLIPBOARD_REFUSED); }
}

// A file the page hands to the browser to save, named `name`: its text, or what's in it already (a picture).
export function saveFile(name: string, what: string | Blob, type: string) {
  const url = URL.createObjectURL(new Blob([what], { type }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

// How a shortcut is written here: ⌘ and ⇧ on a Mac, Ctrl and Shift elsewhere.
export const keysFor = (mac: boolean, key: string, shift = false) => (mac ? `${shift ? "⇧" : ""}⌘${key}` : `Ctrl+${shift ? "Shift+" : ""}${key}`);
