// Every page and every conversation has its own address, so it can be bookmarked, linked and
// reloaded, and Back and Forward step through where you've been:
//
//   /home  /all  /new  /p/<project>/new  /c/<conversation>  /p/<project>  /projects  /tickets  /slack  /rate
//   /activity[/inbox|usage|stats|automatic|jobs]  /memory[/map|/wiki|/member/<id>][?page=<wiki page>]
//   /settings/<section>  (Settings over whatever page is under it)
//   /browser  (the browser alone, in a window of its own: browser/BrowserWindow.tsx)
//
// The bare "/" is what it always was: the page you had open last (kept in this browser). An
// address holds nothing secret, only which page; anyone it's sent to still has to be signed in to
// this outpost to see it. The sign-in code rides in the hash (#k=…), which api.service.ts takes off.
//
// The camp server serves the page for these same first parts (APP_PATHS in src/services/outposts/ui-files.service.ts).

import { ACTIVITY_TABS, type ActivityTab, type View } from "../feed/conversation.ts";
import { isSettingsSection, type SettingsSection } from "../settings/sections.ts";

// Where an address goes: a page, Settings over the page under it, or both. Or the browser alone,
// which isn't a page of the outpost's: it's what a window of its own shows (main.tsx).
export type Address = { view?: View; settings?: SettingsSection; browser?: true };

// Activity's tabs as they read in an address ("unasked" is Automatic work).
const ACTIVITY_SLUG: Record<ActivityTab, string> = { inbox: "inbox", pulls: "pull-requests", usage: "usage", stats: "stats", unasked: "automatic", jobs: "jobs" };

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
    case "tickets": case "slack": return `/${view.kind}`;
    case "rate": return "/rate";
    case "activity": return view.tab ? `/activity/${ACTIVITY_SLUG[view.tab]}` : "/activity";
    case "memory": {
      const at = view.tab === "map" ? "/memory/map" : view.tab === "wiki" ? "/memory/wiki" : view.tab === "member" && view.member ? `/memory/member/${part(view.member)}` : "/memory";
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
    case "tickets": case "slack": return { view: { kind: first } };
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
      const tab = second === "map" ? "map" as const : second === "wiki" ? "wiki" as const : member ? "member" as const : undefined;
      return { view: { kind: "memory", ...(tab ? { tab } : {}), ...(member ? { member } : {}), ...(page ? { page } : {}) } };
    }
    case "browser": return second ? null : { browser: true };
    case "settings": return { settings: isSettingsSection(second ?? null) ? second as SettingsSection : "general" };
  }
  return null;
}
