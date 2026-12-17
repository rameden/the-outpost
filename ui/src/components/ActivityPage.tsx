// The Activity page: what the camp has been doing and what it costs, as tabs. The Inbox first
// (the one list of everything waiting on you, where the header's count leads), then your open pull
// requests on GitHub, then Usage (the spend
// and the log of every run), Stats, automatic work (what's on; the switches are in Settings →
// Automatic work), and scheduled jobs.

import type { ActivityTab, View } from "../feed/conversation.ts";
import type { FeedStore } from "../feed/store.ts";
import { NO_INBOX, type InboxCount } from "../utils/inbox.ts";
import type { Need } from "../utils/needs.ts";
import { Suspense, useEffect } from "react";
import { lazyView } from "../services/build.service.ts";
import type { SettingsSection } from "../settings/sections.ts";
import type { CampState } from "../types/camp.ts";
import { w } from "../utils/words.ts";
import { activityTabs } from "./activityTabs.ts";
import { Inbox } from "./Inbox.tsx";
import { PageTabs } from "./PageTabs.tsx";
import { Lines, Skeleton } from "./Skeleton.tsx";

// The Inbox is the tab the page opens on, so it comes with the page; each of the others is fetched
// apart, while the page is open (below), and shows grey lines for the moment it takes if it's picked first.
const PullRequests = lazyView(() => import("../panels/PullRequests.tsx").then((m) => ({ default: m.PullRequests })));
const Usage = lazyView(() => import("../panels/Usage.tsx").then((m) => ({ default: m.Usage })));
const StatsPage = lazyView(() => import("../settings/StatsPage.tsx").then((m) => ({ default: m.StatsPage })));
const AutomaticSummary = lazyView(() => import("../settings/DrivePage.tsx").then((m) => ({ default: m.AutomaticSummary })));
const Jobs = lazyView(() => import("../panels/Jobs.tsx").then((m) => ({ default: m.Jobs })));
const TABS = [PullRequests, Usage, StatsPage, AutomaticSummary, Jobs];

const noNeeds: Need[] = [];
export function ActivityPage({ S, store, tab, setTab, refresh, onOpenSettings, setView, needs = noNeeds, inbox = NO_INBOX, onSeenAll, onStartTicket }: {
  S: CampState; store: FeedStore; tab: ActivityTab; setTab: (t: ActivityTab) => void; refresh: () => void;
  onOpenSettings: (s: SettingsSection) => void; setView: (v: View) => void;
  // What the Inbox lists and counts (App.tsx works both out once, for every place that shows them).
  needs?: Need[]; inbox?: InboxCount; onSeenAll: () => void;
  onStartTicket: (t: { key: string; summary: string }) => void;
}) {
  const tabs = activityTabs(inbox.total);
  useEffect(() => { for (const t of TABS) t.preload(); }, []);
  return (
    <div className="feed pc-dock-feed proj-page activity-page">
      <header className="proj-head"><div><h2>Activity</h2><div className="meta">What the {w("camp")} has been doing, what it cost, and what's waiting on you.</div></div></header>
      <PageTabs label="Activity" tabs={tabs} value={tab} onChange={setTab} />
      <div className="page-panel" role="tabpanel" aria-label={tabs.find((t) => t.id === tab)?.label}>
        <Suspense fallback={<Skeleton label="Loading…"><Lines n={4} /></Skeleton>}>
        {tab === "inbox" ? <Inbox S={S} store={store} refresh={refresh} needs={needs} count={inbox} onSeenAll={onSeenAll} setView={setView} onStartTicket={onStartTicket} />
          : tab === "pulls" ? <PullRequests store={store} setView={setView} />
          : tab === "usage" ? <Usage S={S} refresh={refresh} onOpenSettings={() => onOpenSettings("limits")} />
          : tab === "stats" ? <StatsPage S={S} />
          : tab === "unasked" ? <AutomaticSummary S={S} onOpen={() => onOpenSettings("automatic")} />
          : <Jobs S={S} refresh={refresh} onOpenConversation={(id) => setView({ kind: "conversation", id })} />}
        </Suspense>
      </div>
    </div>
  );
}
