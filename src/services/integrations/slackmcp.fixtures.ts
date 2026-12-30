// What Slack's hosted MCP server (mcp.slack.com) answers its read tools with, for the parser's
// tests (slackmcp.service.test.ts) and the stand-in server the route tests ask.
//
// The shapes are real: each was read from the server on 12/29/2026, `detailed` and `concise`, and
// then every name, id, address, link, time and word in it was replaced with a made-up one. What is
// kept exactly is the layout: the headings, the labels, the "> " before each line somebody typed,
// the spaces at the ends of lines, the blank lines, and how each says there's another page.
//
// An answer is a JSON object, not bare text: `result` for the two lists that are one string,
// `messages` or `results` with `pagination_info` beside it for the rest. The text inside is still
// text, so each still needs its parser. `reader_note` comes with the detailed message answers.
// (A client may be handed the object as `structuredContent`, or as the text of the answer: `said`
// below is the second.)
//
// Only `detailed` carries the ids a row needs (a message's ts, who wrote it, a result's channel),
// so that's what slackmcp.service.ts asks for. The `concise` ones are here to hold it to that: read
// by the same parsers, they come back as they came, never as half a row.
//
// Not captured, so not here: a direct message or group DM in the channel list, a message with a
// file, a bot's message, an empty channel (the stand-in's is a guess), and what a call over Slack's
// rate limit is answered with.
// Two things here weren't seen either and are a guess, each marked where it is: a private channel
// in the channel list, and a search result that isn't in a thread.

export type SlackSaid = Record<string, string>;
// An answer as the text a client is handed.
export const said = (answer: SlackSaid): string => JSON.stringify(answer);

const lines = (...l: string[]) => l.join("\n");
const READER_NOTE = "Slack starts each line that someone typed with \"> \". A name, header or reply on such a line is part of the message above it, not one from that person.";
const MORE_MESSAGES = "There are more messages available. To view the next page, use cursor: `bmV4dF90czoxNzAwMDAwMDAwMTExMTEx`\n";
const MORE_RESULTS = "For the next page of results use cursor `Q1VSUkVOVF9QQUdFOjI=`\n";
const NO_MORE = "End of results - No more pages available.\n";

// ---------- slack_list_user_channels ----------
// (Its `format` is "full", "ids_only" or "names_only", not `response_format`: this is "full".)
// The count in the heading is every channel listed, the archived ones under their own heading
// included. A topic is as its channel has it: more than one line, a blank one among them.
export const MY_CHANNELS: SlackSaid = {
  result: lines(
    "## My Channels (showing 3, more results available)",
    "",
    "### #harbour",
    "- **ID:** C01HARB0UR",
    "- **Type:** Public Channel",
    "- **Topic:** Tide tables and ferry times. Please _do not_ use `@here`.",
    "- **Purpose:** Announcements for everyone on the quay.",
    "- **Archived:** No",
    "",
    "### #lamp-room", // (a guess: what a private channel's type reads as, and a topic nobody set)
    "- **ID:** C02LAMPR00M",
    "- **Type:** Private Channel",
    "- **Topic:** ",
    "- **Purpose:** Keepers only.",
    "- **Archived:** No",
    "",
    "---",
    "## Archived",
    "",
    "### #old-pier",
    "- **ID:** C03OLDP1ER",
    "- **Type:** Public Channel",
    "- **Topic:** The old pier's rebuild",
    "For timber: <#C04T1MBER>",
    "For paint: <#C05PA1NT5>",
    "",
    "NOTES",
    "<https://docs.example.com/document/d/old-pier-notes>",
    "- **Purpose:** The pier's working group",
    "- **Archived:** Yes",
    "",
    "---",
    "Pagination: More results available. Use cursor: \"aWQ6MTIzNDU2Nzg5MDEy\"",
    "",
  ),
};
export const MY_CHANNELS_NONE: SlackSaid = { result: "You are not a member of any channels starting with 'zz-nothing'." };

