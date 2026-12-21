// The top bar, kept to what you look at often: what's waiting on you (a count that opens the Inbox), how busy the camp is (a menu with
// what runs the crew, GitHub and today's spend), the connection (only when it drops), the Views
// menu (Orbit, the trail map and the constellation), a ··· menu for the page's occasional
// switches and the games (Barnstorm and Whiteout), and Settings. A problem shows by itself.

import { memo, useEffect, useRef, useState, type ReactNode } from "react";
import { api, errorText } from "../services/api.service.ts";
import { toggleMode } from "../stores/themes.store.ts";
import type { Connection } from "../services/camp.service.ts";
import type { ActivityTab } from "../feed/conversation.ts";
import { runningCount } from "../feed/reducer.ts";
import { useFeed, type FeedStore } from "../feed/store.ts";
import { cash, cx, money, resetIn } from "../utils/format.ts";
import { w } from "../utils/words.ts";
import { Button, Chip, Icon as PartIcon, LinkButton, Menu, MenuItem, MenuSeparator, Popover, Status, TopBar, type IconName } from "../parts/parts.tsx";
import { ReadingPlayer } from "./ReadAloud.tsx";
import { GroundControls } from "../scenes/GroundControls.tsx";
import { OutpostLogo } from "./OutpostLogo.tsx";
import { outpostName, setOutpostName } from "../config/outpost.ts";
import { inboxLabel, NO_INBOX, type InboxCount } from "../utils/inbox.ts";
import { showWaitingOnIcon } from "../services/favicon.service.ts";
import { canNotify, notificationsOn, toggleNotifications } from "../services/notifications.service.ts";
import { showCost } from "../stores/prefs.store.ts";
import type { SettingsSection } from "../settings/sections.ts";
import type { CampState } from "../types/camp.ts";
import { useNewVersion } from "../services/build.service.ts";
import { useGithub } from "../hooks/useGithub.ts";
import { useOffWorld } from "../hooks/useOffWorld.ts";

// Finished runs from the last 14 days with no thumb yet (/api/state; older servers leave it out).
type Unrated = { count: number; latest?: { expedition: string; thread?: string } };

// Outpost's public landing page (docs/landing.html; scripts/site.sh puts it up). The tour is at /about there.
export const PROMO = "https://outpostmae.app/";
import { complain } from "./StatusLine.tsx";
import { switchRuntime } from "../services/runtime.service.ts";
import { hook, type Hook } from "../velocity/controls.ts";
import { VelocitySpot } from "../velocity/spot.tsx";

const capital = (s: string) => s[0].toUpperCase() + s.slice(1);

// What runs the crew: your Claude subscription (through Claude Code) or the API, and switching it.
function useRuntime(S: CampState | null, refresh: () => void) {
  const sub = S?.runtime === "claude-code";
  const problem = sub && S?.login && !S.login.ok ? S.login.problem ?? "" : "";
  const plan = S?.login?.plan ? capital(S.login.plan) : "";
  const label = !S ? "…" : sub ? `Claude ${plan || "subscription"}` : "API key";
  const title = problem || (sub
    ? `The ${w("crew")} runs on your Claude ${plan || ""} subscription through Claude Code. Click to switch to the API.`
    : `The ${w("crew")} runs on the API (ANTHROPIC_API_KEY). Click to switch to your Claude subscription.`);
  async function toggleRuntime() {
    if (!S) return;
    if (problem) return complain(problem);
    await switchRuntime(sub ? "api" : "claude-code", refresh);
  }
  return { sub, problem, label, title, switchRuntime: toggleRuntime };
}

const GH_MARK = <svg className="gh-mark" viewBox="0 0 16 16" aria-hidden="true"><path fill="currentColor" d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27.68 0 1.36.09 2 .27 1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.013 8.013 0 0016 8c0-4.42-3.58-8-8-8z" /></svg>;

