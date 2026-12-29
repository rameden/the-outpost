// Slack as the outpost answers the page (src/routes/slackmcp.routes.ts), for the picker's and the
// message box's tests: rows as slackmcp.service.ts makes them from Slack's answers, with its markup
// untouched. Every name, id and word is made up, as in the server's own fixtures.
import type { SlackChannel, SlackHit, SlackMessage } from "../types/camp.ts";

export const CHANNELS: SlackChannel[] = [
  { id: "C01HARB0UR", name: "harbour", kind: "public", archived: false, topic: "Tide tables and ferry times." },
  { id: "C02LAMPR00M", name: "lamp-room", kind: "private", archived: false, purpose: "Keepers only." },
];
export const HARBOUR = { id: "C01HARB0UR", name: "harbour" };
export const ADA = { id: "U01ADAF1NCH", name: "Ada Finch" }, MILO = { id: "U02M1L0TRNT", name: "Milo Trent" }, INES = { id: "U03INESVALE", name: "Ines Vale" };

// A channel's latest, newest first: a message with a thread under it, and one with none.
export const MESSAGES: SlackMessage[] = [
  { ts: "1773504415.791319", user: ADA, text: "Do we still print the tide tables for the ferry office? Asking before I order paper.", replies: 4 },
  { ts: "1773326713.283929", user: MILO, text: "The <#C02LAMPR00M|lamp-room> rota is up: <https://quay.example/rota?week=11&amp;view=all|this week's rota> &amp; next week's too. <!here>" },
];
// The thread: the message it hangs from, then its newest replies, oldest first.
export const THREAD: SlackMessage[] = [
  MESSAGES[0],
  { ts: "1773509116.845699", user: MILO, text: "The office stopped asking for them last spring.\n<@U03INESVALE> do you know if the skippers still want a copy?" },
  { ts: "1773509646.833009", user: INES, text: "They do not, but it has come up a few times" },
];
export const OLDER_REPLY: SlackMessage = { ts: "1773505000.000100", user: INES, text: "Let me ask the office." };
export const HITS: SlackHit[] = [
  { ts: "1773509646.833009", user: INES, text: "They do not, but it has come up a few times", channel: HARBOUR, permalink: "https://quay.slack.com/archives/C01HARB0UR/p1773509646833009?thread_ts=1773504415.791319&cid=C01HARB0UR", threadTs: "1773504415.791319" },
  { ts: "1761666077.685399", user: MILO, text: "Paper for the tide tables is in the lamp room.", channel: HARBOUR, permalink: "https://quay.slack.com/archives/C01HARB0UR/p1761666077685399" },
];
export const RAW = "Channel: #harbour (C01HARB0UR)\n\nMessages are laid out some new way now.\nAda Finch said: hello";
export const PERMALINK = "https://quay.slack.com/archives/C01HARB0UR/p1773504415791319";
export const REPLY_LINK = "https://quay.slack.com/archives/C01HARB0UR/p1773509646833009?thread_ts=1773504415.791319&cid=C01HARB0UR";
