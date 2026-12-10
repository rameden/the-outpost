// The Browser panel's camera: a picture of the front tab (the visible area, or the whole page from
// its menu or with Shift held), attached to the message box. Nothing is sent: it waits there like
// any file.
//
// It also holds the panel's "said" line, the short note of what was just done ("Attached …",
// "Saved the bug report …"), which goes by itself after a few seconds.

import { useEffect, useState } from "react";
import type { BrowserScreenshot, BrowserTab } from "../../../src/shared/browser.ts";
import { screenshot } from "../services/browser.service.ts";
import { usePopover } from "../hooks/usePopover.ts";

const SAID_MS = 4000; // how long "Attached …" stays

type Options = {
  front: BrowserTab | null;
  onAttach?: (shot: BrowserScreenshot) => void | Promise<void>; // hands a saved picture to the message box (from a window of its own, once the outpost's page has it)
  setProblem: (problem: string) => void;
  fail: (e: unknown) => void;
};

export function useScreenshot({ front, onAttach, setProblem, fail }: Options) {
  const [shooting, setShooting] = useState(false);
  const [said, setSaid] = useState("");
  const shotMenu = usePopover();
  useEffect(() => { if (!said) return; const t = setTimeout(() => setSaid(""), SAID_MS); return () => clearTimeout(t); }, [said]);
  const shoot = async (full: boolean) => {
    shotMenu.setOpen(false);
    if (!front || !onAttach || shooting) return;
    setProblem(""); setSaid(""); setShooting(true);
    try {
      const shot = await screenshot(front.id, full);
      await onAttach(shot);
      setSaid(`Attached ${full ? "the whole page" : "the visible area"} to your message${shot.cut ? " (the page is too long for one picture, so it stops partway)" : ""}.`);
    } catch (e) { fail(e); }
    finally { setShooting(false); }
  };
  return { shooting, said, setSaid, shotMenu, shoot };
}

export type Screenshot = ReturnType<typeof useScreenshot>;