// This outpost's GitHub account, and the click that chooses another. In the top bar it shows only
// when its sign-in has a problem (or it's signed out); otherwise it's a row of the status menu.
function GithubButton({ gh }: { gh: ReturnType<typeof useGithub> }) {
  return (
    <Button small variant={gh.problem ? "danger" : "outline"} title={gh.title} aria-label={gh.title} disabled={gh.busy} onClick={gh.swap}>
      {GH_MARK}{gh.busy ? "Switching…" : gh.name}{gh.canSwitch && !gh.busy && <span aria-hidden="true">⇄</span>}
    </Button>
  );
}

// A menu row's name, and under it a line on what it does.
const Says = ({ name, says }: { name: ReactNode; says?: ReactNode }) => <span className="top-row"><b>{name}</b>{says && <small>{says}</small>}</span>;

// How busy the camp is, as the one status in the bar; open, it holds what's set once and
// seldom looked at: what runs the crew, the GitHub account, the way back to the star chart, and today's spend, each with its switch, and how many runs are still to rate.
// (A problem with any of them shows in the bar by itself: see the Header.)
function StatusMenu({ S, refresh, onOpenActivity, onRate, unrated, gh, chart, running, questsOut, queued }: {
  S: CampState | null; refresh: () => void; onOpenActivity?: (tab: ActivityTab) => void;
  onRate?: () => void; unrated: number; // runs from the last two weeks with no thumb yet, and the way to the page that lists them
  gh: ReturnType<typeof useGithub>; chart: string | null; running: number; questsOut: number; queued: number;
}) {
  const [open, setOpen] = useState(false);
  const btn = useRef<HTMLButtonElement>(null);
  const rt = useRuntime(S, refresh);
  const costShown = showCost.use(); // Settings → General can take it out
  const says = `${running === 0 ? "Idle" : running === 1 ? `On ${w("expedition")}` : `${running} ${w("expeditions")} running`}${questsOut > 1 ? ` · ${questsOut} ${w("quests")} out` : ""}${queued ? ` · ${queued} queued` : ""}`;
  return (
    <>
      {/* Status takes no ref: the click says which button the menu hangs from. */}
      {/* As the TopBar card: in camp (a quiet dot), out (green) while something runs, and busy (tinted) once more waits than can run. */}
      <Status {...hook("status")} state={running === 0 ? "camp" : queued ? "busy" : "out"} aria-expanded={open} onClick={(ev) => { btn.current = ev.currentTarget; setOpen((o) => !o); }}
        title={`How busy the ${w("camp")} is. Click for what runs the ${w("crew")}, this outpost's GitHub account and today's spend.`}>
        {says}
      </Status>
      <Popover open={open} onClose={() => setOpen(false)} anchor={btn} placement="bottom-end">
        <Menu label={`The ${w("camp")}`} className="top-menu">
          <MenuItem icon={rt.problem ? "shield" : "spark"} danger={!!rt.problem} title={rt.title} onClick={() => void rt.switchRuntime()}>
            <Says name={rt.label} says={rt.problem ? "Sign-in problem: click for what to do" : rt.sub ? "Switch to the API" : "Switch to your Claude subscription"} />
          </MenuItem>
          {gh.available && (
            <MenuItem title={gh.title} disabled={gh.busy || !gh.canSwitch} onClick={() => void gh.swap()}>
              {GH_MARK}
              {gh.canSwitch
                ? <Says name={gh.busy ? "Switching…" : gh.name} says={`${gh.signedOut ? "Nothing is pushed until it's signed in. " : ""}Switch this outpost to ${gh.next.login}`} />
                : <Says name={gh.name} says={gh.signedOut ? "Pushes and pull requests are refused. Sign in with gh auth login" : "This outpost's GitHub account"} />}
            </MenuItem>
          )}
          {/* The way back to the star chart: only where the chart answers (see chart in the Header). A link, drawn as a row. */}
          {chart && (
            <a role="menuitem" className="pc-menu__item" href={chart} title="Back to the star chart, to pick another outpost. This one keeps running.">
              <PartIcon name="hub" /><Says name="Outposts" says="Back to the star chart. This one keeps running" />
            </a>
          )}
          {costShown && (
            <MenuItem icon="chart" onClick={() => onOpenActivity?.("usage")}
              title={rt.sub ? "Today's usage at API prices: an estimate, not a charge (you're on your Claude subscription)" : `Spend today on the API (the whole ${w("crew")})`}>
              <Says name={`${money(S?.spend?.today ?? 0)} today${rt.sub ? " (est.)" : ""}`} says={`Usage and the ${w("log")}`} />
            </MenuItem>
          )}
          {unrated > 0 && onRate && (
            <MenuItem icon="up" onClick={onRate} title="Runs from the last two weeks with no thumbs up or down. Click to go through them all on one page.">
              <Says name={`${unrated} to rate`} says="Go through them all on one page" />
            </MenuItem>
          )}
          <p className="top-menu-foot">Up to {S?.parallel ?? 3} {w("expeditions")} run at once; the rest wait their turn. Change it in Settings.</p>
        </Menu>
      </Popover>
    </>
  );
}

