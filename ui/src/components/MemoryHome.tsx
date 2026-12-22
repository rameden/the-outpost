// The Memory page: everything the camp remembers, in one place, in three views. By member is
// where you read, change and forget the lines: what changed on its own at the top, then the places
// down the left (you, each crew member, each project: MemoryRail.tsx) and the one picked on the right.
// Map is the constellation (every line a star), drawn in the page and taken full screen from there.
// Wiki is the wiki's pages; a page being read or written takes the whole page.
// The two switches for how memory is looked after stay in Settings → Memory.

import { Suspense } from "react";
import { lazyView } from "../services/build.service.ts";
import type { MemoryTab } from "../feed/conversation.ts";
import { cx } from "../utils/format.ts";
import { MemoryRail } from "./MemoryRail.tsx";
import type { CampState } from "../types/camp.ts";
import { w } from "../utils/words.ts";
import { Button, SettingsNote } from "../parts/parts.tsx";
import { LazyWait } from "./LazyWait.tsx";
import { ZoneBoundary } from "./ErrorBoundary.tsx";
import { PageTabs, type PageTab } from "./PageTabs.tsx";
import { WikiHome } from "./Wiki.tsx";
// Memory's lines and cards, out of the page's first stylesheet (styles/index.css says why).
import "../styles/memory-view.css";

// The map is its own script (it brings Orbit's sky with it), fetched the first time the Map view is opened.
const Constellation = lazyView(() => import("../constellation/Constellation.tsx").then((m) => ({ default: m.Constellation })));

const TABS: PageTab<MemoryTab>[] = [
  { id: "member", label: "By member", get title() { return `What you, each ${w("crew")} member and each project remember: read, change, forget`; } },
  { id: "map", label: "Map", title: "Every line as a star on a map: the constellation" },
  { id: "wiki", label: "Wiki", get title() { return `What the ${w("camp")} knows between conversations: facts and notes`; } },
];

export function MemoryHome({ S, tab, member, page, setView, refresh, mapFull = false, onMapFull, onOpenConversation, onOpenSettings, onOpenInbox }: {
  S: CampState; tab: MemoryTab; member?: string; page?: string;
  setView: (v: { kind: "memory"; tab?: MemoryTab; member?: string; page?: string }) => void;
  refresh: () => void; onOpenSettings: () => void;
  mapFull?: boolean; onMapFull: (on: boolean) => void; // the map over the whole page (/constellation opens it that way), or in the page
  onOpenConversation: (id: string) => void;            // a conversation a line came from or was used in
  onOpenInbox?: () => void; // where what's waiting for you is answered: Activity → Inbox
}) {
  const open = (path: string | null) => setView(path ? { kind: "memory", tab: "wiki", page: path } : { kind: "memory", tab: "wiki" });
  if (page) return <WikiHome S={S} open={page} onOpen={open} refresh={refresh} />; // a page being read or written takes the whole page
  const lines = (S.memory ?? []).reduce((n, p) => n + p.lines.length, 0);
  return (
    <div className={cx("feed pc-dock-feed proj-page memory-page", tab === "map" && "on-map")}>
      <header className="proj-head">
        <div>
          <h2>Memory</h2>
          <div className="meta">What the {w("crew")} starts each run knowing: {lines} {lines === 1 ? "line" : "lines"} remembered, and the {w("camp")}'s wiki.</div>
        </div>
        <div className="proj-actions"><Button small icon="gear" title="How memory is looked after: tidying and suggestions" onClick={onOpenSettings}>Settings</Button></div>
      </header>
      <PageTabs label="Memory" tabs={TABS} value={tab} onChange={(t) => setView({ kind: "memory", tab: t, ...(t === "member" && member ? { member } : {}) })} />
      <div className="page-panel" role="tabpanel" aria-label={TABS.find((t) => t.id === tab)?.label}>
        {tab === "wiki" ? (
          <WikiHome S={S} open={undefined} onOpen={open} refresh={refresh} embedded />
        ) : tab === "map" ? (
          <div className="memory-map">
            <SettingsNote>Every remembered line is a star, grouped by where it lives: see what's alike and what gets used, and pin, forget or merge from here.</SettingsNote>
            <ZoneBoundary name="The memory map">
              {/* Opened full screen, it covers the page: the wait does too. */}
              <Suspense fallback={mapFull ? <LazyWait onClose={() => onMapFull(false)} /> : <p className="pc-setnote" role="status">Drawing the map…</p>}>
                <Constellation full={mapFull} onFull={onMapFull} onOpenConversation={onOpenConversation} onOpenMemory={() => setView({ kind: "memory", tab: "member" })} />
              </Suspense>
            </ZoneBoundary>
          </div>
        ) : (
          <MemoryRail S={S} member={member} onPick={(id) => setView({ kind: "memory", tab: "member", member: id })} refresh={refresh} onOpenInbox={onOpenInbox} />
        )}
      </div>
    </div>
  );
}
