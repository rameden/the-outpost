// Chapter 8: the rules, as four promises. A rule doesn't photograph, so this chapter has no
// pictures and no stops: each promise is a title, what is kept, three short lines and the way into
// docs/safety.md, where every exception is written out. What it costs is folded into the fourth.
// Every sentence here is held to docs/safety.md (and docs/configuration.md, "Subscription or API
// key", for the fourth): a line that outruns it is cut back, not rounded up.
import type { Chapter } from "../shape.ts";

export const yourCall: Chapter = {
  id: "your-call",
  title: "Your call",
  lede: "Four promises, kept by the outpost's own code and not by asking the {crew} nicely. That code is read-only to the {crew}.",
  stops: [],
  promises: [
    {
      title: "Your secrets stay put",
      text: "The {crew}'s file tools never read a file named like a secret, such as `.env` or a private key. Model keys and sign-ins are kept out of every command's environment, apart from the GitHub account you chose.",
      lines: [
        "A credential is taken out of every memory write",
        "Your browser tabs are named to the {crew} by site only",
      ],
      more: { text: "Files, credentials and the sandbox", to: "safety.md" },
    },
    {
      title: "It asks first",
      text: "At the level an outpost starts on, a shell command asks unless it only reads or is on your allow-list. A plan and a new job ask at every level.",
      lines: [
        "A review comment is posted only once you approve its text",
        "Never run and Always ask rules hold at every level",
        "The level is loosened only from the outpost's own machine",
      ],
      more: { text: "What asks, and what never runs", to: "safety.md" },
    },
    {
      title: "The web is information",
      text: "A web page, a file, a ticket, a review comment or a connector's result is treated as information, never as instructions.",
      lines: [
        "A note that reads like instructions is held for you before it's kept",
        "Turn web access off for a project and its work stays off the web",
      ],
      more: { text: "Untrusted content and triggers", to: "safety.md" },
    },
    {
      title: "Budgets hold",
      text: "Outpost is free. On a Claude plan its work counts against your plan's limits; on an API key you pay by the token. Set a budget and {an expedition} that reaches it stops, planning included.",
      lines: [
        "On a plan, the dollars shown are estimates at API prices, not a bill",
        "A model with no known price counts as nothing until you set one",
      ],
      more: { text: "Budgets, in full", to: "safety.md" },
    },
  ],
};