// A menu under an icon in the bar: rows with an icon and a name, and a tick on what's on. Two of
// them use it. ···  holds the page's occasional switches: the browser, focus, how it's laid out, light or dark,
// and notifications. (The files and notes are /files and /notes.) Views holds the camp's
// full-screen views: Orbit, the trail map and the constellation. (The trail map also opens from a plan card, or
// /trail; the constellation is Memory → Map put over the page, or /constellation.) Barnstorm and Whiteout, the games, are the last rows of ···.
// A row with an href is a link to another page (newTab: in its own tab) rather than a switch.
// A row with checked is a switch, on or off: it keeps its icon, and a tick at the row's end says it's on.
type ToolItem = { label: string; icon: IconName; title: string; onClick?: () => void; href?: string; newTab?: boolean; checked?: boolean; wide?: boolean; says?: string; quiet?: boolean };
function ToolMenu({ name, title, icon, groups, waiting, foot, velocity }: {
  name: string; title: string; icon: IconName; groups: (ToolItem | false | undefined)[][];
  velocity: Hook; // where Velocity rings what it did from this menu (velocity/controls.ts)
  waiting?: boolean; // something in here is paused, and there to come back to
  foot?: ReactNode; // a line under the items, to read rather than click (More: Beta)
}) {
  const [open, setOpen] = useState(false);
  const btn = useRef<HTMLButtonElement>(null);
  const shown = groups.map((g) => g.filter((i): i is ToolItem => !!i)).filter((g) => g.length);
  const all = shown.flat();
  if (!all.length) return null;
  const lit = all.some((i) => i.checked && !i.quiet); // something in here is on
  return (
    <>
      <Button ref={btn} {...hook(velocity)} variant="quiet" icon={icon} className={cx(lit && "on", !lit && waiting && "egg-paused")} aria-haspopup="menu" aria-expanded={open}
        aria-label={name} title={title} onClick={() => setOpen((o) => !o)} />
      <Popover open={open} onClose={() => setOpen(false)} anchor={btn} placement="bottom-end">
        <Menu label={name} className="top-menu">
          {shown.map((g, gi) => [
            gi > 0 && <MenuSeparator key={`sep${gi}`} />,
            ...g.map((i) => {
              const body = <Says name={i.label} says={i.says} />;
              return i.href ? (
                // A link, drawn as a menu row.
                <a key={i.icon} role="menuitem" aria-label={i.label} className={cx("pc-menu__item", i.wide && "wide-only")} title={i.title} href={i.href}
                  {...(i.newTab ? { target: "_blank", rel: "noopener noreferrer" } : {})} onClick={() => setOpen(false)}><PartIcon name={i.icon} />{body}</a>
              ) : (
                <MenuItem key={i.icon} icon={i.icon} checked={i.checked} check={i.checked !== undefined} aria-label={i.label} className={cx(i.wide && "wide-only")}
                  title={i.title} onClick={() => i.onClick?.()}>{body}</MenuItem>
              );
            }),
          ])}
          {foot && <p className="top-menu-foot">{foot}</p>}
        </Menu>
      </Popover>
    </>
  );
}

