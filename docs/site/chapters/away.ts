// Chapter 7: what an outpost does with nobody at the page. Four stops: scheduled jobs and the
// morning brief, pull requests followed, the night shift, and the phone and Slack. Held to
// docs/how-it-works.md ("Scheduled jobs", "What it does unasked"), docs/safety.md ("Triggers",
// "Approvals from your phone") and docs/remote-access.md ("From Slack").
// A pull request on GitHub, a phone and a Slack workspace can't be reached from the demo outpost
// the pictures are taken in, so those stops show the settings each is set up with, and say so under the picture.
import type { Chapter } from "../shape.ts";

export const away: Chapter = {
  id: "away",
  title: "While you're away",
  lede: "Each part here has its own switch. In a run nobody is watching, whatever would ask you is refused, and the report says so.",
  stops: [
    {
      title: "Jobs and Today",
      picture: { shot: "jobs", alt: "Activity, Inbox, in a demo outpost. A rule waits for a yes, and under it is a scheduled job's report on three dependencies, marked New, with a button that marks it read." },
      what: "A job is work on a schedule. It runs by itself and files a report to the inbox. Each weekday, Today opens on a brief of what's waiting on you.",
      why: "The checks you'd forget get done.",
      bullets: [
        "A job with nothing new stays quiet",
        "The brief is read from the outpost's own records",
      ],
      more: { text: "Scheduled jobs, in full", to: "how-it-works.md#scheduled-jobs" },
    },
    {
      title: "Pull requests, followed",
      picture: { shot: "pulls", alt: "Settings, Automatic work, in a demo outpost. The switch that follows your pull requests is on, and the row under it explains the trigger that lets a review comment or a failed check start work. The demo outpost has no pull request, so none is listed.", caption: "The setting. The demo has no pull request." },
      what: "The outpost follows the pull requests its work became: checks, comments, conflicts. Add a trigger and a new review comment or a failed check carries on the conversation that did the work.",
      why: "Feedback is picked up when it arrives.",
      bullets: [
        "Only the repository's owner, members and collaborators can start work",
        "The fix waits for you: a push that would ask is refused",
      ],
      more: { text: "Triggers, in full", to: "safety.md" },
    },
    {
      title: "The night shift",
      picture: { shot: "night", alt: "Settings, Automatic work, in a demo outpost. The night shift is switched on, from 1:00 to 5:00 in the morning, and How it works is open under it." },
      what: "Between the hours you set, once the outpost has sat idle, it tidies memory: notes nobody has used go to an archive, and a memory that has grown long gets a shorter draft.",
      why: "Memory stays small enough to read.",
      bullets: [
        "Off until you switch it on",
        "Archiving can be undone for a week; a shorter draft waits for your yes",
        "At most eight model calls a night",
      ],
      more: { text: "The night shift, in full", to: "how-it-works.md#the-night-shift-and-other-nightly-work" },
    },
    {
      title: "Your phone and Slack",
      picture: { shot: "phone", alt: "Settings, Phone, in a demo outpost: where the notification topic is set, and four switches for what may be approved from the phone, with plans and new jobs on. No phone is connected, so this is the setting and not a notification.", caption: "The setting, not a notification." },
      what: "Set up a phone and an approval reaches it as a notification, with Approve and Decline on the kinds you tick. Connect Slack and the people you list can ask in a thread, and are answered there.",
      why: "Say yes from anywhere.",
      bullets: [
        "What goes on GitHub under your name is always approved in the page",
        "Approvals are never given from Slack",
      ],
      more: { text: "Phone approvals, in full", to: "safety.md#approvals-from-your-phone" },
    },
  ],
  close: { text: "On film: one night, dusk to morning.", more: { text: "Watch Night shift", to: "films#night-shift" } },
};