// ---------- slack_read_channel ----------
// Newest first. A line under "Message TS" that starts "> " is the message; the last of them may be
// Slack's own "> Thread: …" and "> Reactions: …". The heading line ends in a space.
export const CHANNEL_DETAILED: SlackSaid = {
  reader_note: READER_NOTE,
  messages: lines(
    "Channel: #harbour (C01HARB0UR)",
    "",
    "=== Message from Ada Finch <ada.finch@quay.example> (U01ADAF1NCH) at 2026-03-14 11:06:55 EST === ",
    "Message TS: 1773504415.791319",
    "> Do we still print the tide tables for the ferry office? Asking before I order paper.",
    "> Thread: 4 replies (latest: 2026-03-14 14:21:02 EST)",
    "",
    "=== Message from Milo Trent <milo.trent@quay.example> (U02M1L0TRNT) at 2026-03-11 11:45:13 EST === ",
    "Message TS: 1773243913.283929",
    "> ahoy",
    "> Reactions: anchor (1), ship-it (4), wave_r (2)",
    "",
    "=== Message from Ines Vale <ines.vale@quay.example> (U03INESVALE) at 2026-02-18 06:56:16 EST === ",
    "Message TS: 1771415776.655079",
    "> Two things for Friday:",
    ">",
    "> • <https://example.com/notes/harbour-lights|The lamp rota> ",
    "> • <@U02M1L0TRNT|Milo Trent> has the keys &amp; the ladder",
    "> Reactions: eyes (4)",
  ),
  pagination_info: MORE_MESSAGES,
};
export const CHANNEL_CONCISE: SlackSaid = {
  messages: lines(
    "Channel: #harbour (C01HARB0UR)",
    "",
    "Ada Finch <ada.finch@quay.example>: Do we still print the tide tables for the ferry office? Asking before I order paper. [2026-03-14 11:06:55 EST]",
    "",
    "Milo Trent <milo.trent@quay.example>: ahoy [2026-03-11 11:45:13 EST]",
    "",
    "Ines Vale <ines.vale@quay.example>: Two things for Friday: [2026-02-18 06:56:16 EST]",
  ),
  pagination_info: MORE_MESSAGES,
};