// inbox: how many things are waiting on you (inbox.ts). The chip says it and opens Activity → Inbox,
// the one place they're listed and answered.
// stale: the panels' last reload failed (useCampState.ts), so what they show may be behind.
export const Header = memo(function Header({ S, store, conn, stale, refresh, onOpenSettings, onOpenActivity, onRate, focused, onToggleFocus, onOpenLayout, browser, browserOut, onBrowser, inbox = NO_INBOX, barnstorm = "off", onBarnstorm, whiteout = "off", onWhiteout, onHome, orbit, onOrbit, trail, onTrail, constellation, onConstellation, standup, onStandup }: {
  onHome?: () => void; // the logo takes you to Today
  inbox?: InboxCount;
  onRate?: () => void; // the status menu's "to rate" row: the To rate page
  S: CampState | null; store: FeedStore; conn: Connection; stale?: boolean; refresh: () => void; onOpenSettings?: (section?: SettingsSection) => void; onOpenActivity?: (tab: ActivityTab) => void;
  // Focus: closes every open panel (history, files, the terminal) to its tab, leaving the
  // conversation; again brings back the ones it closed.
  focused?: boolean; onToggleFocus?: () => void;
  onOpenLayout?: () => void;
  // The browser, on its stage beside the layout (browser/BrowserStage.tsx): open or not, and the ··· row that turns it.
  // browserOut: it's in a window of its own (browser/popout.ts), and the row brings that window forward.
  browser?: boolean; browserOut?: boolean; onBrowser?: () => void;
  // The Views menu's four. Each is left out of the menu when it has no way to be opened.
  orbit?: boolean; onOrbit?: () => void; // the crew at work as a solar system, full screen (orbit/Orbit.tsx)
  trail?: boolean; onTrail?: () => void; // the plan as a trail of steps, full screen (trail/Trail.tsx)
  constellation?: boolean; onConstellation?: () => void; // Memory's Map, a map of stars, over the whole page (constellation/Constellation.tsx)
  standup?: boolean; onStandup?: () => void; // the team's daily standup from Jira, full screen (standup/Standup.tsx)
  // The game (egg/Barnstorm.tsx): fly a plane over the page. Its row starts it, then is play and pause.
  barnstorm?: "off" | "on" | "paused"; onBarnstorm?: () => void;
  // The other game (whiteout/Whiteout.tsx): ski down the page under a haze. Its row works the same way.
  whiteout?: "off" | "on" | "paused"; onWhiteout?: () => void;
}) {
  const running = useFeed(store, runningCount);
  const questsOut = useFeed(store, (s) => s.quests.length);
  const queued = S?.queued?.length ?? 0;
  const unrated = (S as (CampState & { unrated?: Unrated }) | null)?.unrated;
  const rt = useRuntime(S, refresh);
  const gh = useGithub();
  const newVersion = useNewVersion();

  // The tab's title: the name and its tag, behind the count of what needs you.
  // The name comes in the page, and with the camp's state once it's here (it can be renamed).
  const renamed = S?.settings?.outpost;
  const name = renamed || outpostName();
  useEffect(() => { if (renamed) setOutpostName(renamed); }, [renamed]);
  const outpost = `Outpost: ${name}`;
  // The star chart that started this outpost (npm start), when this page is on the same machine as
  // it: the chart answers only there, so from anywhere else the link would lead nowhere.
  const chart = S?.settings?.chart && ["127.0.0.1", "localhost"].includes(location.hostname) ? S.settings.chart : null;
  // The machine the outpost runs on, when the page is open on another: reached over the network
  // (the server says the browser isn't on its machine), or in the desktop app's remote mode, where
  // the tunnel makes it look local and the app says so (useOffWorld).
  const offWorld = useOffWorld();
  const machine = S?.settings?.machine && (offWorld || S.here === false) ? S.settings.machine : undefined;
  useEffect(() => { document.title = inbox.total ? `(${inbox.total}) ${outpost}` : outpost; }, [inbox.total, outpost]);
  useEffect(() => showWaitingOnIcon(inbox.total), [inbox.total]); // and a badge on the tab's icon

  // What the camp is doing, as chips after the logo: only what needs saying (styles/layout.css).
  // On a phone they scroll sideways and the tools stay put (styles/responsive.css).
  const chips = (
    <div className="top-chips">
      {inbox.total > 0 && (
        <Chip icon="inbox" tone={inbox.waiting ? "needs" : "news"} title="Open the Inbox: everything waiting on you, and where you answer it" onClick={() => onOpenActivity?.("inbox")}>
          {inboxLabel(inbox)}
        </Chip>
      )}
      {S?.settingsTrouble && (
        <Chip tone="paused" icon="shield" title={`${S.settingsTrouble} Click for details.`} onClick={() => onOpenSettings?.("approvals")}>Settings file problem</Chip>
      )}
      {!!S?.unreadable?.length && (
        <Chip tone="paused" icon="shield" title={`What's in ${S.unreadable.length === 1 ? "it" : "them"} is missing here: ${S.unreadable.map((f) => f.path).join(", ")}. Click for details.`} onClick={() => onOpenSettings?.("general")}>
          {S.unreadable.length === 1 ? "A file can't be read" : `${S.unreadable.length} files can't be read`}
        </Chip>
      )}
      {S?.paused && (
        <Chip tone="paused" icon="pause" title={`Nothing new starts: jobs, triggers and queued work wait until you resume${S.paused.reason ? ` (${S.paused.reason})` : ""}. What's running finishes. Click to resume.`}
          onClick={() => void api("/api/pause", { on: false }).then(refresh, (e) => complain(errorText(e)))}>
          Paused · Resume
        </Chip>
      )}
      {S?.pausedUntil && (
        <Chip tone="paused" icon="pause" title={`${S.pauseMessage} Click for details.`} onClick={() => onOpenActivity?.("usage")}>
          Plan limit · resets in {resetIn(S.pausedUntil)}
        </Chip>
      )}
      {S?.credit?.inUse && !S.pausedUntil && (
        <Chip tone="credit" icon="gauge" title={`Your plan's usage limit is used up, so the ${w("crew")} is running on extra-usage credit, which is charged. Click for details.`} onClick={() => onOpenActivity?.("usage")}>
          On credit{S.credit.left != null ? ` · ${cash(S.credit.left, S.credit.currency)} left` : ""}
        </Chip>
      )}
      {/* Only a problem with what runs the crew or with GitHub is out here; otherwise they're in the status menu. */}
      {rt.problem && <Chip tone="paused" icon="shield" title={rt.title} onClick={() => void rt.switchRuntime()}>Claude Code sign-in</Chip>}
      {gh.available && gh.problem && <GithubButton gh={gh} />}
      {/* The camp serves a newer build than this page is running. Not reloaded for you: a message may be half written. */}
      {newVersion && (
        <Chip tone="news" icon="refresh" title={`The ${w("camp")} has been updated since this page was opened. Reload to use the new version; a message you've started is kept.`} onClick={() => location.reload()}>
          New version · reload
        </Chip>
      )}
      {/* Connected is the normal state and says nothing; only a lost or not-yet-made connection shows. */}
      {conn === "offline" ? (
        // Down for a while: most likely the camp was stopped. The page keeps trying by itself.
        <Chip tone="offline" dot="warn" title={`The page keeps trying, and picks up by itself once the ${w("camp")} is running again. If it doesn't, open the link the ${w("camp")} prints in the terminal when it starts.`}>
          The {w("camp")} isn't running. Start it again, or reopen the link it prints in the terminal. <LinkButton icon={false} inherit onClick={() => location.reload()}>Reload</LinkButton>
        </Chip>
      ) : conn !== "live" ? (
        <Chip dot={conn === "reconnecting" ? "warn" : "idle"} title={`Connection to the ${w("camp")}: the page isn't getting updates until it's back`}>
          {conn === "reconnecting" ? "Reconnecting…" : "Connecting…"}
        </Chip>
      ) : stale && (
        // Connected, but the last reload of the panels failed: say so, and offer another go.
        <Chip tone="news" icon="refresh" title={`The last reload of the page's panels (${w("crew")}, history, spend) failed, so they may be behind. Click to try again.`} onClick={refresh}>
          Out of date · retry
        </Chip>
      )}
    </div>
  );

  return (
    <TopBar place={name}
      // The logo, as the logo kit draws it: the mark and the name. It's also the way home: to Today, the page the camp opens on.
      brand={<>
        <h1 className="brand">{onHome
          ? <Button {...hook("today")} variant="quiet" className="brand-home" title="Today: your brief, and where things stand" onClick={onHome}><OutpostLogo name={name} machine={machine} /></Button>
          : <OutpostLogo name={name} machine={machine} />}</h1>
        {machine && <span className="brand-machine" title={`This outpost runs on ${machine}, not on the machine you're looking from`}>{machine}</span>}
      </>}
      status={<StatusMenu S={S} refresh={refresh} onOpenActivity={onOpenActivity} onRate={onRate} unrated={unrated?.count ?? 0} gh={gh} chart={chart} running={running} questsOut={questsOut} queued={queued} />}
      tools={<>
        {/* The full-screen views are in Views; the page's occasional switches, and the game, are behind ···. */}
        <ToolMenu name="Views" icon="views" velocity="views"
          title="Views: Orbit, the trail map, the constellation and Standup, each full screen"
          groups={[
            [
              onOrbit && { label: orbit ? "Leave Orbit" : "Orbit", icon: "orbit", checked: !!orbit, onClick: onOrbit, says: `The ${w("crew")} at work, as a solar system`,
                title: `Orbit: watch the ${w("crew")} at work as a solar system, full screen` },
              onTrail && { label: trail ? "Leave the trail map" : "Trail map", icon: "trail", checked: !!trail, onClick: onTrail, says: "The plan, step by step",
                title: "Trail map: the plan step by step, and who's on each, full screen" },
              onConstellation && { label: constellation ? "Leave the constellation" : "Constellation", icon: "constellation", checked: !!constellation, onClick: onConstellation, says: "The memory, as a map of stars",
                title: `Constellation: every line the ${w("crew")} remembers as a star, to pin, forget or merge, full screen` },
              onStandup && { label: standup ? "Leave Standup" : "Standup", icon: "standup", checked: !!standup, onClick: onStandup, says: "The team's sprint, person by person",
                title: "Standup: run the daily standup from Jira, one person at a time, full screen" },
            ],
          ]} />
        <ToolMenu name="More" icon="more" velocity="more" waiting={barnstorm === "paused" || whiteout === "paused"}
          title={barnstorm === "paused" ? "More: Barnstorm is paused, and here to come back to"
            : whiteout === "paused" ? "More: Whiteout is paused, and here to come back to"
            : "More: the browser, focus, layout, light or dark, notifications, About, Promo, Barnstorm and Whiteout"}
          // Outpost is still in beta: said once, quietly, at the foot of the menu with About and Promo,
          // so the header keeps to what changes (the machine an outpost runs on, what needs you).
          foot={<><span className="beta-tag">Beta</span> Things may change or break</>} groups={[
          [
            // The browser: it opens on its stage beside the conversation (or /browser), and never by itself.
            onBrowser && { label: browserOut ? "Browser: in its own window" : browser ? "Close the browser" : "Browser", icon: "globe", checked: !!browser || !!browserOut, onClick: onBrowser,
              title: browserOut ? "In its own window. Click to bring it forward." : browser ? "Close the browser (Esc). Its tabs stay open." : "Browser: open it beside the conversation (/browser)" },
            onToggleFocus && { label: "Focus mode", icon: "focus", checked: !!focused, wide: true, onClick: onToggleFocus,
              title: focused ? "Leave focus: bring back the panels it closed" : "Focus: close the workspace, files, notes and terminal, leaving the conversation" },
            onOpenLayout && { label: "Arrange the layout", icon: "layout", wide: true, onClick: onOpenLayout, title: "Layout: arrange the page's zones and what each shows" },
            { label: "Light or dark", icon: "theme", onClick: toggleMode, title: "Switch between the light and dark theme" },
            canNotify() && { label: "Notifications", icon: "bell", checked: notificationsOn(), quiet: true, onClick: () => void toggleNotifications(),
              title: Notification.permission === "denied" ? "Notifications are blocked for this page in your browser's settings"
                : notificationsOn() ? `On: you're pinged when the ${w("camp")} needs a decision. Click to turn off.` : `Get pinged when the ${w("camp")} needs a decision` },
          ],
          // The ways out of this page (the star chart is in the status menu): About, the tour (docs/index.html, served at /splash); Promo, the public landing page
          // (docs/landing.html, at outpostmae.app); and Parts, the design system's own site (docs/parts.html, served at /parts). Each in its own tab so nothing here is interrupted.
          [
            { label: "About", icon: "book", href: "/splash", newTab: true, says: "A one-page tour, in a new tab", title: "About Outpost: a one-page tour (opens in a new tab)" },
            { label: "Promo", icon: "spark", href: PROMO, newTab: true, says: "The landing page, in a new tab", title: "Promo: Outpost's landing page at outpostmae.app (opens in a new tab)" },
            { label: "Parts", icon: "layers", href: "/parts", newTab: true, says: "The design system, in a new tab", title: "The Parts Catalog: every part of this page, running, with its notes (opens in a new tab)" },
          ],
          [
            onBarnstorm && { label: barnstorm === "on" ? "Pause Barnstorm" : barnstorm === "paused" ? "Resume Barnstorm" : "Barnstorm", icon: "plane", checked: barnstorm === "on", wide: true, onClick: onBarnstorm,
              says: barnstorm === "on" ? "Stop where it is, to carry on later" : barnstorm === "paused" ? "Carry on from where you paused" : "Fly a plane over the page",
              title: barnstorm === "on" ? "Pause: stop the game where it is and get the page back, to carry on later"
                : barnstorm === "paused" ? "Resume: carry on with the game from where you paused it"
                : "Barnstorm: fly a plane over the page and shoot it to bits (it all comes back)" },
            onWhiteout && { label: whiteout === "on" ? "Pause Whiteout" : whiteout === "paused" ? "Resume Whiteout" : "Whiteout", icon: "snowflake", checked: whiteout === "on", wide: true, onClick: onWhiteout,
              says: whiteout === "on" ? "Stop where it is, to carry on later" : whiteout === "paused" ? "Carry on from where you paused" : "Ski down the page under a haze of snow",
              title: whiteout === "on" ? "Pause: stop the run where it is and get the page back, to carry on later"
                : whiteout === "paused" ? "Resume: carry on with the run from where you paused it"
                : "Whiteout: a haze of snow comes down over the page, and you ski down it dodging trees and rocks" },
          ],
        ]} />
        {onOpenSettings && <Button {...hook("settings")} variant="quiet" icon="gear" title="Settings" aria-label="Settings" onClick={() => onOpenSettings()} />}
      </>}>
      {chips}
      {/* Winter's drift along the bottom: Clear and Melt, only while there is one. */}
      <GroundControls />
      {/* Whatever is being read aloud, wherever it was started: its controls sit here, just before the status, while it reads. */}
      <ReadingPlayer />
      {/* Velocity's button, while Velocity is on, just before the status: its bar hangs from it (velocity/Velocity.tsx). */}
      <VelocitySpot />
    </TopBar>
  );
});
