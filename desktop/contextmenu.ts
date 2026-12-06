// The menu a right-click opens on a page: spelling fixes for a misspelled word, then cut, copy and
// paste. Electron opens none of its own, so without this a right-click in a window did nothing.
//
// A template only, so nothing here needs Electron running (the import is of a type) and
// `node --test` can read it (desktop/contextmenu.test.ts). main.ts opens it on every page's
// right-click (its "context-menu" event), and opens nothing when the template is empty.
//
// A page that wants a menu of its own still has it: one that calls preventDefault on its
// contextmenu event (the bookmarks bar, the Browser section's picture) never gets here.

import type { MenuItemConstructorOptions } from "electron";

// The part of Electron's ContextMenuParams this reads.
export type Clicked = {
  isEditable: boolean;
  selectionText: string;
  misspelledWord: string;
  dictionarySuggestions: string[];
  linkURL: string;
  editFlags: { canCut: boolean; canCopy: boolean; canPaste: boolean; canSelectAll: boolean };
};

export type ContextDoes = {
  replace: (word: string) => void; // put a suggestion in place of the misspelled word
  learn: (word: string) => void;   // add the word to the spelling dictionary, so it's no longer marked
  copyLink: (url: string) => void; // put a link's address on the clipboard
};

type Item = MenuItemConstructorOptions;
const line: Item = { type: "separator" };

// Spelling's own few suggestions are enough: the system offers at most a handful.
export const MOST_SUGGESTIONS = 5;

export function contextTemplate(at: Clicked, does: ContextDoes): Item[] {
  const groups: Item[][] = [];

  if (at.isEditable && at.misspelledWord) {
    const fixes = at.dictionarySuggestions.slice(0, MOST_SUGGESTIONS);
    groups.push([
      ...(fixes.length
        ? fixes.map((s): Item => ({ label: s, click: () => does.replace(s) }))
        : [{ label: "No Guesses Found", enabled: false }]),
      line,
      { label: "Add to Dictionary", click: () => does.learn(at.misspelledWord) },
    ]);
  }

  if (at.linkURL && !at.isEditable) groups.push([{ label: "Copy Link", click: () => does.copyLink(at.linkURL) }]);

  if (at.isEditable) {
    groups.push([
      { role: "cut", enabled: at.editFlags.canCut },
      { role: "copy", enabled: at.editFlags.canCopy },
      { role: "paste", enabled: at.editFlags.canPaste },
      { role: "selectAll", enabled: at.editFlags.canSelectAll },
    ]);
  } else if (at.selectionText.trim()) {
    groups.push([{ role: "copy" }]);
  }

  return groups.flatMap((g, i) => (i ? [line, ...g] : g));
}