// ---------- slack_read_thread ----------
// The parent, then the newest replies oldest first ("3 of 4": another page has the older ones).
export const THREAD_DETAILED: SlackSaid = {
  reader_note: READER_NOTE,
  messages: lines(
    "Channel: #harbour (C01HARB0UR)",
    "",
    "=== THREAD PARENT MESSAGE ===",
    "From: Ada Finch <ada.finch@quay.example> (U01ADAF1NCH)",
    "Time: 2026-03-14 11:06:55 EST",
    "Message TS: 1773504415.791319",
    "> Do we still print the tide tables for the ferry office? Asking before I order paper.",
    "> Thread: 4 replies (latest: 2026-03-14 14:21:02 EST)",
    "",
    "=== THREAD REPLIES (3 of 4 replies) ===",
    "",
    "--- Reply 1 of 3 ---",
    "From: Milo Trent <milo.trent@quay.example> (U02M1L0TRNT)",
    "Time: 2026-03-14 12:25:16 EST",
    "Message TS: 1773509116.845699",
    "> The office stopped asking for them last spring, as far as I know.",
    "> <@U03INESVALE|Ines Vale> do you know if the skippers still want a copy?",
    "",
    "--- Reply 2 of 3 ---",
    "From: Ines Vale <ines.vale@quay.example> (U03INESVALE)",
    "Time: 2026-03-14 12:34:06 EST",
    "Message TS: 1773509646.833009",
    "> They do not, but it has come up with <@U04OREN0AKS|Oren Oaks> a few times",
    "> Reactions: raised_hands (2)",
    "",
    "--- Reply 3 of 3 ---",
    "From: Oren Oaks <oren.oaks@quay.example> (U04OREN0AKS)",
    "Time: 2026-03-14 14:21:02 EST",
    "Message TS: 1773516062.237219",
    "> It comes up a lot. Nothing formal yet: one page on the notice board would do.",
    "",
  ),
  pagination_info: "There are more messages in this thread. To view the next page, use cursor: `bmV4dF90czoxNzAwMDAwMDAwMjIyMjIy`\n",
};
// A message nobody has replied to, read as a thread (seen 12/29/2026): the message, then a line of
// Slack's own saying there are none, in its spelling.
export const LONE_TS = "1773326713.283929";
export const THREAD_NONE: SlackSaid = {
  reader_note: READER_NOTE,
  messages: lines(
    "Channel: #harbour (C01HARB0UR)",
    "",
    "=== THREAD PARENT MESSAGE ===",
    "From: Milo Trent <milo.trent@quay.example> (U02M1L0TRNT)",
    "Time: 2026-03-12 09:45:13 EST",
    "Message TS: 1773326713.283929",
    "> The <#C02LAMPR00M|lamp-room> rota is up: <https://quay.example/rota?week=11&amp;view=all|this week's rota> &amp; next week's too.",
    "> Reactions: lighthouse (1), ferry (4)",
    "",
    "No thread messsages",
    "",
  ),
  pagination_info: "There are no more messages in this thread.\n",
};
// A long thread, made up in the layout above (not captured): `shown` replies of `of`, each `chars`
// long, numbered from the oldest on the page.
export const LONG_TS = "1773400000.000100";
export function longThread(shown = 60, of = 140, chars = 1000): SlackSaid {
  const reply = (i: number) => [
    `--- Reply ${i} of ${shown} ---`,
    `From: ${i % 2 ? "Milo Trent <milo.trent@quay.example> (U02M1L0TRNT)" : "Ines Vale <ines.vale@quay.example> (U03INESVALE)"}`,
    "Time: 2026-03-15 10:00:00 EST",
    `Message TS: ${1773400000 + i * 60}.000100`,
    `> Reply ${i}: ${"tide ".repeat(Math.ceil(chars / 5)).slice(0, chars)}`,
    "",
  ];
  return {
    reader_note: READER_NOTE,
    messages: lines(
      "Channel: #harbour (C01HARB0UR)",
      "",
      "=== THREAD PARENT MESSAGE ===",
      "From: Ada Finch <ada.finch@quay.example> (U01ADAF1NCH)",
      "Time: 2026-03-15 09:00:00 EST",
      `Message TS: ${LONG_TS}`,
      "> Where do we keep the tide log now? <@U02M1L0TRNT> said the lamp room.",
      `> Thread: ${of} replies (latest: 2026-03-15 18:00:00 EST)`,
      "",
      `=== THREAD REPLIES (${shown} of ${of} replies) ===`,
      "",
      ...Array.from({ length: shown }, (_, i) => reply(i + 1)).flat(),
    ),
    pagination_info: "There are more messages in this thread. To view the next page, use cursor: `bmV4dF90czoxNzAwMDAwMDAwMzMzMzMz`\n",
  };
}
// The same thread asked for with `oldest` (seen 12/29/2026, with the ts of its second-newest
// reply): the message it hangs from still comes first, whole, then only the replies after
// `oldest`, counted against the thread's total ("1 of 4"). `oldest` itself is left out: asked for
// with the newest reply's ts, the answer ends as THREAD_NONE does (seen in `concise`; taken to be
// the same in `detailed`). With more after `oldest` than the limit, the earliest of them come
// first and the cursor goes on to the later ones, the other way round from a read without it.
export const THREAD_TS = "1773504415.791319";
export const THREAD_SINCE: SlackSaid = {
  reader_note: READER_NOTE,
  messages: lines(
    "Channel: #harbour (C01HARB0UR)",
    "",
    "=== THREAD PARENT MESSAGE ===",
    "From: Ada Finch <ada.finch@quay.example> (U01ADAF1NCH)",
    "Time: 2026-03-14 11:06:55 EST",
    "Message TS: 1773504415.791319",
    "> Do we still print the tide tables for the ferry office? Asking before I order paper.",
    "> Thread: 4 replies (latest: 2026-03-14 14:21:02 EST)",
    "",
    "=== THREAD REPLIES (1 of 4 replies) ===",
    "",
    "--- Reply 1 of 1 ---",
    "From: Oren Oaks <oren.oaks@quay.example> (U04OREN0AKS)",
    "Time: 2026-03-14 14:21:02 EST",
    "Message TS: 1773516062.237219",
    "> It comes up a lot. Nothing formal yet: one page on the notice board would do.",
    "",
  ),
  pagination_info: "There are no more messages in this thread.\n",
};
// That thread's replies, for the stand-in to answer `oldest` from: the one before the three
// THREAD_DETAILED shows (made up: it's on that answer's next page), those three, and any a test
// adds after them (said: what was typed, a line each).
export type StandInReply = { ts: string; from: string; time: string; said: string[] };
const HARBOUR_REPLIES: StandInReply[] = [
  { ts: "1773506000.120009", from: "Ines Vale <ines.vale@quay.example> (U03INESVALE)", time: "2026-03-14 11:33:20 EST", said: ["The ferry office would know. I can ask on Monday."] },
  { ts: "1773509116.845699", from: "Milo Trent <milo.trent@quay.example> (U02M1L0TRNT)", time: "2026-03-14 12:25:16 EST", said: ["The office stopped asking for them last spring, as far as I know.", "<@U03INESVALE|Ines Vale> do you know if the skippers still want a copy?"] },
  { ts: "1773509646.833009", from: "Ines Vale <ines.vale@quay.example> (U03INESVALE)", time: "2026-03-14 12:34:06 EST", said: ["They do not, but it has come up with <@U04OREN0AKS|Oren Oaks> a few times", "Reactions: raised_hands (2)"] },
  { ts: "1773516062.237219", from: "Oren Oaks <oren.oaks@quay.example> (U04OREN0AKS)", time: "2026-03-14 14:21:02 EST", said: ["It comes up a lot. Nothing formal yet: one page on the notice board would do."] },
];
// Made up in THREAD_SINCE's layout: the replies after `oldest`, `added` ones included.
export function threadSince(oldest: string, added: StandInReply[] = []): SlackSaid {
  const all = [...HARBOUR_REPLIES, ...added], after = all.filter((r) => Number(r.ts) > Number(oldest)), of = all.length;
  return {
    reader_note: READER_NOTE,
    messages: lines(
      "Channel: #harbour (C01HARB0UR)",
      "",
      "=== THREAD PARENT MESSAGE ===",
      "From: Ada Finch <ada.finch@quay.example> (U01ADAF1NCH)",
      "Time: 2026-03-14 11:06:55 EST",
      `Message TS: ${THREAD_TS}`,
      "> Do we still print the tide tables for the ferry office? Asking before I order paper.",
      `> Thread: ${of} replies (latest: ${all.at(-1)!.time})`,
      "",
      ...(after.length ? [`=== THREAD REPLIES (${after.length} of ${of} replies) ===`, ""] : ["No thread messsages", ""]),
      ...after.flatMap((r, i) => [`--- Reply ${i + 1} of ${after.length} ---`, `From: ${r.from}`, `Time: ${r.time}`, `Message TS: ${r.ts}`, ...r.said.map((l) => `> ${l}`), ""]),
    ),
    pagination_info: "There are no more messages in this thread.\n",
  };
}
export const THREAD_CONCISE: SlackSaid = {
  messages: lines(
    "Channel: #harbour (C01HARB0UR)",
    "",
    "THREAD: Do we still print the tide tables for the ferry office? Asking before I order paper. [Ada Finch <ada.finch@quay.example>]",
    "",
    "> Milo Trent <milo.trent@quay.example>:",
    "> > The office stopped asking for them last spring, as far as I know.",
    "> > <@U03INESVALE|Ines Vale> do you know if the skippers still want a copy?",
    "> Ines Vale <ines.vale@quay.example>: They do not, but it has come up with <@U04OREN0AKS|Oren Oaks> a few times",
    "> Oren Oaks <oren.oaks@quay.example>: It comes up a lot. Nothing formal yet: one page on the notice board would do.",
    "",
  ),
  pagination_info: "There are more messages in this thread. To view the next page, use cursor: `bmV4dF90czoxNzAwMDAwMDAwMjIyMjIy`\n",
};

