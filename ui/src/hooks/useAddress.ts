// Every page and every conversation has its own address, so it can be bookmarked, linked and
// reloaded, and Back and Forward step through where you've been:
//
//   /home  /all  /new  /p/<project>/new  /c/<conversation>  /p/<project>  /projects  /tickets  /rate
//   /activity[/inbox|usage|stats|automatic|jobs]  /memory[/map|/member/<id>][?page=<wiki page>]
//   /settings/<section>  (Settings over whatever page is under it)
//
// The bare "/" is what it always was: the page you had open last (kept in this browser). An
// address holds nothing secret, only which page; anyone it's sent to still has to be signed in to
// this outpost to see it. The sign-in code rides in the hash (#k=…), which api.ts takes off.
//
// The camp server serves the page for these same first parts (APP_PATHS in src/ui-files.ts).

import { useEffect, useRef, useState } from "react";
import { storeSet } from "../services/api.service.ts";
import { ACTIVITY_TABS, type ActivityTab, type View } from "../feed/conversation.ts";
import { isSettingsSection, type SettingsSection } from "../settings/sections.ts";

// Where an address goes: a page, Settings over the page under it, or both.
export type Address = { view?: View; settings?: SettingsSection };

// Activity's tabs as they read in an address ("unasked" is Automatic work).
const ACTIVITY_SLUG: Record<ActivityTab, string> = { inbox: "inbox", usage: "usage", stats: "stats", unasked: "automatic", jobs: "jobs" };

const part = (s: string) => encodeURIComponent(s);
const unpart = (s: string | undefined): string | undefined => {
  if (!s) return undefined;
  try { return decodeURIComponent(s) || undefined; } catch { return undefined; }
};

// The address of a page, or of Settings open over it.
export function addressOf(view: View, settings?: SettingsSection | null): string {
  if (settings) return `/settings/${settings}`;
  switch (view.kind) {
    case "home": return "/home";
    case "all": return "/all";
    case "new": return view.project ? `/p/${part(view.project)}/new` : "/new";
    case "conversation": return `/c/${part(view.id)}`;
    case "project": return `/p/${part(view.id)}`;
    case "projects": return "/projects";
    case "tickets": return "/tickets";
    case "rate": return "/rate";
    case "activity": return view.tab ? `/activity/${ACTIVITY_SLUG[view.tab]}` : "/activity";
    case "memory": {
      const at = view.tab === "map" ? "/memory/map" : view.tab === "member" && view.member ? `/memory/member/${part(view.member)}` : "/memory";
      return view.page ? `${at}?page=${part(view.page)}` : at;
    }
  }
}

// Where an address goes; null for the bare "/" (the last page, as kept) and for anything that
// isn't one of the page's addresses.
export function placeAt(pathname: string, search = ""): Address | null {
  const [first, second, third, ...rest] = pathname.split("/").filter(Boolean);
  if (rest.length) return null;
  const id = unpart(second);
  switch (first) {
    case "home": return { view: { kind: "home" } };
    case "all": return { view: { kind: "all" } };
    case "new": return { view: { kind: "new" } };
    case "projects": return { view: { kind: "projects" } };
    case "tickets": return { view: { kind: "tickets" } };
    case "rate": return second ? null : { view: { kind: "rate" } };
    case "c": return id && !third ? { view: { kind: "conversation", id } } : null;
    case "p": return !id ? null : !third ? { view: { kind: "project", id } } : third === "new" ? { view: { kind: "new", project: id } } : null;
    case "activity": {
      const tab = ACTIVITY_TABS.find((t) => ACTIVITY_SLUG[t] === second);
      return { view: { kind: "activity", ...(tab ? { tab } : {}) } };
    }
    case "memory": {
      const page = new URLSearchParams(search).get("page") || undefined;
      const member = second === "member" ? unpart(third) : undefined;
      const tab = second === "map" ? "map" as const : member ? "member" as const : undefined;
      return { view: { kind: "memory", ...(tab ? { tab } : {}), ...(member ? { member } : {}), ...(page ? { page } : {}) } };
    }
    case "settings": return { settings: isSettingsSection(second ?? null) ? second as SettingsSection : "general" };
  }
  return null;
}

// The conversation an address names, if it names one.
const conversationAt = (p: Address | null) => (p?.view?.kind === "conversation" ? p.view.id : null);

// Keeps the address bar on the page that's showing: a new page is a new entry in the tab's
// history (moving between Settings' sections replaces it instead), and Back or Forward goes to
// the page that entry names, through go. The first address is fixed up in place, so the bare "/"
// becomes the page it opened on.
// Gives back the conversation the address itself last opened (as the page loaded, or by Back or
// Forward), so the page can tell one that isn't there from one that has only just been started.
export function useAddress(view: View, settings: SettingsSection | null, go: (p: Address) => void): string | null {
  const [opened, setOpened] = useState(() => conversationAt(placeAt(location.pathname, location.search)));
  const first = useRef(true);
  const want = addressOf(view, settings);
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
  }, [want]);
  useEffect(() => {
    const back = () => {
      const p = placeAt(location.pathname, location.search);
      if (!p) return;
      setOpened(conversationAt(p));
      go(p);
    };
    addEventListener("popstate", back);
    return () => removeEventListener("popstate", back);
  }, [go]);
  return opened;
}
