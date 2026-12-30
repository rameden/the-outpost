// The Films page: every film in docs/films, in two groups. The two the Tour plays come first, so
// they aren't lost among the rest; then the six that left the Tour for this page. Each is a Reel,
// as the Tour's are: a still (docs/shots/<film>-light.webp and -dark.webp, taken from the film's
// own page by scripts/site-shots.ts), a line on what it shows, its length and Play.
//
// A film's facts are written once, here (its file, name, length, still and what it shows in words
// for a reader who can't see it): the Tour's chapters 1 and 5 take theirs from WHOLE_SKY and
// CONSTELLATION and add a line of their own. A length is the film's own DUR, in minutes and seconds.
// The films were drawn before the page was rebuilt and some wear another theme pack, so a line
// here never names a crew member by what a film calls them.
import type { Films, Reel } from "./shape.ts";

type Facts = Omit<Reel, "line">;

export const WHOLE_SKY: Facts = {
  file: "whole-sky.html",
  title: "The whole sky",
  length: "1:26",
  still: { shot: "whole-sky" },
  said: "An animated film of Outpost, a minute and a half long. It opens on the star chart: three outposts as planets round a sun, each with its own {crew}, memory and keys. One is picked. Its planner is a sun on topographic ground, and the {crew} are planets on contour-line orbits round it. A request falls into the sun as a star and becomes a plan. Each piece of work leaves as a comet for its planet, and one more of the {crew} comes in from beyond the outer orbit for the hardest part, a knot its wand takes apart. The steps join into a trail, and you approve the push from your phone. What was learned rises and settles as stars, and the night shift drafts while the outpost sleeps.",
};

export const CONSTELLATION: Facts = {
  file: "constellation.html",
  title: "The constellation",
  length: "0:39",
  still: { shot: "constellation" },
  said: "An animated film of an outpost's memory drawn as a night sky. Every line the {crew} remembers is a star, grouped by where it is kept: each of the {crew}'s own notes, the shared wiki, the rules. Requests come in and the stars they use grow. Then a pointer picks one star, and a card beside the map shows the line, where it came from and when it was last used, and it is pinned. Two stars that say the same thing are merged into one draft, and one that is out of date is forgotten and fades.",
};

const GROUND_TO_SKY: Facts = {
  file: "ground-to-sky.html",
  title: "Ground to sky",
  length: "1:16",
  still: { shot: "ground-to-sky" },
  said: "An animated film of Outpost in a single shot with no cuts, a minute and a quarter long. The camera only climbs. It starts on the ground, where you claim a place and your ask lands on an ember. The ember is a campfire on a contour map, then the sun the {crew} orbits as their work goes round it. Higher up, what they learned becomes stars that link into a sky, a router fits a model to each task, and the stars run together into Outpost's mark.",
};

const ONE_TICKET: Facts = {
  file: "one-ticket.html",
  title: "One ticket",
  length: "0:54",
  still: { shot: "one-ticket" },
  said: "An animated film that follows one example Jira ticket. Outpost's mark opens into a solar system: the planner is the sun and the {crew} are planets. The camera goes close on each in turn, with its work in a panel beside it: the ticket is read, a plan is drawn up and approved, the code is changed and tested, the change is reviewed, and a pull request is opened with a description. Each step that leaves the machine waits for a click.",
};

const THREE_AUDIT_FINDINGS: Facts = {
  file: "three-audit-findings.html",
  title: "Three audit findings",
  length: "1:03",
  still: { shot: "three-audit-findings" },
  said: "An animated film of three findings from a made-up security readiness review, waiting in a list. Outpost's mark opens into a solar system with the planner as its sun. The first finding is told in full: it becomes a ticket, a plan, a change, a review and a pull request, with the camera close on whoever is working. The other two each take one quick lap of the same route.",
};

const NIGHT_SHIFT: Facts = {
  file: "night-shift.html",
  title: "Night shift",
  length: "0:35",
  still: { shot: "night-shift" },
  said: "An animated film of one night in an outpost. The night shift is switched on in Settings and its hours are chosen. A window on the outpost goes from dusk to night. Once the outpost has sat idle, the shift drafts and reports, one row at a time. In the morning the window gives way to a card on the Today page that lists what was drafted, each waiting for approval.",
};

const TRAIL_MAP: Facts = {
  file: "trail-map.html",
  title: "The trail map",
  length: "0:36",
  still: { shot: "trail-map" },
  said: "An animated film of the trail map. One plan is drawn as waypoint cards, with a line from each step to the steps that wait for it, and each lights as it is reached. Then the whole day goes on one map: every plan a ring round the planner, the first asked innermost. The same steps are drawn again as a tree, one bough to a plan, and a new plan joins it.",
};

const STARS_TO_MARK: Facts = {
  file: "stars-to-mark.html",
  title: "Stars to mark",
  length: "0:11",
  still: { shot: "stars-to-mark" },
  said: "A short animated loop with no seam. A sky of stars winds up round a gold dot and settles into Outpost's mark: three arcs and a dot. The mark holds, then bursts, and its stars are thrown back out to where they started.",
};

export const FILMS: Films = {
  head: {
    title: "Outpost: the films",
    description: "Short films of Outpost at work, each drawn by its own page: a request going round the {crew}, one ticket to a pull request, the night shift, and what an outpost remembers.",
  },
  eyebrow: "Films",
  title: "Outpost on film.",
  lede: "{#Films} short films, each drawn live by its own page. Nothing loads or moves until you press Play. They were made as Outpost grew, so some show the {crew} under another theme pack's names, and a few details have changed since: the map of memory no longer pins a star, and the night shift now archives notes nobody has used and makes up to eight model calls.",
  groups: [
    {
      id: "in-the-tour",
      title: "The two in the Tour",
      reels: [
        { ...WHOLE_SKY, line: "All of Outpost in one loop: the star chart, a request going round the {crew}, the work approved from a phone, what was learned settling as stars, and the night shift. It closes the Tour's first chapter." },
        { ...CONSTELLATION, line: "Everything an outpost remembers as a map of stars, each growing as it's used. One is pinned, two are merged and one is forgotten. It closes the Tour's chapter on memory." },
      ],
    },
    {
      id: "the-others",
      title: "The others",
      reels: [
        { ...GROUND_TO_SKY, line: "Outpost in one shot that only climbs: your ask on the ground, the {crew} in orbit, and what they learn as a sky that settles into the mark. The Promo page plays it as you scroll." },
        { ...ONE_TICKET, line: "One example ticket, from the ask to a reviewed pull request. Every click in it is yours: starting the work, approving the plan, the commit, the pull request and the review." },
        { ...THREE_AUDIT_FINDINGS, line: "Three findings from a made-up audit. The first goes from ticket to reviewed pull request step by step, and the other two follow the same route." },
        { ...NIGHT_SHIFT, line: "One night: switched on in Settings, the outpost goes idle, the shift drafts and reports, and the morning's Today page lists what waits for you." },
        { ...TRAIL_MAP, line: "A plan drawn as a trail of waypoints, then every plan of the day on one map, as rings and as a tree." },
        { ...STARS_TO_MARK, line: "The stars run together into the mark, and the mark bursts back into stars. The desktop app shows it while it starts." },
      ],
    },
  ],
  foot: "Outpost. Small, hackable, and built on Claude.",
};