// ---------- slack_search_public, slack_search_public_and_private ----------
// The first result is as it comes with `include_context` left on (the replies under "Context
// after"); the second as it comes with it off, which is how the service asks.
export const SEARCH_DETAILED: SlackSaid = {
  results: lines(
    "# Search Results for: ",
    "",
    "## Messages (2 results)",
    "### Result 1 of 2",
    "Channel: #harbour (ID: C01HARB0UR)",
    "From: Oren Oaks <oren.oaks@quay.example> (ID: U04OREN0AKS) ",
    "Time: 2026-01-26 13:46:28 EST",
    "Message_ts: 1769453188.101769",
    "Reply count: 2",
    "Permalink: [link](https://quay.slack.com/archives/C01HARB0UR/p1769453188101769?thread_ts=1769453188.101769&cid=C01HARB0UR)",
    "Text: ",
    "> :lighthouse:  Big news: the <https://example.com/press/new-lamp|new lamp> is lit &amp; turning!",
    ">",
    "> Thanks to everyone in <#C02LAMPR00M|lamp-room> who carried glass up the stairs. <!here>",
    "Context after: ",
    "- From: Milo Trent <milo.trent@quay.example> (ID: U02M1L0TRNT) ",
    "  Message_ts: 1769454633.632779",
    "  > LET THERE BE LIGHT",
    "- From: Ines Vale <ines.vale@quay.example> (ID: U03INESVALE) ",
    "  Message_ts: 1769457011.893339",
    "  > hats off to <@U04OREN0AKS|Oren Oaks>",
    "  >",
    "  > :lamp::lamp::lamp:",
    "",
    "---",
    "",
    "### Result 2 of 2",
    "Channel: #harbour (ID: C01HARB0UR)",
    "From: Ada Finch <ada.finch@quay.example> (ID: U01ADAF1NCH) ",
    "Time: 2025-10-28 11:41:17 EDT",
    "Message_ts: 1761666077.685399", // (a guess: one with no replies has no "Reply count", and no thread_ts in its link)
    "Permalink: [link](https://quay.slack.com/archives/C01HARB0UR/p1761666077685399)",
    "Text: ",
    "> Where can one read more about the new lamp? ",
    ">",
    "> I looked for an announcement I may have missed and found nothing ",
    "",
    "---",
    "",
    "",
  ),
  pagination_info: MORE_RESULTS,
};
// ("(2 results)" comes twice, and a long text is cut with "...".)
export const SEARCH_CONCISE: SlackSaid = {
  results: lines(
    "# Search Results for: ",
    "",
    "## Messages (2 results)",
    "(2 results)",
    "1. #harbour - Oren Oaks (ID: U04OREN0AKS): 2026-01-26 13:46:28 EST",
    "> :lighthouse:  Big news: the <https://example.com/press/new-lamp|new lamp> is lit &amp; turning!",
    ">",
    "> Thanks to everyone in <#C02LAMPR00M|...",
    "2. #harbour - Ada Finch (ID: U01ADAF1NCH): 2025-10-28 11:41:17 EDT",
    "> Where can one read more about the new lamp? ",
    ">",
    "> I looked for an announcement I may have missed and found nothing ",
    "",
  ),
  pagination_info: MORE_RESULTS,
};
export const SEARCH_NONE: SlackSaid = { results: "# Search Results for: \n\nNo results found.\n", pagination_info: NO_MORE };

