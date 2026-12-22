// The address bar kept on the page that is showing (the addresses themselves: utils/address.ts).

import { useEffect, useRef, useState } from "react";
import { storeSet } from "../services/api.service.ts";
import type { View } from "../feed/conversation.ts";
import type { SettingsSection } from "../settings/sections.ts";
import { leave } from "../stores/unsaved.store.ts";
import { addressOf, placeAt, type Address } from "../utils/address.ts";

// The conversation an address names, if it names one.
const conversationAt = (p: Address | null) => (p?.view?.kind === "conversation" ? p.view.id : null);

// Keeps the address bar on the page that's showing: a new page is a new entry in the tab's
// history (moving between Settings' sections replaces it instead), and Back or Forward goes to
// the page that entry names, through go: once you've said what becomes of a file with changes
// unsaved, if there is one, and if you'd rather stay the address goes back to where you are. The first address is fixed up in place, so the bare "/"
// becomes the page it opened on.
// Gives back the conversation the address itself last opened (as the page loaded, or by Back or
// Forward), so the page can tell one that isn't there from one that has only just been started.
export function useAddress(view: View, settings: SettingsSection | null, go: (p: Address) => void): string | null {
  const [opened, setOpened] = useState(() => conversationAt(placeAt(location.pathname, location.search)));
  const first = useRef(true);
  const want = addressOf(view, settings);
  const [stayed, setStayed] = useState(0);
  const showing = useRef("");
  showing.current = addressOf(view, null);
  useEffect(() => {
    const here = location.pathname + location.search;
    storeSet("camp-view", JSON.stringify(view)); // so the bare "/" opens here next time
    if (want !== here) {
      const replace = first.current || (here.startsWith("/settings/") && want.startsWith("/settings/"));
      if (replace) history.replaceState(null, "", want);
      else history.pushState(null, "", want);
    }
    first.current = false;
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the address is what matters, not the object
  }, [want, stayed]);
  useEffect(() => {
    const back = () => {
      const p = placeAt(location.pathname, location.search);
      if (!p) return;
      const move = () => { setOpened(conversationAt(p)); go(p); };
      // Settings opens over the page, so going there takes nothing off it.
      if (!p.view || addressOf(p.view, null) === showing.current) move();
      else leave(move, { stay: () => setStayed((n) => n + 1) });
    };
    addEventListener("popstate", back);
    return () => removeEventListener("popstate", back);
  }, [go]);
  return opened;
}
