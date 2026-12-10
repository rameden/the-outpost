// The Activity page's tabs, apart from the page: the command palette lists them on every page
// (usePaletteItems.ts), and the page itself is fetched only when it's first opened (App.tsx).

import type { ActivityTab } from "../feed/conversation.ts";
import { outpostName } from "../config/outpost.ts";
import { w } from "../utils/words.ts";
import type { PageTab } from "./PageTabs.tsx";

// inbox: how many things are in the Inbox (inbox.ts), the same number the header and the sidebar show.
export const activityTabs = (inbox = 0): PageTab<ActivityTab>[] => [
  { id: "inbox", label: "Inbox", count: inbox, title: "Everything waiting on you, and where you answer it" },
  { id: "pulls", label: "Pull requests", title: "Your open pull requests in the linked repositories, read from GitHub" },
  { id: "usage", label: "Usage", title: `What the ${w("camp")} has spent, and the log of every ${w("expedition")} and job run` },
  { id: "stats", label: "Stats" },
  { id: "unasked", label: "Automatic work", title: `What ${outpostName()} does before you ask` },
  { id: "jobs", label: "Scheduled jobs" },
];
