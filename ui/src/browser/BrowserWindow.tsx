// The browser alone, in a window of its own: what /browser shows (main.tsx). No top bar, no crew, no
// conversation: the same BrowserPanel that stands on the stage, filling the page.
//
// While it's open the outpost's page keeps its stage closed and its Browser button brings this
// window forward; closing it gives the stage back (popout.ts has how the two pages tell each
// other). Its camera has no message box beside it, so a picture goes to the outpost's page, into
// the message box there. Its X closes the window; opened by hand in a tab, which a page may not
// close, it goes to the outpost's page instead.

import { useCallback, useEffect } from "react";
import { outpostName } from "../config/outpost.ts";
import { BrowserPanel } from "./BrowserPanel.tsx";
import { useBrowserWindow } from "./popout.ts";

export function BrowserWindow() {
  const { attach } = useBrowserWindow();
  useEffect(() => { document.title = `Browser · ${outpostName()}`; }, []);
  const close = useCallback(() => {
    window.close();
    setTimeout(() => { if (!window.closed) location.assign("/"); }, 150);
  }, []);
  return <main className="browser-window"><BrowserPanel alone onHide={close} onAttach={attach} /></main>;
}
