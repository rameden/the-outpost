// The Browser panel's address bar: what it shows and what you've typed, the suggestions under it
// (suggestions.ts), going to an address, and the star that bookmarks the page you're on.
//
// The address bar shows the front tab's address, until you type in it; what you typed stays until
// it's gone to, you press Escape, or you switch tabs. Clicking in it lists the dev servers this
// outpost has up, the page you were last on in this project and your recent addresses: arrow keys
// and Enter, or a click, go to one.
//
// Bookmarks are the outpost's (kept on the server, so every window has the same ones). Each change
// answers the whole list, shown at once; the stream brings the same to every other window.

import { useEffect, useMemo, useRef, useState, type ChangeEvent, type FocusEvent, type FormEvent, type KeyboardEvent } from "react";
import type { BrowserBookmark, BrowserDevServer, BrowserTab } from "../../../src/shared/browser.ts";
import { addBookmark, devServers, navigate, openTab, removeBookmark } from "../services/browser.service.ts";
import { lastAddress, recentAddresses, rememberAddress, suggestionsFor } from "./suggestions.ts";

const BLANK = /^about:blank$/i;
// What a tab's address bar shows: nothing for a blank tab.
export const shownUrl = (url: string | undefined) => (!url || BLANK.test(url) ? "" : url);
// A tab's name on the strip: its title, else its host, else "New tab".
export function tabLabel(t: Pick<BrowserTab, "title" | "url">): string {
  if (t.title.trim() && !BLANK.test(t.title)) return t.title.trim();
  try { const u = new URL(t.url); if (u.host) return u.host; } catch { /* not an address yet */ }
  return shownUrl(t.url) || "New tab";
}
export const openable = (url: string) => /^https?:\/\//i.test(url);

type Options = {
  front: BrowserTab | null;
  bookmarks: BrowserBookmark[];
  project?: string; // the id of the project you're in, whose last page the address bar suggests
  refresh: () => Promise<unknown>;
  setBookmarks: (bookmarks: BrowserBookmark[]) => void;
  setProblem: (problem: string) => void;
  fail: (e: unknown) => void;
};

export function useAddressBar({ front, bookmarks, project, refresh, setBookmarks, setProblem, fail }: Options) {
  const [draft, setDraft] = useState("");
  const [editing, setEditing] = useState(false);
  const address = useRef<HTMLInputElement>(null);
  // Escape in the page gives the keyboard back to the address bar, without opening its suggestions.
  const quietFocus = useRef(false);
  const toAddress = () => { quietFocus.current = true; address.current?.focus(); quietFocus.current = false; };
  const typedNow = useRef(draft);
  typedNow.current = draft;
  useEffect(() => { if (!editing) setDraft(shownUrl(front?.url)); }, [front?.url, editing]);
  useEffect(() => { setEditing(false); setProblem(""); }, [front?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const go = async (ev?: FormEvent, to?: string) => {
    ev?.preventDefault();
    setListed(false);
    const typed = (to ?? draft).trim();
    if (!typed) return;
    setProblem("");
    try {
      if (front) await navigate(front.id, typed);
      else { await openTab(typed); await refresh(); }
      if (typedNow.current.trim() === typed) setEditing(false); // (unless you've typed something else meanwhile)
    } catch (e) { fail(e); }
  };
  // Your own pages (not a crew member's) are remembered for the suggestions, once they've loaded.
  useEffect(() => {
    if (front && !front.crew && !front.loading) rememberAddress(front.url, project);
  }, [front?.url, front?.loading, front?.crew, project]); // eslint-disable-line react-hooks/exhaustive-deps

  // The suggestions under the address bar: asked for each time it gets focus.
  const [listed, setListed] = useState(false);
  const [servers, setServers] = useState<BrowserDevServer[]>([]);
  const [active, setActive] = useState(-1);
  const stored = useMemo(() => (listed ? { last: lastAddress(project), recent: recentAddresses() } : { recent: [] }), [listed, project]);
  const suggestions = listed ? suggestionsFor({ servers, bookmarks, ...stored, typed: editing ? draft : "" }) : [];
  useEffect(() => { setActive(-1); }, [listed, draft]);
  const asked = useRef(0);
  const focused = () => {
    setListed(true);
    const n = ++asked.current;
    devServers().then((r) => { if (n === asked.current) setServers(r.servers); }).catch(() => { if (n === asked.current) setServers([]); });
  };
  const pick = (url: string) => { setDraft(url); setEditing(true); void go(undefined, url); };

  // The address field's own handlers.
  const change = (e: ChangeEvent<HTMLInputElement>) => { setDraft(e.target.value); setEditing(true); setListed(true); };
  const focus = (e: FocusEvent<HTMLInputElement>) => { e.target.select(); if (!quietFocus.current) focused(); };
  const blur = () => setListed(false);
  const key = (e: KeyboardEvent<HTMLInputElement>) => {
    if ((e.key === "ArrowDown" || e.key === "ArrowUp") && suggestions.length) {
      e.preventDefault();
      const step = e.key === "ArrowDown" ? 1 : -1;
      // (-1 is the address as you typed it: past either end the choice goes back to it.)
      setActive((a) => { const next = a + step; return next >= suggestions.length ? -1 : next < -1 ? suggestions.length - 1 : next; });
    } else if (e.key === "Enter" && active >= 0 && suggestions[active]) {
      e.preventDefault();
      pick(suggestions[active].url);
    } else if (e.key === "Escape" && (listed || editing)) {
      e.preventDefault();
      if (suggestions.length && listed) setListed(false);
      else { setEditing(false); setProblem(""); }
    }
  };

  // Bookmarks.
  const marked = front ? bookmarks.find((b) => b.url === front.url) : undefined;
  const markable = !!front && openable(front.url);
  const changeMarks = async (change: Promise<{ bookmarks: BrowserBookmark[] }>) => {
    setProblem("");
    try { setBookmarks((await change).bookmarks); } catch (e) { fail(e); }
  };
  const star = () => {
    if (!front) return;
    void changeMarks(marked ? removeBookmark(marked.id) : addBookmark(front.url, tabLabel(front)));
  };
  const openMark = async (url: string, newTab: boolean) => {
    setProblem("");
    try {
      if (front && !newTab) await navigate(front.id, url);
      else { await openTab(url); await refresh(); }
    } catch (e) { fail(e); }
  };

  return {
    address, draft, setEditing, toAddress, go,
    suggestions, active, setActive, pick, change, focus, blur, key,
    marked, markable, star, changeMarks, openMark,
  };
}

export type AddressBar = ReturnType<typeof useAddressBar>;
