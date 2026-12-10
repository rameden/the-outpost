// The Activity page: what the camp has been doing and what it costs, as tabs. The Inbox first
// (the one list of everything waiting on you, where the header's count leads), then your open pull
// requests on GitHub, then Usage (the spend
// and the log of every run), Stats, automatic work (what's on; the switches are in Settings →
// Automatic work), and scheduled jobs.

import type { ActivityTab, View } from "../feed/conversation.ts";
import type { FeedStore } from "../feed/store.ts";
import { NO_INBOX, type InboxCount } from "../utils/inbox.ts";
import type { Need } from "../utils/needs.ts";
import { Jobs } from "../panels/Jobs.tsx";
import { PullRequests } from "../panels/PullRequests.tsx";
import { Usage } from "../panels/Usage.tsx";
import { AutomaticSummary } from "../settings/DrivePage.tsx";
import { StatsPage } from "../settings/StatsPage.tsx";
import type { SettingsSection } from "../settings/sections.ts";
import type { CampState } from "../types/camp.ts";
import { outpostName } from "../config/outpost.ts";
import { w } from "../utils/words.ts";
import { Inbox } from "./Inbox.tsx";
import { PageTabs, type PageTab } from "./PageTabs.tsx";

// inbox: how many things are in the Inbox (inbox.ts), the same number the header and the sidebar show.
export const activityTabs = (inbox = 0): PageTab<ActivityTab>[] => [
  { id: "inbox", label: "Inbox", count: inbox, title: "Everything waiting on you, and where you answer it" },
  { id: "pulls", label: "Pull requests", title: "Your open pull requests in the linked repositories, read from GitHub" },
  { id: "usage", label: "Usage", title: `What the ${w("camp")} has spent, and the log of every ${w("expedition")} and job run` },
  { id: "stats", label: "Stats" },
  { id: "unasked", label: "Automatic work", title: `What ${outpostName()} does before you ask` },
  { id: "jobs", label: "Scheduled jobs" },
];

const noNeeds: Need[] = [];
export function ActivityPage({ S, store, tab, setTab, refresh, onOpenSettings, setView, needs = noNeeds, inbox = NO_INBOX, onSeenAll, onStartTicket }: {
  S: CampState; store: FeedStore; tab: ActivityTab; setTab: (t: ActivityTab) => void; refresh: () => void;
  onOpenSettings: (s: SettingsSection) => void; setView: (v: View) => void;
  // What the Inbox lists and counts (App.tsx works both out once, for every place that shows them).
  needs?: Need[]; inbox?: InboxCount; onSeenAll: () => void;
  onStartTicket: (t: { key: string; summary: string }) => void;
}) {
  const tabs = activityTabs(inbox.total);
  return (
    <div className="feed proj-page activity-page">
      <header className="proj-head"><div><h2>Activity</h2><div className="meta">What the {w("camp")} has been doing, what it cost, and what's waiting on you.</div></div></header>
      <PageTabs label="Activity" tabs={tabs} value={tab} onChange={setTab} />
      <div className="page-panel" role="tabpanel" aria-label={tabs.find((t) => t.id === tab)?.label}>
        {tab === "inbox" ? <Inbox S={S} store={store} refresh={refresh} needs={needs} count={inbox} onSeenAll={onSeenAll} setView={setView} onStartTicket={onStartTicket} />
          : tab === "pulls" ? <PullRequests store={store} setView={setView} />
          : tab === "usage" ? <Usage S={S} refresh={refresh} onOpenSettings={() => onOpenSettings("limits")} />
          : tab === "stats" ? <StatsPage S={S} />
          : tab === "unasked" ? <AutomaticSummary S={S} onOpen={() => onOpenSettings("automatic")} />
          : <Jobs S={S} refresh={refresh} onOpenConversation={(id) => setView({ kind: "conversation", id })} />}
      </div>
    </div>
  );
}