// ---------- slack_search_channels ----------
// The channel's id is only in its permalink. A purpose, like a topic, may run over several lines.
export const FOUND_CHANNELS_DETAILED: SlackSaid = {
  results: lines(
    "# Search Results for: ",
    "",
    "## Channels (2 results)",
    "### Result 1 of 2",
    "Name: #harbour",
    "Creator: Oren Oaks (<@U04OREN0AKS)",
    "Created: 2019-07-28 13:01:46 EDT",
    "Topic: Tide tables and ferry times. Please _do not_ use `@here`.",
    "Purpose: Announcements for everyone on the quay.",
    "Permalink: [link](https://quay.slack.com/archives/C01HARB0UR)",
    "Is Archived: false",
    "Channel Type: public_channel",
    "",
    "---",
    "",
    "### Result 2 of 2",
    "Name: #harbour-lights",
    "Creator: Ines Vale (<@U03INESVALE)",
    "Created: 2026-01-17 08:44:26 EST",
    "Topic: The lamp rota",
    "Purpose: The rota isn't final yet.",
    "",
    "Ask here about swaps, keys and the ladder.",
    "Permalink: [link](https://quay.slack.com/archives/C06L1GHTS)",
    "Is Archived: false",
    "Channel Type: private_channel",
    "",
    "---",
    "",
    "",
  ),
  pagination_info: MORE_RESULTS,
};
export const FOUND_CHANNELS_CONCISE: SlackSaid = {
  results: lines(
    "# Search Results for: ",
    "",
    "## Channels (2 results)",
    "1. #harbour (C01HARB0UR) - public_channel - Creator: Oren Oaks  - 2019-07-28 - Not Archived",
    "2. #harbour-lights (C06L1GHTS) - private_channel - Creator: Ines Vale  - 2026-01-17 - Not Archived",
    "",
  ),
  pagination_info: MORE_RESULTS,
};

// ---------- slack_read_user_profile ----------
// A field nobody filled in is there with nothing after it.
export const PROFILE_DETAILED: SlackSaid = {
  result: lines(
    "User ID: U01ADAF1NCH",
    "Username: ada.finch",
    "Display Name: ",
    "Real Name: Ada Finch",
    "Pronouns: ",
    "Title: Harbour Master",
    "Email: ada.finch@quay.example",
    "Organization Name: Quay",
    "Phone: ",
    "Status: :anchor: On the water",
    "Timezone: America/New_York",
    "Admin: No",
    "Owner: No",
    "Bot: No",
    "Restricted: No",
    "",
  ),
};
export const PROFILE_CONCISE: SlackSaid = {
  result: lines("ada.finch ()", "Quay", "Harbour Master", "ada.finch@quay.example", "Status: :anchor: On the water", ""),
};

