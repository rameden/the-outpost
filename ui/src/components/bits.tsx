// Small pieces used across the panels.

import { useState, type ReactNode } from "react";

// One set of line icons, so the chrome doesn't mix emoji and odd glyphs. Decorative: the
// button around it carries the label.
const ICONS = {
  plus: "M12 5v14M5 12h14",
  record: "M12 6a6 6 0 100 12 6 6 0 000-12zM12 10.500a1.500 1.500 0 100 3 1.500 1.500 0 000-3z", // record a bug report (the browser)
  star: "M12 3.500l2.650 5.350 5.850.850-4.250 4.150 1 5.850L12 16.950 6.750 19.700l1-5.850L3.500 9.700l5.850-.850z", // a bookmark (the browser's star)
  folder: "M3 7.5h6.5l2 2H21v9.5H3z",
  search: "M11 4.5a6.500 6.500 0 100 13 6.500 6.500 0 000-13zM16 16l4.500 4.500",
  list: "M4 7h16M4 12h16M4 17h10",
  bell: "M6 16.500V11a6 6 0 0112 0v5.500l1.500 1.500h-15zM10 21h4",
  bellOff: "M6 16.500V11a6 6 0 019.500-4.900M18 11v5.500l1.500 1.500H8M10 21h4M4 4l16 16",
  terminal: "M5 8l4 4-4 4M12 16h7",
  lock: "M7.500 11V8a4.500 4.500 0 019 0v3M5.500 11h13v9h-13z",
  unlock: "M7.500 11V8a4.500 4.500 0 018.600-1.800M5.500 11h13v9h-13z",
  sun: "M12 8.500a3.500 3.500 0 100 7 3.500 3.500 0 000-7zM12 3v2M12 19v2M3 12h2M19 12h2M5.600 5.600L7 7M17 17l1.400 1.400M5.600 18.400L7 17M17 7l1.400-1.400", // light mode
  moon: "M19.500 14.500A8 8 0 019.500 4.500a8 8 0 1010 10z", // dark mode
  theme: "M12 3.500a8.500 8.500 0 100 17 8.500 8.500 0 000-17zM12 3.500v17M12 7.500a4.500 4.500 0 010 9",
  gear: "M4 7h9M17 7h3M4 17h3M11 17h9M15 4.500v5M9 14.500v5", // sliders: a cog at this size reads as a sun, next to the theme switch
  up: "M7 11v9H4v-9zM7 11l4-7c1.700 0 2.500 1.200 2.200 2.800L12.600 10H18c1.300 0 2.200 1.200 1.900 2.500l-1.400 6c-.200.900-1 1.500-1.900 1.500H7",
  down: "M7 13V4H4v9zM7 13l4 7c1.700 0 2.500-1.200 2.200-2.800L12.600 14H18c1.300 0 2.200-1.200 1.900-2.500l-1.400-6C18.300 4.600 17.500 4 16.600 4H7",
  branch: "M7 4.500v15M7 8a2 2 0 100-4 2 2 0 000 4zM7 20a2 2 0 100-4 2 2 0 000 4zM17 9a2 2 0 100-4 2 2 0 000 4zM17 9c0 4-4 4.500-10 6",
  x: "M6 6l12 12M18 6L6 18",
  stop: "M7.500 7.500h9v9h-9z",
  play: "M8 5.500v13l10.500-6.500z",
  pause: "M8.500 5.500v13M15.500 5.500v13",
  back: "M17.500 6.500l-8 5.500 8 5.500zM6.500 6.500v11",
  forward: "M6.500 6.500l8 5.500-8 5.500zM17.500 6.500v11",
  speaker: "M4 9.500h3.500l4.500-4v13l-4.500-4H4zM15.500 9.500a3.500 3.500 0 010 5M18 7a7 7 0 010 10",
  check: "M5 12.500l4.500 4.500L19 7.500",
  checklist: "M4 5h5v5H4zM5.500 7.500l1 1 2-2M12 7.500h8M4 14h5v5H4zM12 16.500h8",
  chevron: "M7 10l5 5 5-5",
  chevronRight: "M10 7l5 5-5 5",
  chevronLeft: "M14 7l-5 5 5 5",
  chevronUp: "M7 14l5-5 5 5",
  users: "M9 11a3.500 3.500 0 100-7 3.500 3.500 0 000 7zM2.500 20c.500-3.500 3-5.500 6.500-5.500s6 2 6.500 5.500M16 4.500a3.500 3.500 0 010 6.500M18.500 14.800c1.800.800 2.800 2.600 3 5.200",
  shield: "M12 3l7.500 2.800v5.700c0 4.500-3 8-7.500 9.500-4.500-1.500-7.500-5-7.500-9.500V5.800zM9 12l2.200 2.200L15.200 10",
  gauge: "M4 17a8 8 0 1116 0M12 17l4-5",
  phone: "M8 3h8a1 1 0 011 1v16a1 1 0 01-1 1H8a1 1 0 01-1-1V4a1 1 0 011-1zM11 18h2",
  chart: "M4 20V4M4 20h16M8 16v-5M12 16V8M16 16v-3",
  calendar: "M5 5.500h14a1 1 0 011 1V19a1 1 0 01-1 1H5a1 1 0 01-1-1V6.500a1 1 0 011-1zM4 10h16M8.500 3.500v4M15.500 3.500v4",
  clock: "M12 3.500a8.500 8.500 0 100 17 8.500 8.500 0 000-17zM12 7.500V12l3 2",
  inbox: "M3.500 13l2.500-8h12l2.500 8v6h-17zM3.500 13h5l1 2.500h5l1-2.500h5",
  bookmark: "M7 3.500h10v17l-5-3.500-5 3.500z",
  book: "M4 5c2.500-1 5.500-1 8 .500 2.500-1.500 5.500-1.500 8-.500v14c-2.500-1-5.500-1-8 .500-2.500-1.500-5.500-1.500-8-.500zM12 5.500v14",
  spark: "M12 3.500l2 6 6 2.500-6 2.500-2 6-2-6-6-2.500 6-2.500z",
  plug: "M9 3v5M15 3v5M6.500 8h11v3.500a5.500 5.500 0 01-11 0zM12 17v4",
  server: "M4.500 4.500h15v6h-15zM4.500 13.500h15v6h-15zM8 7.500h.01M8 16.500h.01", // a machine: the one an outpost runs on
  pin: "M9 3.500h6l-1 6 3 3.500H7l3-3.500zM12 13v7.500",
  code: "M8.500 7.500L4 12l4.500 4.500M15.500 7.500L20 12l-4.500 4.500M13.500 5.500l-3 13", // </>: the browser's developer tools
  link: "M10 14a4 4 0 005.700 0l3-3a4 4 0 00-5.700-5.700l-1 1M14 10a4 4 0 00-5.700 0l-3 3a4 4 0 005.700 5.700l1-1",
  file: "M7 3.500h7l4 4v13H7zM14 3.500v4h4",
  camera: "M4 8h3.500l1.500-2.500h6L16.500 8H20v11H4zM12 10a3 3 0 100 6 3 3 0 000-6z", // a screenshot
  image: "M4 5h16v14H4zM4 16l4.500-4.500 3.500 3.500 3-3 5 5M9 9.500a1 1 0 100-2 1 1 0 000 2z",
  reply: "M9 7l-5 5 5 5M4 12h10a6 6 0 016 6v1",
  panelRight: "M4 5h16v14H4zM14.500 5v14",
  layout: "M4 5h16v14H4zM4 10h16M10 10v9",
  focus: "M4 9V5h4M20 9V5h-4M4 15v4h4M20 15v4h-4M9.500 9.500h5v5h-5z",
  expand: "M14 4h6v6M20 4l-6.500 6.500M10 20H4v-6M4 20l6.500-6.500", // open in a window of its own (the files view)
  refresh: "M19.500 12a7.500 7.500 0 11-2.200-5.300M19.500 4v3.500H16",
  shuffle: "M17 4l3 3-3 3M4 17h4.5l7-10H20M17 14l3 3-3 3M4 7h4.5l2.1 3M13.4 14l2.1 3H20", // randomize order
  diff: "M12 4v8M8 8h8M8 18h8", // a plus over a minus: what changed
  filter: "M4 7h16M7 12h10M10 17h4",
  plane: "M12 3.500v16M3.500 14l8.500-4.500 8.500 4.500M8.500 20.500l3.500-2 3.500 2", // seen from above, nose up
  snowflake: "M12 3v18M4.200 7.500l15.600 9M4.200 16.500l15.600-9M14.4 3.9L12 6L9.6 3.9M20.2 10L17.2 9L17.8 5.9M17.8 18.1L17.2 15L20.2 14M9.6 20.1L12 18L14.4 20.1M3.8 14L6.8 15L6.2 18.1M6.2 5.9L6.8 9L3.8 10", // six arms, each with a fork: Whiteout
  note: "M5 3.500h14v11l-5.500 6H5zM13.500 20.500v-6H19M8.500 8h7M8.500 12h4", // a sheet with its corner folded
  eye: "M2.500 12s3.500-6.500 9.500-6.500 9.500 6.500 9.500 6.500-3.500 6.500-9.500 6.500S2.500 12 2.500 12zM12 14.500a2.500 2.500 0 100-5 2.500 2.500 0 000 5z",
  copy: "M9 9h10.500v11.500H9zM5 15V4h10",
  trash: "M5 7h14M10 7V4h4v3M7 7l1 13.500h8L17 7M10.500 11v6M13.500 11v6",
  more: "M5 11a1 1 0 100 2 1 1 0 000-2zM12 11a1 1 0 100 2 1 1 0 000-2zM19 11a1 1 0 100 2 1 1 0 000-2z", // three dots: more
  orbit: "M12 8.500a3.500 3.500 0 100 7 3.500 3.500 0 000-7zM8.600 13.100c-3.400 1.300-5.700 2.700-5.400 3.600.400 1.100 4.600.500 9.500-1.300s8.500-4.100 8.100-5.200c-.300-.900-3-.700-6.500.300", // a planet with its ring
  trail: "M6 14a2 2 0 100 4 2 2 0 000-4zM18 4a2 2 0 100 4 2 2 0 000-4zM8 16h6.500a2.500 2.500 0 000-5h-5a2.500 2.500 0 010-5H16", // two waypoints and the path between them
  views: "M4 5.500h16v13H4zM4 10h16M9.500 10v8.500", // a window with panes: the Views menu
  layers: "M12 4l8 4-8 4-8-4zM4 12l8 4 8-4M4 16l8 4 8-4", // stacked sheets: Memory
  constellation: "M6 15.500a1.500 1.500 0 110 3 1.500 1.500 0 010-3zM10 8.500a1.500 1.500 0 110 3 1.500 1.500 0 010-3zM15 12.500a1.500 1.500 0 110 3 1.500 1.500 0 010-3zM18 4.500a1.500 1.500 0 110 3 1.500 1.500 0 010-3zM7 15.500l2.200-4M11.300 11l2.500 2M15.800 12.800l1.600-4.800", // stars joined by lines: the memory map
  standup: "M4 13a2 2 0 104 0 2 2 0 10-4 0M9.500 9.500a2.500 2.500 0 105 0 2.500 2.500 0 10-5 0M16 13a2 2 0 104 0 2 2 0 10-4 0M7.800 11.900L9.800 10.700M14.200 10.700L16.200 11.900M4 19h16", // three stops on a route: Standup
  activity: "M3 12h4l3-7 4 14 3-7h4", // a pulse: what the camp has been doing
  cpu: "M8 8h8v8H8zM10 4v4M14 4v4M10 16v4M14 16v4M4 10h4M4 14h4M16 10h4M16 14h4", // a chip: Models
  bolt: "M13 3L5 13.500h6L10 21l8-10.500h-6z", // done without being asked
  flag: "M6 20V4M6 5h11l-2.500 4 2.500 4H6", // start a ticket
  trend: "M4 17l5-5 4 4 7-8M15 8h5v5", // Stats: how it's going
  map: "M4 6l5-2 6 2 5-2v14l-5 2-6-2-5 2zM9 4v14M15 6v14", // the star chart of outposts
  hub: "M12 10.500a1.500 1.500 0 110 3 1.500 1.500 0 010-3zM5 5.500a1.500 1.500 0 110 3 1.500 1.500 0 010-3zM19 5.500a1.500 1.500 0 110 3 1.500 1.500 0 010-3zM12 18.500a1.500 1.500 0 110 3 1.500 1.500 0 010-3zM6.200 8l4.600 3M17.800 8l-4.600 3M12 13.500v5",
  at: "M15.500 12a3.500 3.500 0 11-7 0 3.500 3.500 0 017 0zM15.500 8.500V13c0 1.400 1 2.500 2.300 2.500S20 14.400 20 12.500V12a8 8 0 10-3.200 6.400",
  globe: "M12 3.500a8.500 8.500 0 110 17 8.500 8.500 0 010-17zM3.500 12h17M12 3.500c2.300 2.300 3.400 5.100 3.400 8.500s-1.100 6.200-3.400 8.500M12 3.500c-2.300 2.300-3.400 5.100-3.400 8.500s1.100 6.200 3.400 8.500", // a globe: the browser
} as const;
export type IconName = keyof typeof ICONS;
export function Icon({ name }: { name: IconName }) {
  return (
    <svg className="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={ICONS[name]} />
    </svg>
  );
}

