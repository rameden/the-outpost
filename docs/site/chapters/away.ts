// Chapter 7. In outline: phase 4 of the rebuild writes it.
import type { Chapter } from "../shape.ts";

export const away: Chapter = {
  id: "away",
  title: "While you're away",
  lede: "Each part has its own switch, and nothing it starts goes ahead without your OK.",
  stops: [],
  outline: [
    { title: "Jobs and Today", line: "Work on a schedule, reported to an inbox, and a brief each weekday morning." },
    { title: "Pull requests, followed", line: "A review comment or a failed check comes back as a plan to approve." },
    { title: "The night shift", line: "Off until you switch it on. It drafts, and never applies." },
    { title: "Your phone and Slack", line: "Approve from a notification. Ask from a Slack thread and get the answer there." },
  ],
};