// ---------- More of the stand-in's workspace ----------
// Enough to walk the Slack view through (ui/src/slack/): a second page of channels, the harbour's
// older messages, two more channels with a few messages each, and one with none. All of it is
// made up in the layouts above, and none of it was captured: what a list's last page says of
// itself, and what an empty channel is answered with, are guesses.
export type StandInMessage = { ts: string; from: string; time: string; said: string[]; last?: string[] }; // last: Slack's own lines after it
const messageSaid = (m: StandInMessage) => [`=== Message from ${m.from} at ${m.time} === `, `Message TS: ${m.ts}`, ...[...m.said, ...(m.last ?? [])].map((l) => (l ? `> ${l}` : ">")), ""];
const NO_OLDER = "There are no more messages available.\n";
export const channelSaid = (name: string, id: string, messages: StandInMessage[], more = NO_OLDER): SlackSaid =>
  ({ reader_note: READER_NOTE, messages: lines(`Channel: #${name} (${id})`, "", ...messages.flatMap(messageSaid)).trimEnd(), pagination_info: more });
// One of them read as a thread, in THREAD_NONE's layout: nobody has replied to any of these.
const loneSaid = (name: string, id: string, m: StandInMessage): SlackSaid => ({
  reader_note: READER_NOTE,
  messages: lines(`Channel: #${name} (${id})`, "", "=== THREAD PARENT MESSAGE ===", `From: ${m.from}`, `Time: ${m.time}`, `Message TS: ${m.ts}`, ...[...m.said, ...(m.last ?? [])].map((l) => (l ? `> ${l}` : ">")), "", "No thread messsages", ""),
  pagination_info: "There are no more messages in this thread.\n",
});
const ADA = "Ada Finch <ada.finch@quay.example> (U01ADAF1NCH)", MILO = "Milo Trent <milo.trent@quay.example> (U02M1L0TRNT)", INES = "Ines Vale <ines.vale@quay.example> (U03INESVALE)", OREN = "Oren Oaks <oren.oaks@quay.example> (U04OREN0AKS)";

export const MY_CHANNELS_CURSOR = "aWQ6MTIzNDU2Nzg5MDEy", OLDER_CURSOR = "bmV4dF90czoxNzAwMDAwMDAwMTExMTEx";
export const MY_CHANNELS_MORE: SlackSaid = {
  result: lines(
    "## My Channels (showing 3)",
    "",
    "### #ferry-office",
    "- **ID:** C06FERRY0FF",
    "- **Type:** Public Channel",
    "- **Topic:** Tickets, timetables and lost property.",
    "- **Purpose:** The ferry office's desk.",
    "- **Archived:** No",
    "",
    "### #quiet-cove",
    "- **ID:** C0AQU1ETC0V",
    "- **Type:** Private Channel",
    "- **Topic:** ",
    "- **Purpose:** Nothing has been said here yet.",
    "- **Archived:** No",
    "",
    "### #slipway",
    "- **ID:** C0BSL1PWAY0",
    "- **Type:** Public Channel",
    "- **Topic:** Boats in and out of the water.",
    "- **Purpose:** ",
    "- **Archived:** No",
    "",
  ),
};
// The harbour's page before CHANNEL_DETAILED's three, asked for with that answer's cursor.
export const HARBOUR_OLDER: StandInMessage[] = [
  { ts: "1771000210.118200", from: OREN, time: "2026-02-13 11:30:10 EST", said: ["The notice board by the slip needs a new pane. I can fit it on Thursday."], last: ["Reactions: hammer (2)"] },
  { ts: "1770650000.402100", from: ADA, time: "2026-02-09 10:13:20 EST", said: ["Winter timetable starts Monday:", "", "\u2022 first boat 07:10", "\u2022 last boat 18:40"] },
  { ts: "1770300480.009900", from: MILO, time: "2026-02-05 09:08:00 EST", said: ["Fog horn test at noon. It is loud, it is on purpose."] },
];
export const LAMP_ROOM: StandInMessage[] = [
  { ts: "1773420000.551200", from: INES, time: "2026-03-13 12:40:00 EST", said: ["Bulb order is in. Two spares are on the shelf by the stairs."], last: ["Reactions: bulb (3)"] },
  { ts: "1773180000.220400", from: MILO, time: "2026-03-10 18:00:00 EST", said: ["Who has the brass polish?"] },
];
export const FERRY_OFFICE: StandInMessage[] = [
  { ts: "1773460800.700100", from: ADA, time: "2026-03-14 00:00:00 EST", said: ["A blue umbrella was handed in on the 16:20. It is behind the desk."] },
  { ts: "1773374400.300700", from: OREN, time: "2026-03-13 00:00:00 EST", said: ["Card reader on the second window is back. <https://example.com/notes/card-reader|What was wrong with it>"] },
  { ts: "1773288000.150300", from: INES, time: "2026-03-12 00:00:00 EST", said: ["Reminder: season tickets go on sale on the first."] },
];
const WALKED: Record<string, { name: string; messages: StandInMessage[] }> = {
  C02LAMPR00M: { name: "lamp-room", messages: LAMP_ROOM },
  C06FERRY0FF: { name: "ferry-office", messages: FERRY_OFFICE },
  C0AQU1ETC0V: { name: "quiet-cove", messages: [] },
  C0BSL1PWAY0: { name: "slipway", messages: [] },
};