// "Nothing here yet", with a title and a line of explanation.
export function Empty({ title, children }: { title: string; children: ReactNode }) {
  return <div className="empty"><b>{title}</b>{children}</div>;
}

// Two lines of text that open up when clicked.
export function Clamp({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(false);
  return <div className={open ? "clamp open" : "clamp"} onClick={() => setOpen((v) => !v)}>{children}</div>;
}

// The top of a drawer (History, Files, the terminal): the same icon and name as the rail that
// opens it, and clicking the name, or any empty part of the header, closes it again. Controls in
// the header (tabs, buttons) keep their own clicks.
export function DrawerHead({ icon, label, hideLabel, hideTitle, onHide, className, children }: {
  icon: IconName; label: string; hideLabel: string; hideTitle: string; onHide?: () => void; className?: string; children?: ReactNode;
}) {
  const name = <><Icon name={icon} /><span>{label}</span></>;
  return (
    <header className={["pane-head", onHide && "closable", className].filter(Boolean).join(" ")}
      onClick={onHide && ((e) => { if (!(e.target as Element).closest("button, a, input, select, textarea, [role=tab]")) onHide(); })}>
      {onHide
        ? <button type="button" className="pane-label" aria-label={hideLabel} aria-expanded="true" title={hideTitle} onClick={onHide}>{name}</button>
        : <span className="pane-label">{name}</span>}
      {children}
    </header>
  );
}

// An open side drawer (History, Files): the rail that opened it stays on its outer edge, and
// clicking the rail (anywhere but its own buttons) closes the drawer again. tools: small buttons
// that sit on the rail, under the name. In a zone along the top or bottom the rail lies flat
// across the top instead (styles/notes.css).
export function Drawer({ icon, label, hideLabel, hideTitle, onHide, tools, children }: {
  icon: IconName; label: string; hideLabel: string; hideTitle: string; onHide: () => void; tools?: ReactNode; children: ReactNode;
}) {
  return (
    <div className="side-drawer">
      <div className="zone-rail open" onClick={(e) => { if (!(e.target as Element).closest("button, a, input")) onHide(); }}>
        <button type="button" className="rail-main" aria-label={hideLabel} aria-expanded="true" title={hideTitle} onClick={onHide}>
          <Icon name={icon} /><span>{label}</span>
        </button>
        {tools && <div className="rail-tools">{tools}</div>}
      </div>
      {children}
    </div>
  );
}
