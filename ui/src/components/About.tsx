// What a crew member is: their stats, badges, personality, what they handle and don't, model, names,
// tools, skills and workspace. The About tab of their page (AgentDrawer.tsx), and the member's
// info in Settings. Under their badges is the way to their trading card (TradingCard.tsx), a side
// feature fetched when it's opened, and left out where trading cards are switched off (Settings →
// Appearance, kept in this browser).

import { useState } from "react";
import { money, took, when, guessLine } from "../utils/format.ts";
import type { AgentDetail } from "../types/camp.ts";
import { w } from "../utils/words.ts";
import { Button, CrewBadgeShelf, Facts, Pill, Stat, StatRow, Tag, TagList } from "../parts/parts.tsx";
import { lazyView } from "../services/build.service.ts";
import { tradingCards } from "../stores/prefs.store.ts";
import { badgesWord, streakLine, streakWord } from "../utils/crewbadges.ts";
import { shelfItems } from "../utils/crewshelf.ts";
import { OverlayBoundary } from "./ErrorBoundary.tsx";

const TradingCard = lazyView(() => import("./TradingCard.tsx").then((m) => ({ default: m.TradingCard })));

export function About({ a }: { a: AgentDetail }) {
  const s = a.stats;
  const [card, setCard] = useState(false);
  const cards = tradingCards.use();
  return (
    <>
      <StatRow label="Their runs">
        <Stat label="Runs" value={s.runs} />
        <Stat label="Finished" value={s.successRate != null ? `${s.successRate}%` : "–"} />
        <Stat label="Spent" value={money(s.cost)} foot={guessLine(s.guessed) || undefined} />
        <Stat label="Average run" value={s.avgSeconds != null ? took(s.avgSeconds) : "–"} />
      </StatRow>
      <Facts items={[
        // Their badges: what they've earned, then the rest as outlines with how far along each is.
        // (Left out with badges off, and for Velocity's crew member, who is never sent anything.)
        ...(a.badges ? [
          [badgesWord(), <CrewBadgeShelf label={`The ${a.name}'s ${badgesWord().toLowerCase()}`} items={shelfItems(a.badges)} />],
          [streakWord(), streakLine(a.badges.streak, a.badges.counts.best) || "Not yet"],
          // Their trading card: the same badges and figures as a card to flip, or to save as a picture.
          ...(cards ? [["Trading card", <Button small onClick={() => setCard(true)}>Show their card</Button>]] : []),
        ] as Array<[string, React.ReactNode]> : []),
        ["Personality", a.personality],
        ["Handles", a.handles],
        ["Not theirs", a.notFor],
        ["Model", <>{a.model} · {a.effort}{a.overridden && <> <span className="meta">(default: {a.defaultModel} · {a.defaultEffort})</span></>}</>],
        ["Also called", a.aliases.map((x) => `@${x}`).join(", ") || "–"],
        ["Last active", s.lastActive ? when(s.lastActive) : "Not yet"],
        ["Tools", <TagList label="Tools">{a.tools.map((t, i) => <Tag key={i} title={t} color={t.startsWith("mcp__") ? "var(--accent)" : undefined}>{t}</Tag>)}</TagList>],
        ["Skills", a.skills.length ? a.skills.map((k) => <div key={`${k.owner}/${k.name}`}><b>{k.owner === "shared" ? "shared/" : ""}{k.name}</b>{k.always && <Pill tone="live" title={`Its instructions are in every one of this ${w("crew")} member's prompts (set under Settings → Skills)`}>Always on</Pill>} <span className="meta">{k.description}</span></div>) : "None yet"],
        ["Workspace", <code>camp/agents/{a.id}/</code>],
      ]} />
      {card && <OverlayBoundary name="The trading card" onClose={() => setCard(false)}><TradingCard a={a} onClose={() => setCard(false)} /></OverlayBoundary>}
    </>
  );
}