// ---------- A stand-in for Slack's server ----------
// For the tests that ask one (tests/fixtures/http-mcp-server.mjs, named by SLACK_MCP_TEST_HOST):
// Slack's read tools, each answering with the shape above for what it was asked, and the two that
// write. A channel named C09CHANGED0 answers in a layout no parser knows, C09N0TTHERE with Slack's
// error, and a search for "nothing" finds none. A thread at LONE_TS is a message with no replies,
// and one at LONG_TS a long one. The channel list has a second page (asked for with the first's
// cursor) and so do the harbour's messages; the lamp room and the ferry office have a few messages
// of their own, nobody has written in the quiet cove or the slipway, and a message in any of those
// read as a thread is one with no replies.
export const UNKNOWN_LAYOUT = "Channel: #harbour (C09CHANGED0)\n\nMessages are laid out some new way now.\nAda Finch said: hello";
// What the two write tools answer has never been seen: these are guesses, from what the tools'
// own descriptions say they give back (a message's link; a channel's link for a draft) and the
// error codes the draft tool lists. `says` picks which guess a post is answered with:
//   "link"  { result, message_link }: the new message's address, which holds its ts
//   "ts"    { ok, channel, ts }: its ts and no address
//   "bare"  a line of text and nothing to find the message by
// A post into the harbour thread is one more of its replies from then on, by whoever is signed in
// (Ada Finch, as the profile answers), so a read with `oldest` has it. A channel takes one draft:
// a second is refused as Slack's draft tool says it would be. C07C0NNECT0 is shared with another
// company (Slack Connect), where Slack's server posts nothing; its words for that are made up.
export const CONNECT_CHANNEL = "C07C0NNECT0";
export const CONNECT_SAYS = "Cannot post to externally shared (Slack Connect) channels.";
export const DRAFT_EXISTS = "attached_draft_exists";
export type StandInSays = { says: "link" | "ts" | "bare" };
// Answers as the stand-in gives them. What it hands back is the harbour thread's later replies:
// push one (a StandInReply) and a read of that thread with `oldest` has it, as if somebody had
// just written it. The thread at C08B0TS0NLY is one only the outpost's Slack app can see.
type StandIn = { tools: unknown[]; answers: Record<string, (args: any) => unknown> };
export function slackStandIn(server: StandIn, how: StandInSays = { says: "link" }): StandInReply[] {
  const added: StandInReply[] = [];
  const drafts = new Set<string>();
  const text = (answer: SlackSaid | Record<string, unknown> | string, isError = false) => ({ content: [{ type: "text", text: typeof answer === "string" ? answer : said(answer as SlackSaid) }], ...(isError ? { isError } : {}) });
  const walked = (channel: string, ts: string): SlackSaid | undefined => {
    const at = channel === "C01HARB0UR" ? { name: "harbour", messages: HARBOUR_OLDER } : WALKED[channel], m = at?.messages.find((x) => x.ts === ts);
    return m && loneSaid(at.name, channel, m);
  };
  const reads: Record<string, (args: any) => unknown> = {
    slack_list_user_channels: (a) => text(a.name_prefix === "zz-nothing" ? MY_CHANNELS_NONE : a.cursor === MY_CHANNELS_CURSOR ? MY_CHANNELS_MORE : MY_CHANNELS),
    slack_read_channel: (a) => (a.channel_id === "C09N0TTHERE" ? text("channel_not_found", true)
      : a.channel_id === "C09CHANGED0" ? text({ messages: UNKNOWN_LAYOUT, pagination_info: MORE_MESSAGES })
      : WALKED[a.channel_id] && a.response_format !== "concise" ? text(channelSaid(WALKED[a.channel_id].name, a.channel_id, WALKED[a.channel_id].messages))
      : a.channel_id === "C01HARB0UR" && a.cursor === OLDER_CURSOR && a.response_format !== "concise" ? text(channelSaid("harbour", "C01HARB0UR", HARBOUR_OLDER))
      : text(a.response_format === "concise" ? CHANNEL_CONCISE : CHANNEL_DETAILED)),
    slack_read_thread: (a) => (a.channel_id === "C09CHANGED0" ? text({ messages: UNKNOWN_LAYOUT })
      : a.channel_id === "C08B0TS0NLY" ? text("channel_not_found", true)
      : walked(a.channel_id, a.message_ts) ? text(walked(a.channel_id, a.message_ts)!)
      : a.oldest && a.message_ts === THREAD_TS ? text(a.oldest === "1773509646.833009" && !added.length ? THREAD_SINCE : threadSince(a.oldest, added))
      : a.message_ts === LONE_TS ? text(THREAD_NONE) : a.message_ts === LONG_TS ? text(longThread())
      : text(a.response_format === "concise" ? THREAD_CONCISE : THREAD_DETAILED)),
    slack_search_public: (a) => text((a.keywords ?? []).includes("nothing") ? SEARCH_NONE : a.response_format === "concise" ? SEARCH_CONCISE : SEARCH_DETAILED),
    slack_search_channels: (a) => text(a.response_format === "concise" ? FOUND_CHANNELS_CONCISE : FOUND_CHANNELS_DETAILED),
    slack_read_user_profile: (a) => text(a.response_format === "concise" ? PROFILE_CONCISE : a.user_id ? { result: PROFILE_DETAILED.result.replace("U01ADAF1NCH", a.user_id) } : PROFILE_DETAILED),
  };
  for (const [name, answer] of Object.entries(reads)) {
    server.tools.push({ name, description: name, inputSchema: { type: "object", properties: {} }, annotations: { readOnlyHint: true } });
    server.answers[name] = answer;
  }
  let sent = 0;
  const writes: Record<string, (args: any) => unknown> = {
    slack_send_message: (a) => {
      if (a.channel_id === CONNECT_CHANNEL) return text(CONNECT_SAYS, true);
      if (a.channel_id === "C09N0TTHERE") return text("channel_not_found", true);
      // (After everything in the thread so far, a minute on for each one sent.)
      const ts = `${1773520000 + 60 * sent++}.000${String(100 + sent).slice(-3)}`;
      if (a.channel_id === "C01HARB0UR" && a.thread_ts === THREAD_TS) added.push({ ts, from: "Ada Finch <ada.finch@quay.example> (U01ADAF1NCH)", time: "2026-03-14 15:26:40 EST", said: String(a.message ?? "").split("\n") });
      return text(how.says === "bare" ? "Message sent."
        : how.says === "ts" ? { ok: true, channel: a.channel_id, ts }
        : { result: "Message sent", message_link: `https://quay.slack.com/archives/${a.channel_id}/p${ts.replace(".", "")}${a.thread_ts ? `?thread_ts=${a.thread_ts}&cid=${a.channel_id}` : ""}` });
    },
    slack_send_message_draft: (a) => {
      if (a.channel_id === "C09N0TTHERE") return text("channel_not_found", true);
      if (drafts.has(a.channel_id)) return text(DRAFT_EXISTS, true);
      drafts.add(a.channel_id);
      return text({ result: "Draft created", channel_link: `https://app.slack.com/client/T01QUAY0000/${a.channel_id}` });
    },
  };
  for (const [name, answer] of Object.entries(writes)) {
    server.tools.push({ name, description: name, inputSchema: { type: "object", properties: {} }, annotations: { readOnlyHint: false } });
    server.answers[name] = answer;
  }
  return added;
}
