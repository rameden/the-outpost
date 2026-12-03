// Copying text out of the page. The page is a picture, so nothing in it can be selected and copied
// by hand; this asks the server for the front tab's text instead (POST /api/browser/text): all of
// what's showing ("Copy page text"), or what's selected in the real page ("Copy selection": a drag
// in the picture selects there, as it would in Chrome). From the … menu, ⌘C in the page (Ctrl+C
// elsewhere) for the selection, and ⇧⌘C (Ctrl+Shift+C) anywhere in the panel for the whole page.

import { useState } from "react";
import { BROWSER_TEXT_MAX, type BrowserTab } from "../../../src/shared/browser.ts";
import { pageText } from "../services/browser.service.ts";
import { copyText } from "./copying.ts";

const count = (n: number) => n.toLocaleString("en-US");

type Options = {
  front: BrowserTab | null;
  setProblem: (problem: string) => void;
  fail: (e: unknown) => void;
  say: (said: string) => void; // the panel's short note of what was just done
};

export function useCopyText({ front, setProblem, fail, say }: Options) {
  const [copying, setCopying] = useState(false);
  const copy = async (what: "page" | "selection") => {
    if (!front || copying) return;
    setProblem(""); say(""); setCopying(true);
    try {
      const got = await pageText(front.id, what);
      if (!got.text) { say(what === "page" ? "The page has no text to copy." : "Nothing is selected on the page: drag across some text in it first."); return; }
      await copyText(got.text);
      const of = what === "page" ? "the page's text" : "the selection";
      const frames = got.framesLeftOut ? ` Text inside ${got.framesLeftOut === 1 ? "a frame" : `${got.framesLeftOut} frames`} on the page is left out: select it and copy the selection.` : "";
      say(`${got.cut
        ? `Copied the first ${count(BROWSER_TEXT_MAX)} of ${count(got.length)} characters of ${of}: the rest was cut.`
        : `Copied ${of} (${count(got.length)} ${got.length === 1 ? "character" : "characters"}).`}${frames}`);
    } catch (e) { fail(e); }
    finally { setCopying(false); }
  };
  return { copy, copying };
}

export type CopyText = ReturnType<typeof useCopyText>;
