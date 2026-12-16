// The Parts Catalog: every piece of the page is drawn from these parts.
// Written by scripts/parts-sync.ts from the design system "The Parts Catalog" (its components/src/index.tsx):
// change a part in the catalog, then run the script, so the two stay one design. Each part draws with the
// pc-* classes in styles/parts.css and the tokens in styles/tokens.css and palettes.css, so it follows
// data-theme and data-palette with no props. What the catalog doesn't have yet: notes/parts-catalog-plan.md.

import * as React from "react";
import { cx } from "../utils/format.ts";

// ---------------------------------------------------------------------------
// The app's 81 line icons, from ui/src/components/bits.tsx (24 grid, 1.8 stroke, round caps)
// ---------------------------------------------------------------------------

export const ICONS = {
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

/** The name of one of the app's icons. */
export type IconName = keyof typeof ICONS;

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------


/** The crew colours. Anything else draws in c-other. */
export type Crew = "quartermaster" | "scout" | "scribe" | "artificer" | "warden" | "wizard" | "other";

// ---------------------------------------------------------------------------
// PC-12 Icon
// ---------------------------------------------------------------------------

export interface IconProps {
  /** A name from the app's own set (bits.tsx). */
  name: IconName;
  /** 16 beside text, 20 when the icon stands alone. */
  size?: 16 | 20;
  className?: string;
}

/** One of the app's 81 line icons, drawn in currentColor. Decorative: label the button around it. */
export function Icon({ name, size = 16, className }: IconProps) {
  return (
    <svg className={cx("pc-icon", size === 20 && "pc-icon--20", className)} viewBox="0 0 24 24" aria-hidden="true">
      <path d={ICONS[name]} />
    </svg>
  );
}

/** Every icon name, in the app's order. */
export const iconNames = Object.keys(ICONS) as IconName[];

// ---------------------------------------------------------------------------
// Small marks shared by several parts
// ---------------------------------------------------------------------------

export interface CountProps {
  children: React.ReactNode;
  /** It waits on the person: set in accent-deep, bold. */
  needs?: boolean;
}

/** A small mono number after a name: tabs, nav rows, rails. */
export function Count({ children, needs }: CountProps) {
  return <span className={cx("pc-count", needs && "pc-count--needs")}>{children}</span>;
}

/** A key or chord, in mono, inside a button or a menu row. */
export function Kbd({ children }: { children: React.ReactNode }) {
  return <span className="pc-kbd">{children}</span>;
}

// ---------------------------------------------------------------------------
// PC-01 Button
// ---------------------------------------------------------------------------

export interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  /** outline (default), primary (the one filled button per view), quiet, or danger (outlined red). */
  variant?: "outline" | "primary" | "quiet" | "danger";
  small?: boolean;
  /** An icon before the words. With no children the button is square: give it an aria-label. */
  icon?: IconName;
  /** A key shown at the end, such as ⌘↵. */
  kbd?: string;
}

/** The one button: outlined by default, filled amber at most once per view, quiet for Cancel, red outline for Stop. */
export const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  { variant = "outline", small, icon, kbd, className, children, type = "button", ...rest }, ref) {
  const iconOnly = icon && (children === undefined || children === null);
  return (
    <button {...rest} ref={ref} type={type} className={cx("pc-btn",
      variant !== "outline" && "pc-btn--" + variant, small && "pc-btn--small", iconOnly && "pc-btn--icon", className)}>
      {icon && <Icon name={icon} />}
      {children}
      {kbd && <Kbd>{kbd}</Kbd>}
    </button>
  );
});

export interface SplitButtonProps {
  children: React.ReactNode;
  variant?: "outline" | "primary";
  onClick?: () => void;
  /** Opens the menu of other ways to do it. */
  onMore?: () => void;
  moreLabel?: string;
}

/** A button and a narrow arrow beside it for other ways to do the same thing. */
export function SplitButton({ children, variant = "outline", onClick, onMore, moreLabel = "More options" }: SplitButtonProps) {
  return (
    <span className="pc-split">
      <Button variant={variant} onClick={onClick}>{children}</Button>
      <Button variant={variant} onClick={onMore} aria-label={moreLabel} aria-haspopup="menu">{"▾"}</Button>
    </span>
  );
}

// ---------------------------------------------------------------------------
// PC-02 Field
// ---------------------------------------------------------------------------

export interface FieldProps {
  /** A mono capital label above the box. */
  label: React.ReactNode;
  /** One line under the box; turns bad with `error`. */
  hint?: React.ReactNode;
  error?: boolean;
  /** The value can be read and copied but not changed here: say why in `hint`. Give the Input `readOnly` too. */
  readOnly?: boolean;
  className?: string;
  style?: React.CSSProperties;
  /** One Input, Select or TextArea. */
  children: React.ReactNode;
}

/** A label, one box to type in or pick from, and a hint. The box always has a field-coloured edge, unless it is read-only. */
export function Field({ label, hint, error, readOnly, className, style, children }: FieldProps) {
  return (
    <label className={cx("pc-field", error && "pc-field--bad", readOnly && "pc-field--ro", className)} style={style}>
      <span className="pc-field__top"><span className="pc-label">{label}</span>{readOnly && <span className="pc-ro"><Icon name="lock" />Read only</span>}</span>
      {children}
      {hint && <span className="pc-hint">{hint}</span>}
    </label>
  );
}

export const Input = React.forwardRef<HTMLInputElement, React.InputHTMLAttributes<HTMLInputElement>>(
  function Input({ className, ...rest }, ref) { return <input {...rest} ref={ref} className={cx("pc-input", className)} />; });

export const Select = React.forwardRef<HTMLSelectElement, React.SelectHTMLAttributes<HTMLSelectElement>>(
  function Select({ className, ...rest }, ref) { return <select {...rest} ref={ref} className={cx("pc-input", className)} />; });

export const TextArea = React.forwardRef<HTMLTextAreaElement, React.TextareaHTMLAttributes<HTMLTextAreaElement>>(
  function TextArea({ className, ...rest }, ref) { return <textarea {...rest} ref={ref} className={cx("pc-input", className)} />; });

// ---------------------------------------------------------------------------
// PC-03 Toggle
// ---------------------------------------------------------------------------

export interface ToggleProps extends Omit<React.InputHTMLAttributes<HTMLInputElement>, "type"> {
  /** check (default), radio, or switch for a setting that takes effect at once. */
  kind?: "check" | "radio" | "switch";
  label: React.ReactNode;
}

/** A square check, a radio or a switch, with its words beside it. The whole row is the target. */
export function Toggle({ kind = "check", label, className, ...rest }: ToggleProps) {
  const type = kind === "radio" ? "radio" : "checkbox";
  return (
    <label className={cx("pc-toggle", kind === "switch" && "pc-switch", className)}>
      <input {...rest} type={type} className={kind === "switch" ? undefined : "pc-check"} /> {label}
    </label>
  );
}

export interface SegmentedProps<T extends string = string> {
  /** What the group sets, for screen readers. */
  label: string;
  options: Array<{ value: T; label: React.ReactNode }>;
  value: T;
  onChange: (value: T) => void;
}

/** Two to four buttons that pick one way to show something; the chosen one gets the 2px accent line. */
export function Segmented<T extends string = string>({ label, options, value, onChange }: SegmentedProps<T>) {
  return (
    <span className="pc-seg" role="group" aria-label={label}>
      {options.map(o => (
        <button key={o.value} type="button" aria-pressed={o.value === value} onClick={() => onChange(o.value)}>{o.label}</button>
      ))}
    </span>
  );
}

// ---------------------------------------------------------------------------
// PC-04 Stamp
// ---------------------------------------------------------------------------

export interface StampProps {
  /** idle (default), run, wait (needs the person, filled), done or fail. */
  tone?: "idle" | "run" | "wait" | "done" | "fail";
  /** One or two words: the stamp never stands as a colour alone. */
  children: React.ReactNode;
  /** Press it down as it appears, for the moment a state changes (120ms, none with reduced motion). */
  land?: boolean;
}

/** A word and a glyph in an outlined mono box that says where a piece of work stands. */
export function Stamp({ tone = "idle", children, land }: StampProps) {
  return <span className={cx("pc-stamp", tone !== "idle" && "pc-stamp--" + tone, land && "pc-stamp--land")}>{children}</span>;
}

// ---------------------------------------------------------------------------
// PC-05 Crew tag
// ---------------------------------------------------------------------------

export interface CrewTagProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  crew: Crew;
  /** What they're doing, in mono: idle, planning, step 02. */
  meta?: React.ReactNode;
  /** The member whose page is open. */
  current?: boolean;
  /** The member's own picture or icon, drawn in place of the colour swatch. */
  mark?: React.ReactNode;
  children: React.ReactNode;
}

/** A crew member's swatch (or own mark), name and what they're doing, as a button that opens their page. */
export function CrewTag({ crew, meta, current, mark, className, children, ...rest }: CrewTagProps) {
  return (
    <button type="button" {...rest} className={cx("pc-crew", mark != null && "pc-crew--mark", className)} data-crew={crew} aria-current={current || undefined}>
      {mark != null && <span className="pc-crew__mark" aria-hidden="true">{mark}</span>}{children}{meta !== undefined && <> <span className="pc-meta">{meta}</span></>}
    </button>
  );
}

/** A crew member's 8px square and name in mono, for the right edge of a step. */
export function Who({ crew, children }: { crew: Crew; children: React.ReactNode }) {
  return <span className="pc-who" data-crew={crew}>{children}</span>;
}

// ---------------------------------------------------------------------------
// PC-06 Plate
// ---------------------------------------------------------------------------

export interface PlateProps {
  /** The plate's number in mono: EXP-014, PLAN 01. */
  no?: React.ReactNode;
  title: React.ReactNode;
  /** A Stamp at the right of the head. */
  stamp?: React.ReactNode;
  /** wait draws the accent edge for work that needs the person; quiet drops the edge. */
  tone?: "wait" | "quiet";
  /** Actions and meta under a hairline. */
  foot?: React.ReactNode;
  className?: string;
  /** Wrap prose in PlateBody; lists such as a WorkOrder's steps go in as they are. */
  children?: React.ReactNode;
}

/** A numbered sheet for one finding, plan or report: head, body, foot. */
export function Plate({ no, title, stamp, tone, foot, className, children }: PlateProps) {
  return (
    <section className={cx("pc-plate", tone && "pc-plate--" + tone, className)}>
      <header className="pc-plate__head">
        {no !== undefined && <span className="pc-no">{no}</span>}
        <h3 className="pc-plate__title">{title}</h3>
        {stamp}
      </header>
      {children}
      {foot && <footer className="pc-plate__foot">{foot}</footer>}
    </section>
  );
}

/** A plate's prose, in the read style. */
export function PlateBody({ children }: { children: React.ReactNode }) {
  return <div className="pc-plate__body read">{children}</div>;
}

// ---------------------------------------------------------------------------
// PC-07 Work order
// ---------------------------------------------------------------------------

export interface WorkOrderStep {
  /** The verb, in bold: Survey, Write, Check. */
  action: string;
  /** The rest of the sentence. */
  text: React.ReactNode;
  crew: Crew;
  /** The member's name as the pack calls them. */
  who: React.ReactNode;
  /** The revision that added or changed this step: a delta with its letter at the right. */
  rev?: string;
  /** Taken out in this revision: struck through, kept in place so the change can be read. */
  struck?: boolean;
  /** Can't start yet: its number sits in a hatched cell. */
  blocked?: boolean;
}

export interface WorkOrderProps {
  no?: React.ReactNode;
  title: React.ReactNode;
  stamp?: React.ReactNode;
  steps: WorkOrderStep[];
  /** The approve buttons and the change box. */
  foot?: React.ReactNode;
  /** Draw the accent edge: the plan waits on the person. */
  waiting?: boolean;
  /** The plan's revision letter: A for the first, B after the first change. Shown as REV B in the head. */
  rev?: string;
  /** What changed in this revision, in one sentence, on a line under the head. */
  changes?: React.ReactNode;
}

/** A revision mark: a delta and a letter, the way a drawing marks what changed. */
export function RevMark({ rev }: { rev: string }) {
  return <span className="pc-delta" title={"Changed in revision " + rev}><span aria-hidden="true">{"\u25B3"}</span>{rev}<span className="pc-sr"> (revision {rev})</span></span>;
}

/** A plan as a numbered parts list: one row per step, the verb in bold, who does it on the right. Revisions are lettered. */
export function WorkOrder({ no, title, stamp, steps, foot, waiting = true, rev, changes }: WorkOrderProps) {
  let n = 0;
  const head = rev ? <span className="pc-rowline" style={{ gap: 8 }}><span className="pc-rev">Rev {rev}</span>{stamp}</span> : stamp;
  return (
    <Plate no={no} title={title} stamp={head} tone={waiting ? "wait" : undefined} foot={foot}>
      {changes && <p className="pc-revnote"><RevMark rev={rev ?? "B"} /> {changes}</p>}
      <ol className="pc-steps">
        {steps.map((s, i) => (
          <li className={cx("pc-step", s.struck && "pc-step--struck", s.blocked && "pc-step--blocked")} key={i}>
            <span className={cx("pc-no", s.blocked && "pc-hatch")}><span>{s.struck ? "\u2013\u2013" : String(++n).padStart(2, "0")}</span></span>
            <span>{s.struck && <span className="pc-sr">Taken out: </span>}<b>{s.action}</b> {s.text}{s.blocked && <span className="pc-sr"> (can't start yet)</span>}</span>
            <span className="pc-step__end">{s.rev && <RevMark rev={s.rev} />}<Who crew={s.crew}>{s.who}</Who></span>
          </li>
        ))}
      </ol>
    </Plate>
  );
}

// ---------------------------------------------------------------------------
// PC-08 Log entry
// ---------------------------------------------------------------------------

export interface LogEntryProps {
  /** You, or a crew member's name. */
  who: React.ReactNode;
  /** Colours the name with the member's ink colour. Leave out for the person. */
  crew?: Crew;
  /** The person's own request: YOU in mono, the body at 500. */
  you?: boolean;
  /** The time, and the step for crew work: step 01 · 9:58 PM. */
  when: React.ReactNode;
  /** What was said: a sentence, or paragraphs, lists, code and tables, spaced as in Prose. */
  children: React.ReactNode;
  /** Folded detail under the body: "1 other step". */
  fold?: React.ReactNode;
  /** A line under the body: a Stamp and meta. */
  after?: React.ReactNode;
}

/** One ruled row of the conversation: who and when on the left, what was said on the right. */
export function LogEntry({ who, crew, you, when, children, fold, after }: LogEntryProps) {
  const body = <div className="pc-entry__body pc-prose">{children}</div>;
  return (
    <article className={cx("pc-entry", you && "pc-entry--you")}>
      <div className="pc-entry__who"><b data-crew={crew}>{you ? "You" : who}</b><span className="pc-meta">{when}</span></div>
      {fold || after ? (
        <div>
          {body}
          {fold && <div className="pc-fold">{fold}</div>}
          {after && <div className="pc-rowline" style={{ marginTop: 6 }}>{after}</div>}
        </div>
      ) : body}
    </article>
  );
}

/** The column of log entries. */
export function Log({ children }: { children: React.ReactNode }) {
  return <div className="pc-log">{children}</div>;
}

// ---------------------------------------------------------------------------
// PC-09 Spec table
// ---------------------------------------------------------------------------

export interface SpecTableColumn<Row> {
  key: keyof Row & string;
  label: React.ReactNode;
  /** Right-aligned, tabular figures. */
  num?: boolean;
  /** The column head becomes a button that sorts by it. */
  sortable?: boolean;
  /** What to sort by when the cell isn't plain text or a number: a date, a size in bytes. */
  sortValue?: (row: Row) => string | number;
}

export type SortDir = "ascending" | "descending";

export interface SpecTableProps<Row extends Record<string, React.ReactNode>> {
  columns: Array<SpecTableColumn<Row>>;
  rows: Row[];
  caption?: React.ReactNode;
  /** The column it opens sorted by, if any. */
  defaultSort?: { key: keyof Row & string; dir: SortDir };
}

function plain(v: React.ReactNode, num?: boolean): string | number {
  if (typeof v === "number") return v;
  const t = typeof v === "string" ? v : "";
  if (num) { const n = Number(t.replace(/[^0-9.-]/g, "")); return isNaN(n) ? 0 : n; }
  return t.toLowerCase();
}

/** A ruled table with mono column labels and right-aligned numbers. A sortable column's head is a button: press it to sort, again to reverse. */
export function SpecTable<Row extends Record<string, React.ReactNode>>({ columns, rows, caption, defaultSort }: SpecTableProps<Row>) {
  const [sort, setSort] = React.useState(defaultSort);
  const sorted = React.useMemo(() => {
    if (!sort) return rows;
    const col = columns.find(c => c.key === sort.key);
    if (!col) return rows;
    const val = (r: Row) => col.sortValue ? col.sortValue(r) : plain(r[col.key], col.num);
    const out = rows.slice().sort((a, b) => { const x = val(a), y = val(b); return x < y ? -1 : x > y ? 1 : 0; });
    return sort.dir === "descending" ? out.reverse() : out;
  }, [rows, columns, sort]);
  const press = (key: keyof Row & string) => setSort(s => s && s.key === key ? { key, dir: s.dir === "ascending" ? "descending" : "ascending" } : { key, dir: "ascending" });
  return (
    <table className="pc-table">
      {caption && <caption>{caption}</caption>}
      <thead><tr>{columns.map(c => {
        const on = sort?.key === c.key;
        return (
          <th key={c.key} className={c.num ? "num" : undefined} aria-sort={c.sortable ? (on ? sort!.dir : "none") : undefined}>
            {c.sortable ? (
              <button type="button" className="pc-sort" data-on={on || undefined} onClick={() => press(c.key)}>
                {c.label}<span className="pc-sort__mark" aria-hidden="true">{on ? (sort!.dir === "ascending" ? "\u25B2" : "\u25BC") : "\u25B4\u25BE"}</span>
              </button>
            ) : c.label}
          </th>
        );
      })}</tr></thead>
      <tbody>
        {sorted.map((r, i) => (
          <tr key={i}>{columns.map(c => <td key={c.key} className={c.num ? "num" : undefined}>{r[c.key]}</td>)}</tr>
        ))}
      </tbody>
    </table>
  );
}

// ---------------------------------------------------------------------------
// PC-10 Tabs
// ---------------------------------------------------------------------------

export interface TabItem {
  id: string;
  label: React.ReactNode;
  count?: number;
  /** The count waits on the person. */
  needs?: boolean;
}

export interface TabsProps {
  tabs: TabItem[];
  value: string;
  onChange: (id: string) => void;
  label?: string;
}

/** Words on the page's colour with a 2px accent line under the open one. Arrow keys move between them; Home and End go to the first and last. */
export function Tabs({ tabs, value, onChange, label }: TabsProps) {
  const onKey = (ev: React.KeyboardEvent) => {
    const i = tabs.findIndex(t => t.id === value);
    const step = ev.key === "ArrowRight" ? 1 : ev.key === "ArrowLeft" ? -1 : 0;
    const jump = ev.key === "Home" ? 0 : ev.key === "End" ? tabs.length - 1 : -1;
    if (!step && jump < 0) return;
    ev.preventDefault();
    const next = jump >= 0 ? tabs[jump] : tabs[(i + step + tabs.length) % tabs.length];
    onChange(next.id);
    (ev.currentTarget.querySelector(`[data-tab="${next.id}"]`) as HTMLElement | null)?.focus();
  };
  return (
    <div className="pc-tabs" role="tablist" aria-label={label} onKeyDown={onKey}>
      {tabs.map(t => (
        <button key={t.id} type="button" className="pc-tab" role="tab" data-tab={t.id}
          aria-selected={t.id === value} tabIndex={t.id === value ? 0 : -1} onClick={() => onChange(t.id)}>
          {t.label}{t.count !== undefined && <> <Count needs={t.needs}>{t.count}</Count></>}
        </button>
      ))}
    </div>
  );
}

// ---------------------------------------------------------------------------
// PC-11 Composer
// ---------------------------------------------------------------------------

export interface ComposerProps {
  placeholder?: string;
  /** Controlled text; leave out to let the composer keep its own. */
  value?: string;
  onChange?: (text: string) => void;
  /** Called with the text on Send or ⌘↵ / Ctrl↵. Send waits until there is something to send. */
  onSend?: (text: string) => void;
  /** Shows the + button. */
  onAttach?: () => void;
  /** AttachmentChips, shown in a row above the text. */
  attachments?: React.ReactNode;
  /** Mono words between the buttons: model, when it starts, who reads it. */
  meta?: React.ReactNode;
  sendLabel?: string;
  /** The crew is out: Send gives way to an outlined red Stop. */
  running?: boolean;
  onStop?: () => void;
  /** The box's name for screen readers. Default "Message". */
  label?: string;
  /** Tallest the box grows before it scrolls, in px. Default 240. */
  maxHeight?: number;
  /** Crew to offer after @. Giving this or commands swaps the plain box for a RichInput (value and onChange then only report). */
  mentions?: Suggestion[];
  /** Commands to offer after / at the start of a line. */
  commands?: Suggestion[];
  /** With a RichInput: called with the text and the tokens on Send. */
  onSendRich?: (value: RichValue) => void;
  /** With a RichInput: words to start with. */
  defaultText?: string;
  /** With a RichInput: focus it at the end of its words on mount. */
  autoFocus?: boolean;
}

/** The message box: a ruled box that grows with the text, takes a 2px accent edge on focus, and has Send or Stop at its foot. Give it mentions or commands and it becomes the app's contentEditable box, with @ and / suggestions at the caret. */
export function Composer({ placeholder, value, onChange, onSend, onAttach, attachments, meta, sendLabel = "Send",
  running, onStop, label = "Message", maxHeight = 240, mentions, commands, onSendRich, defaultText, autoFocus }: ComposerProps) {
  const [own, setOwn] = React.useState(defaultText ?? "");
  const box = React.useRef<HTMLTextAreaElement>(null);
  const rich = React.useRef<RichInputHandle>(null);
  const isRich = !!(mentions || commands);
  const text = isRich ? own : value ?? own;
  const set = (t: string) => { if (value === undefined || isRich) setOwn(t); onChange?.(t); };
  const empty = !text.trim();
  const send = () => {
    if (empty) return;
    if (isRich) { const v = rich.current?.value() ?? { text, tokens: [] }; onSend?.(v.text); onSendRich?.(v); rich.current?.clear(); return; }
    onSend?.(text); if (value === undefined) setOwn("");
  };
  React.useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = Math.min(el.scrollHeight, maxHeight) + "px";
    el.style.overflowY = el.scrollHeight > maxHeight ? "auto" : "hidden";
  }, [text, maxHeight]);
  return (
    <div className="pc-composer">
      {attachments && <div className="pc-composer__chips">{attachments}</div>}
      {isRich
        ? <RichInput ref={rich} mentions={mentions} commands={commands} placeholder={placeholder} label={label} maxHeight={maxHeight}
            defaultValue={defaultText} autoFocus={autoFocus} onChange={v => set(v.text)} onSubmit={send} />
        : <textarea ref={box} rows={1} aria-label={label} placeholder={placeholder} value={text} onChange={e => set(e.target.value)}
            onKeyDown={e => { if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) { e.preventDefault(); send(); } }} />}
      <div className="pc-composer__foot">
        {onAttach && <Button variant="quiet" small icon="plus" aria-label="Attach" onClick={onAttach} />}
        {meta && <span className="pc-meta">{meta}</span>}
        {running
          ? <Button variant="danger" small icon="stop" onClick={onStop}>Stop</Button>
          : <Button variant="primary" small onClick={send} disabled={empty} kbd={"\u2318\u21B5"}>{sendLabel}</Button>}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// PC-14 Status
// ---------------------------------------------------------------------------

export interface StatusProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  /** camp (default, faint), out (good), busy (accent) or fault (bad, word and edge too). */
  state?: "camp" | "out" | "busy" | "fault";
  /** Always a word: the square alone says too little. */
  children: React.ReactNode;
}

/** The camp's state as a square and a mono word, opening a menu of what the crew is doing. */
export function Status({ state = "camp", className, children, ...rest }: StatusProps) {
  return (
    <button type="button" aria-haspopup="menu" {...rest} className={cx("pc-status", className)} data-state={state === "camp" ? undefined : state}>
      {children} <Icon name="chevron" />
    </button>
  );
}

// ---------------------------------------------------------------------------
// PC-13 Top bar
// ---------------------------------------------------------------------------

export interface TopBarProps {
  /** The camp's name, as a mono label after Outpost. */
  place: React.ReactNode;
  /** The mark for the current theme (the on-light or on-dark file). */
  logoSrc?: string;
  /** How many decisions wait on the person. 0 or none hides the button. */
  decisions?: number;
  onDecisions?: () => void;
  /** A Status. */
  status?: React.ReactNode;
  /** Quiet icon buttons on the right. */
  tools?: React.ReactNode;
  /** The app's own logo in place of the mark, "Outpost" and the place: a link home, a machine tag. */
  brand?: React.ReactNode;
  /** Chips after the decisions button: a pause, a lost connection, a new version. */
  children?: React.ReactNode;
}

/** The strip across the top: the mark and camp name, what needs the person, the status, then tools. */
export function TopBar({ place, logoSrc, decisions, onDecisions, status, tools, brand, children }: TopBarProps) {
  return (
    <header className="pc-top">
      <div className="pc-top__brand">{brand ?? <>{logoSrc && <img src={logoSrc} alt="" />}<b>Outpost</b><span className="pc-label">{place}</span></>}</div>
      {!!decisions && (
        <Button variant="primary" small onClick={onDecisions}>
          {decisions === 1 ? "1 decision needs you" : `${decisions} decisions need you`}
        </Button>
      )}
      {children}
      {status}
      {tools && <div className="pc-top__tools">{tools}</div>}
    </header>
  );
}

// ---------------------------------------------------------------------------
// PC-15 Nav list
// ---------------------------------------------------------------------------

/** A list of NavItems. */
export function NavList({ children, label }: { children: React.ReactNode; label?: string }) {
  return <ul className="pc-nav" aria-label={label}>{children}</ul>;
}

export interface NavItemProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  icon?: IconName;
  /** Where you are: the 2px accent line inside the row. "page" for a place, true for a conversation. */
  current?: boolean | "page";
  count?: number;
  /** The count waits on the person. */
  needs?: boolean;
  /** Mono words at the right: 2d, 1 running. */
  aside?: React.ReactNode;
  /** The aside is work under way, in good. */
  running?: boolean;
  /** A conversation row: an 8px square in front, filled when live. */
  thread?: "live" | "idle";
  /** After the row's own button, inside its li: a quiet ⋯ or +, and a group's own NavList, which wraps under it. */
  after?: React.ReactNode;
  /** Props for the li itself: a class, draggable and its drag handlers. */
  row?: React.LiHTMLAttributes<HTMLLIElement>;
  children: React.ReactNode;
}

/** One row of the side list: icon and name, then a count or a mono aside. Long names cut with an ellipsis. */
export function NavItem({ icon, current, count, needs, aside, running, thread, after, row, className, children, ...rest }: NavItemProps) {
  return (
    <li {...row} className={cx(after !== undefined && "pc-nav__row", row?.className)}>
      <button type="button" {...rest} aria-current={current || undefined} data-state={thread === "idle" ? "idle" : undefined}
        className={cx("pc-nav__item", thread && "pc-nav__item--thread", className)}>
        {icon && !thread && <Icon name={icon} />}
        <span className="pc-nav__name">{children}</span>
        {count !== undefined && <Count needs={needs}>{count}</Count>}
        {aside && <span className={cx("pc-nav__aside", running && "pc-nav__aside--run")}>{aside}</span>}
      </button>
      {after}
    </li>
  );
}

export interface NavSectionProps {
  label: React.ReactNode;
  /** Shows a quiet + button. */
  onAdd?: () => void;
  addLabel?: string;
}

/** A section heading in the side list: a mono label and a quiet + over a hairline. */
export function NavSection({ label, onAdd, addLabel = "Add" }: NavSectionProps) {
  return (
    <div className="pc-nav__sec">
      <span className="pc-label">{label}</span>
      {onAdd && <Button variant="quiet" small icon="plus" aria-label={addLabel} onClick={onAdd} />}
    </div>
  );
}

// ---------------------------------------------------------------------------
// PC-16 Rail
// ---------------------------------------------------------------------------

export interface RailProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  /** start and end stand up at the sides; flat lies at the foot. */
  side: "start" | "end" | "flat";
  icon: IconName;
  label: React.ReactNode;
  count?: number;
}

/** A folded panel: the strip you press to open Workspace, Notes or the terminal. */
export function Rail({ side, icon, label, count, className, ...rest }: RailProps) {
  return (
    <button type="button" aria-expanded={false} {...rest} className={cx("pc-rail", "pc-rail--" + side, className)}>
      <Icon name={icon} /><span>{label}</span>{count !== undefined && <Count>{count}</Count>}
    </button>
  );
}

// ---------------------------------------------------------------------------
// PC-17 Menu
// ---------------------------------------------------------------------------

export interface MenuProps {
  children: React.ReactNode;
  label?: string;
  className?: string;
  style?: React.CSSProperties;
}

/** A short list that floats, with a 1px field line in place of a shadow. Arrow keys move between rows, Home and End go to the ends, and typing a letter jumps to the next row that starts with it. */
export function Menu({ children, label, className, style }: MenuProps) {
  const typed = React.useRef({ text: "", at: 0 });
  const onKey = (ev: React.KeyboardEvent<HTMLDivElement>) => {
    const rows = Array.from(ev.currentTarget.querySelectorAll<HTMLElement>(".pc-menu__item:not(:disabled)"));
    const i = rows.indexOf(document.activeElement as HTMLElement);
    const step = ev.key === "ArrowDown" ? 1 : ev.key === "ArrowUp" ? -1 : 0;
    if (step) { ev.preventDefault(); rows[(i + step + rows.length) % rows.length]?.focus(); return; }
    if (ev.key === "Home" || ev.key === "End") { ev.preventDefault(); rows[ev.key === "Home" ? 0 : rows.length - 1]?.focus(); return; }
    if (ev.key.length === 1 && /\S/.test(ev.key) && !ev.metaKey && !ev.ctrlKey && !ev.altKey) {
      const now = Date.now(), t = typed.current;
      t.text = (now - t.at < 500 ? t.text : "") + ev.key.toLowerCase(); t.at = now;
      const words = (el: HTMLElement) => (el.textContent || "").trim().toLowerCase();
      const order = rows.slice(i + 1).concat(rows.slice(0, i + 1));
      const hit = order.find(el => words(el).startsWith(t.text)) ?? (t.text.length > 1 ? undefined : order.find(el => words(el).startsWith(ev.key.toLowerCase())));
      if (hit) { ev.preventDefault(); hit.focus(); }
    }
  };
  return <div className={cx("pc-menu", className)} style={style} role="menu" aria-label={label} onKeyDown={onKey}>{children}</div>;
}

export interface MenuItemProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  icon?: IconName;
  /** A key at the right. */
  kbd?: string;
  /** Mono words at the right: default. */
  meta?: React.ReactNode;
  /** Destructive: red, last, after a separator. */
  danger?: boolean;
  /** Makes the row a pick-one choice with a tick. */
  checked?: boolean;
  /** With checked: a switch that's on or off (menuitemcheckbox) rather than a pick-one. */
  check?: boolean;
  children: React.ReactNode;
}

/** One row of a menu: an icon or tick, the words, then a key or a note. */
export function MenuItem({ icon, kbd, meta, danger, checked, check, className, children, ...rest }: MenuItemProps) {
  const radio = checked !== undefined;
  return (
    <button type="button" {...rest} role={radio ? (check ? "menuitemcheckbox" : "menuitemradio") : "menuitem"} aria-checked={radio ? checked : undefined}
      className={cx("pc-menu__item", danger && "pc-menu__item--danger", className)}>
      {radio ? <Icon name="check" className="pc-tick" /> : icon && <Icon name={icon} />}
      {children}
      {kbd && <Kbd>{kbd}</Kbd>}
      {meta && <span className="pc-meta">{meta}</span>}
    </button>
  );
}

/** A group's heading in mono capitals. */
export function MenuLabel({ children }: { children: React.ReactNode }) {
  return <div className="pc-menu__label">{children}</div>;
}

/** A hairline between groups. */
export function MenuSeparator() {
  return <div className="pc-menu__sep" role="separator" />;
}

// ---------------------------------------------------------------------------
// PC-18 Dialog
// ---------------------------------------------------------------------------

export interface DialogProps {
  /** A mono id before the title: TICKET. */
  no?: React.ReactNode;
  title: React.ReactNode;
  onClose: () => void;
  /** Actions on the right: Cancel quiet, then one primary. A danger button goes first and is pushed left. */
  foot?: React.ReactNode;
  children: React.ReactNode;
  /** Close on a click on the scrim. Default true. */
  closeOnScrim?: boolean;
}

/** A plate that floats over a faded page for one short task. Focus goes in when it opens, Tab stays inside it, and Escape closes it. A dialog opened from a dialog stacks on top: only the top one takes Escape and the keyboard, the ones under it go inert, and closing it hands focus back to the button in the one below. */
export function Dialog({ no, title, onClose, foot, children, closeOnScrim = true }: DialogProps) {
  const box = React.useRef<HTMLElement>(null);
  const id = React.useId();
  const depth = useModal(box, onClose);
  React.useEffect(() => {
    const first = box.current?.querySelector<HTMLElement>("input, textarea, select, [contenteditable='true'], button:not([aria-label='Close'])");
    (first ?? box.current)?.focus();
  }, []);
  return (
    <>
      <div className="pc-scrim" data-depth={depth || undefined} onClick={closeOnScrim ? onClose : undefined} />
      <section ref={box} className="pc-dialog" data-depth={depth || undefined} role="dialog" aria-modal="true" aria-labelledby={id} tabIndex={-1}>
        <header className="pc-dialog__head">
          {no !== undefined && <span className="pc-no">{no}</span>}
          <h2 className="pc-dialog__title" id={id}>{title}</h2>
          <Button variant="quiet" icon="x" aria-label="Close" onClick={onClose} />
        </header>
        <div className="pc-dialog__body">{children}</div>
        {foot && <footer className="pc-dialog__foot">{foot}</footer>}
      </section>
    </>
  );
}

// ---------------------------------------------------------------------------
// PC-19 Drawer
// ---------------------------------------------------------------------------

export interface DrawerProps {
  crew: Crew;
  name: React.ReactNode;
  /** What they do, in one line. */
  role?: React.ReactNode;
  /** Mono facts under the role: level, model, step. */
  meta?: React.ReactNode[];
  onClose: () => void;
  /** Usually Tabs. */
  tabs?: React.ReactNode;
  /** Usually a Composer to talk to them. */
  foot?: React.ReactNode;
  children?: React.ReactNode;
}

/** A crew member's page, in from the right behind a 2px field line where a shadow would be. */
export function Drawer({ crew, name, role, meta, onClose, tabs, foot, children }: DrawerProps) {
  return (
    <aside className="pc-drawer" data-crew={crew} onKeyDown={e => { if (e.key === "Escape") onClose(); }}>
      <header className="pc-drawer__head">
        <span className="pc-drawer__mark" aria-hidden="true" />
        <div>
          <h2 className="pc-drawer__name">{name}</h2>
          {role && <p className="pc-drawer__role">{role}</p>}
          {meta && meta.length > 0 && <div className="pc-drawer__meta">{meta.map((m, i) => <span key={i}>{m}</span>)}</div>}
        </div>
        <Button variant="quiet" icon="x" aria-label="Close" onClick={onClose} />
      </header>
      {tabs}
      <div className="pc-drawer__body">{children}</div>
      {foot && <footer className="pc-drawer__foot">{foot}</footer>}
    </aside>
  );
}

/** Label-and-value rows with the label in mono capitals. */
export function Facts({ items }: { items: Array<[React.ReactNode, React.ReactNode]> }) {
  return (
    <dl className="pc-facts">
      {items.map(([dt, dd], i) => <React.Fragment key={i}><dt>{dt}</dt><dd>{dd}</dd></React.Fragment>)}
    </dl>
  );
}

// ---------------------------------------------------------------------------
// PC-20 Empty state
// ---------------------------------------------------------------------------

export interface EmptyStateProps {
  /** A mono id: TICKETS 00. Not shown when quiet. */
  no?: React.ReactNode;
  title: React.ReactNode;
  /** One sentence: what will appear and how it gets there. */
  children?: React.ReactNode;
  /** One outlined Button. Not shown when quiet. */
  action?: React.ReactNode;
  /** No box and no button, for small places like the crew strip. */
  quiet?: boolean;
}

/** What goes here and the one thing to do about it, in a dashed box. Never a picture. */
export function EmptyState({ no, title, children, action, quiet }: EmptyStateProps) {
  if (quiet) {
    return <div className="pc-empty pc-empty--quiet"><span className="pc-meta">{title}</span>{children && <p>{children}</p>}</div>;
  }
  return (
    <div className="pc-empty">
      {no !== undefined && <span className="pc-no">{no}</span>}
      <h3 className="pc-empty__title">{title}</h3>
      {children && <p>{children}</p>}
      {action}
    </div>
  );
}

// ---------------------------------------------------------------------------
// PC-21 Prose
// ---------------------------------------------------------------------------

export interface ProseProps {
  /** Paragraphs, lists, code, quotes and tables: what a renderer makes of a message's Markdown. */
  children: React.ReactNode;
  className?: string;
}

/** A message as rich text in the read style: the spacing, lists, code, quotes and tables between the lines. */
export function Prose({ children, className }: ProseProps) {
  return <div className={cx("pc-prose", className)}>{children}</div>;
}

export interface CodeBlockProps {
  /** The language, in mono capitals at the left of the head. */
  lang?: string;
  /** The code as plain text, so Copy copies exactly what is shown. */
  children: string;
}

/** A block of code on surface-2 with its language and a Copy button that says Copied for a moment. */
export function CodeBlock({ lang, children }: CodeBlockProps) {
  const [copied, setCopied] = React.useState(false);
  const copy = () => {
    navigator.clipboard?.writeText(children).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1500); }, () => {});
  };
  return (
    <figure className="pc-code">
      <figcaption className="pc-code__head">
        <span className="pc-label">{lang ?? "Code"}</span>
        <Button variant="quiet" small icon={copied ? "check" : "copy"} onClick={copy}>{copied ? "Copied" : "Copy"}</Button>
      </figcaption>
      <pre><code>{children}</code></pre>
    </figure>
  );
}

// ---------------------------------------------------------------------------
// PC-22 Confirm
// ---------------------------------------------------------------------------

export interface ConfirmProps {
  /** The question, as the act: Delete this thread? */
  title: React.ReactNode;
  /** One or two sentences on what happens and whether it can be undone. */
  children?: React.ReactNode;
  /** The button names the act, never OK: Delete thread, Stop the run. */
  action: string;
  /** Draws the act as a red outline and puts the cursor on Cancel. */
  danger?: boolean;
  /** The act is under way: the button waits and says so. */
  busy?: boolean;
  cancelLabel?: string;
  onConfirm: () => void;
  onCancel: () => void;
}

/** A short yes-or-no before an act that can't be taken back. Enter does it, Escape cancels. */
export function Confirm({ title, children, action, danger, busy, cancelLabel = "Cancel", onConfirm, onCancel }: ConfirmProps) {
  const box = React.useRef<HTMLElement>(null);
  const titleId = React.useId();
  const bodyId = React.useId();
  React.useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    box.current?.querySelector<HTMLElement>(danger ? ".pc-confirm__cancel" : ".pc-confirm__go")?.focus();
    return () => before?.focus?.();
  }, [danger]);
  const onKey = (ev: React.KeyboardEvent) => {
    if (ev.key === "Escape") { ev.stopPropagation(); onCancel(); }
    if (ev.key === "Enter" && !(ev.target instanceof HTMLButtonElement) && !busy) { ev.preventDefault(); onConfirm(); }
  };
  return (
    <>
      <div className="pc-scrim" onClick={busy ? undefined : onCancel} />
      <section ref={box} className="pc-dialog pc-confirm" role="alertdialog" aria-modal="true"
        aria-labelledby={titleId} aria-describedby={children ? bodyId : undefined} tabIndex={-1} onKeyDown={onKey}>
        <header className="pc-dialog__head"><h2 className="pc-dialog__title" id={titleId}>{title}</h2></header>
        {children && <div className="pc-dialog__body" id={bodyId}><p>{children}</p></div>}
        <footer className="pc-dialog__foot">
          <Button variant="quiet" className="pc-confirm__cancel" onClick={onCancel} disabled={busy}>{cancelLabel}</Button>
          <Button variant={danger ? "danger" : "primary"} className="pc-confirm__go" onClick={onConfirm}
            disabled={busy} aria-busy={busy || undefined}>{busy ? <><Spinner label="" />{action}</> : action}</Button>
        </footer>
      </section>
    </>
  );
}

// ---------------------------------------------------------------------------
// PC-23 Run card
// ---------------------------------------------------------------------------

/** Where one step of a running plan stands. */
export type StepState = "todo" | "out" | "done" | "failed" | "stopped";

const STEP_MARK: Record<StepState, string> = { todo: "○", out: "●", done: "✓", failed: "!", stopped: "–" };
const STEP_SAYS: Record<StepState, string> = { todo: "Not started", out: "Out", done: "Done", failed: "Didn't finish", stopped: "Cut short" };

export interface RunStep {
  text: React.ReactNode;
  state: StepState;
  crew?: Crew;
  who?: React.ReactNode;
}

export interface RunCardProps {
  steps: RunStep[];
  /** Quests the crew has out right now, counted in the head. */
  quests?: number;
  /** The pack's word for one quest and for several: [w("quest"), w("quests")]. */
  questWords?: [string, string];
  /** Messages waiting their turn, numbered under the plan. */
  queued?: React.ReactNode[];
  /** Send a queued message now, in the middle of the run. */
  onSteer?: (index: number) => void;
  onRemove?: (index: number) => void;
  /** Open at first. Default false: the head says enough. */
  defaultOpen?: boolean;
}

/** The running plan above the message box: one ruled head that counts, and the steps folded under it. */
export function RunCard({ steps, quests = 0, questWords = ["quest", "quests"], queued = [], onSteer, onRemove, defaultOpen = false }: RunCardProps) {
  const [open, setOpen] = React.useState(defaultOpen);
  const id = React.useId();
  const done = steps.filter(s => s.state === "done").length;
  const head = [`Plan: ${done} of ${steps.length} done`, quests > 0 && `${quests} ${questWords[quests === 1 ? 0 : 1]} out`,
    queued.length > 0 && `${queued.length} queued`].filter(Boolean).join(" · ");
  return (
    <section className={cx("pc-run", open && "pc-run--open")}>
      <button type="button" className="pc-run__head" aria-expanded={open} aria-controls={id} onClick={() => setOpen(o => !o)}>
        <Icon name="layers" /><span>{head}</span><Icon name="chevron" className="pc-run__chev" />
      </button>
      <div id={id} hidden={!open}>
        <ol className="pc-run__steps">
          {steps.map((s, i) => (
            <li key={i} className="pc-run__step" data-state={s.state}>
              <span className="pc-run__mark" aria-hidden="true">{STEP_MARK[s.state]}</span>
              <span className="pc-no">{String(i + 1).padStart(2, "0")}</span>
              <span className="pc-run__text">{s.text}<span className="pc-sr">, {STEP_SAYS[s.state]}</span></span>
              {s.crew && <Who crew={s.crew}>{s.who}</Who>}
            </li>
          ))}
        </ol>
        {queued.length > 0 && (
          <div className="pc-run__queue">
            <span className="pc-label">Queued</span>
            <ol>
              {queued.map((q, i) => (
                <li key={i}>
                  <span className="pc-no">{i + 1}</span><span className="pc-run__text">{q}</span>
                  {onSteer && <Button variant="quiet" small onClick={() => onSteer(i)}>Steer now</Button>}
                  {onRemove && <Button variant="quiet" small icon="x" aria-label="Remove from the queue" onClick={() => onRemove(i)} />}
                </li>
              ))}
            </ol>
          </div>
        )}
      </div>
    </section>
  );
}

// ---------------------------------------------------------------------------
// PC-24 Status line
// ---------------------------------------------------------------------------

export interface StatusLineItem {
  id: string | number;
  text: React.ReactNode;
  /** info (default), good, or bad. A bad line stays until it is dismissed. */
  tone?: "info" | "good" | "bad";
}

export interface StatusLineProps {
  items: StatusLineItem[];
  onDismiss: (id: StatusLineItem["id"]) => void;
}

/** The quiet line above the message box that says what just happened. Read out politely to screen readers. */
export function StatusLine({ items, onDismiss }: StatusLineProps) {
  return (
    <div className="pc-statusline" role="status" aria-live="polite">
      {items.map(it => (
        <div key={it.id} className="pc-statusline__item" data-tone={it.tone ?? "info"}>
          <span className="pc-statusline__glyph" aria-hidden="true">{it.tone === "bad" ? "✕" : it.tone === "good" ? "✓" : "·"}</span>
          <span className="pc-statusline__text">{it.text}</span>
          <Button variant="quiet" small icon="x" aria-label="Dismiss" onClick={() => onDismiss(it.id)} />
        </div>
      ))}
    </div>
  );
}

/** Keeps a status line the app's way: three lines at most, each gone after 4 seconds unless it's bad. */
export function useStatusLine(life = 4000) {
  const [items, setItems] = React.useState<StatusLineItem[]>([]);
  const next = React.useRef(0);
  const dismiss = React.useCallback((id: StatusLineItem["id"]) => setItems(xs => xs.filter(x => x.id !== id)), []);
  const say = React.useCallback((text: React.ReactNode, tone: StatusLineItem["tone"] = "info") => {
    const id = ++next.current;
    setItems(xs => [...xs, { id, text, tone }].slice(-3));
    if (tone !== "bad") setTimeout(() => dismiss(id), life);
  }, [dismiss, life]);
  return { items, say, dismiss };
}

// ---------------------------------------------------------------------------
// PC-25 Held work
// ---------------------------------------------------------------------------

export interface HeldProps {
  /** The task, in a few words. */
  title: React.ReactNode;
  /** What it waits on, or why it stopped. */
  note?: React.ReactNode;
  /** waiting: lined up for later. held: stopped until someone picks it up; drawn hatched. */
  kind?: "waiting" | "held";
  /** Mono: when it starts or when it stopped. */
  when?: React.ReactNode;
  /** Pick it up and Leave it, or Start now and Take it off. */
  actions?: React.ReactNode;
}

/** A piece of work that isn't moving: a clock in a well, the task, what it waits on and what to do about it. */
export function Held({ title, note, kind = "waiting", when, actions }: HeldProps) {
  return (
    <div className={cx("pc-held", kind === "held" && "pc-held--held")}>
      <span className={cx("pc-held__well", kind === "held" && "pc-hatch")} aria-hidden="true"><Icon name={kind === "held" ? "pause" : "clock"} /></span>
      <div className="pc-held__body">
        <div className="pc-held__title">{title}{kind === "held" && <Stamp>Held</Stamp>}</div>
        {note && <div className="pc-held__note">{note}</div>}
      </div>
      {when && <span className="pc-meta">{when}</span>}
      {actions && <div className="pc-held__actions">{actions}</div>}
    </div>
  );
}

// ---------------------------------------------------------------------------
// PC-26 Diff
// ---------------------------------------------------------------------------

export interface DiffLine {
  /** same, add, del, or hunk (the ⋯ line between pieces of a file). */
  kind: "same" | "add" | "del" | "hunk";
  /** Line numbers in the old and new file. */
  old?: number;
  new?: number;
  /** The line. Wrap changed words in Changed. */
  text: React.ReactNode;
}

export interface DiffProps {
  /** The file's path, in mono. */
  path: string;
  lines: DiffLine[];
  /** unified (default) or split, old on the left. */
  view?: "unified" | "split";
  /** Buttons at the right of the head. */
  actions?: React.ReactNode;
}

/** The words that changed inside a changed line: underlined in good or bad, not tinted. */
export function Changed({ children }: { children: React.ReactNode }) {
  return <mark className="pc-diff__word">{children}</mark>;
}

/** Lines added and taken out, as +3 −1 in mono. */
export function DiffCounts({ add, del }: { add: number; del: number }) {
  return (
    <span className="pc-diffcounts" aria-label={`${add} added, ${del} removed`}>
      <span className="pc-diffcounts__add">+{add}</span> <span className="pc-diffcounts__del">{"−"}{del}</span>
    </span>
  );
}

const SIGN = { same: " ", add: "+", del: "−", hunk: "" } as const;

function splitRows(lines: DiffLine[]) {
  const rows: Array<{ hunk?: DiffLine; left?: DiffLine; right?: DiffLine }> = [];
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    if (l.kind === "hunk") rows.push({ hunk: l });
    else if (l.kind === "same") rows.push({ left: l, right: l });
    else if (l.kind === "add") rows.push({ right: l });
    else {
      const dels: DiffLine[] = [];
      while (i < lines.length && lines[i].kind === "del") dels.push(lines[i++]);
      const adds: DiffLine[] = [];
      while (i < lines.length && lines[i].kind === "add") adds.push(lines[i++]);
      i--;
      for (let k = 0; k < Math.max(dels.length, adds.length); k++) rows.push({ left: dels[k], right: adds[k] });
    }
  }
  return rows;
}

/** One file's changes as a ruled table: line numbers, a + or − in its own column, the code in mono. */
export function Diff({ path, lines, view = "unified", actions }: DiffProps) {
  const add = lines.filter(l => l.kind === "add").length;
  const del = lines.filter(l => l.kind === "del").length;
  const cell = (l: DiffLine | undefined, side: "old" | "new") => l ? (
    <><td className="pc-diff__no">{side === "old" ? l.old : l.new}</td>
      <td className="pc-diff__sign" data-kind={l.kind}>{SIGN[l.kind]}</td>
      <td className="pc-diff__code" data-kind={l.kind}>{l.text}</td></>
  ) : <><td className="pc-diff__no" /><td className="pc-diff__sign" /><td className="pc-diff__code pc-diff__code--none" /></>;
  return (
    <section className="pc-diff">
      <header className="pc-diff__head"><Icon name="file" /><span className="pc-diff__path">{path}</span><DiffCounts add={add} del={del} />{actions}</header>
      <div className="pc-diff__scroll">
        <table className={cx("pc-diff__table", view === "split" && "pc-diff__table--split")}>
          <tbody>
            {view === "unified" ? lines.map((l, i) => l.kind === "hunk" ? (
              <tr key={i} className="pc-diff__hunk"><td colSpan={4}>{"⋯"} {l.text}</td></tr>
            ) : (
              <tr key={i}>
                <td className="pc-diff__no">{l.old}</td><td className="pc-diff__no">{l.new}</td>
                <td className="pc-diff__sign" data-kind={l.kind}>{SIGN[l.kind]}<span className="pc-sr">{l.kind === "add" ? "added" : l.kind === "del" ? "removed" : ""}</span></td>
                <td className="pc-diff__code" data-kind={l.kind}>{l.text}</td>
              </tr>
            )) : splitRows(lines).map((r, i) => r.hunk ? (
              <tr key={i} className="pc-diff__hunk"><td colSpan={6}>{"⋯"} {r.hunk.text}</td></tr>
            ) : <tr key={i}>{cell(r.left, "old")}{cell(r.right, "new")}</tr>)}
          </tbody>
        </table>
      </div>
    </section>
  );
}

export interface ChangedFile {
  path: string;
  /** added, removed or changed: a mono A, D or M before the path. */
  state?: "added" | "removed" | "changed";
  add: number;
  del: number;
}

export interface ChangedFilesProps {
  files: ChangedFile[];
  /** The file whose diff is open. */
  current?: string;
  onOpen?: (path: string) => void;
}

/** The list of files a run touched, each with its letter and its counts. Opens a Diff. */
export function ChangedFiles({ files, current, onOpen }: ChangedFilesProps) {
  const letter = { added: "A", removed: "D", changed: "M" } as const;
  return (
    <ul className="pc-files">
      {files.map(f => (
        <li key={f.path}>
          <button type="button" className="pc-files__row" aria-current={f.path === current || undefined} onClick={() => onOpen?.(f.path)}>
            <span className="pc-files__letter" data-state={f.state ?? "changed"} title={f.state ?? "changed"}>{letter[f.state ?? "changed"]}</span>
            <span className="pc-files__path">{f.path}</span>
            <DiffCounts add={f.add} del={f.del} />
          </button>
        </li>
      ))}
    </ul>
  );
}

// ---------------------------------------------------------------------------
// PC-27 Attachment chip
// ---------------------------------------------------------------------------

export interface AttachmentChipProps {
  name: string;
  kind?: "file" | "folder" | "url" | "image" | "resource";
  /** uploading and error say so after the name. */
  status?: "uploading" | "ready" | "error";
  onRemove?: () => void;
}

const CHIP_ICON: Record<NonNullable<AttachmentChipProps["kind"]>, IconName> = { file: "file", folder: "folder", url: "link", image: "image", resource: "bookmark" };

/** Something attached to a message: its kind as an icon, its name, how the upload is going, and a remove button. */
export function AttachmentChip({ name, kind = "file", status = "ready", onRemove }: AttachmentChipProps) {
  return (
    <span className={cx("pc-chip", status === "error" && "pc-chip--error")}>
      <Icon name={CHIP_ICON[kind]} />
      <span className="pc-chip__name" title={name}>{name}</span>
      {status === "uploading" && <span className="pc-meta">uploading{"…"}</span>}
      {status === "error" && <span className="pc-chip__fail">failed</span>}
      {onRemove && <button type="button" className="pc-chip__x" aria-label={"Remove " + name} onClick={onRemove}><Icon name="x" /></button>}
    </span>
  );
}

// ---------------------------------------------------------------------------
// PC-29 Model picker
// ---------------------------------------------------------------------------

export interface ModelOption {
  id: string;
  name: string;
  /** Mono note at the right: fast, default, 1M context. */
  note?: string;
}

export interface ModelPickerProps {
  models: ModelOption[];
  model: string;
  onModel: (id: string) => void;
  /** How hard it thinks. Leave out to hide the row. */
  efforts?: string[];
  effort?: string;
  onEffort?: (effort: string) => void;
  /** Most turns before it stops to ask. Leave out to hide the row. */
  maxTurns?: number;
  onMaxTurns?: (n: number) => void;
}

/** The popover behind the model's name in the message box: pick one model, then effort and a turn limit. */
export function ModelPicker({ models, model, onModel, efforts, effort, onEffort, maxTurns, onMaxTurns }: ModelPickerProps) {
  const onKey = (ev: React.KeyboardEvent<HTMLDivElement>) => {
    const step = ev.key === "ArrowDown" ? 1 : ev.key === "ArrowUp" ? -1 : 0;
    if (!step) return;
    ev.preventDefault();
    const i = models.findIndex(m => m.id === model);
    const n = models[(i + step + models.length) % models.length];
    onModel(n.id);
    (ev.currentTarget.querySelector<HTMLElement>(`[data-id="${n.id}"]`))?.focus();
  };
  return (
    <div className="pc-menu pc-picker" role="dialog" aria-label="Model and effort">
      <MenuLabel>Model</MenuLabel>
      <div role="radiogroup" aria-label="Model" onKeyDown={onKey}>
        {models.map(m => (
          <button key={m.id} type="button" role="radio" aria-checked={m.id === model} data-id={m.id} tabIndex={m.id === model ? 0 : -1}
            className="pc-menu__item" onClick={() => onModel(m.id)}>
            <Icon name="check" className="pc-tick" />{m.name}{m.note && <span className="pc-meta">{m.note}</span>}
          </button>
        ))}
      </div>
      {efforts && effort !== undefined && onEffort && (
        <><MenuSeparator /><div className="pc-picker__row"><span className="pc-label">Effort</span><Segmented label="Effort" options={efforts.map(e => ({ value: e, label: e }))} value={effort} onChange={onEffort} /></div></>
      )}
      {maxTurns !== undefined && onMaxTurns && (
        <div className="pc-picker__row"><span className="pc-label">Max turns</span>
          <input className="pc-input pc-picker__num" type="number" min={1} value={maxTurns} aria-label="Max turns" onChange={e => onMaxTurns(Number(e.target.value) || 1)} /></div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// PC-30 Palette
// ---------------------------------------------------------------------------

export interface PaletteItem {
  id: string;
  label: string;
  /** The heading it sits under: Do, Pages, Conversations, Crew. */
  group: string;
  icon?: IconName;
  /** Mono words at the right, such as a path or a crew member. */
  hint?: string;
  kbd?: string;
}

export interface PaletteProps {
  items: PaletteItem[];
  onPick: (item: PaletteItem) => void;
  onClose: () => void;
  placeholder?: string;
}

/** ⌘K: one box to type in and a grouped list under it. Arrows, Home, End, Enter and Escape work in the box. */
export function Palette({ items, onPick, onClose, placeholder = "Type a command or search" }: PaletteProps) {
  const [q, setQ] = React.useState("");
  const [at, setAt] = React.useState(0);
  const input = React.useRef<HTMLInputElement>(null);
  const listId = React.useId();
  const shown = items.filter(it => it.label.toLowerCase().includes(q.trim().toLowerCase()));
  const groups: string[] = [];
  shown.forEach(it => { if (!groups.includes(it.group)) groups.push(it.group); });
  const ordered = groups.flatMap(g => shown.filter(it => it.group === g));
  const active = ordered[Math.min(at, ordered.length - 1)];
  React.useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    input.current?.focus();
    return () => before?.focus?.();
  }, []);
  const onKey = (ev: React.KeyboardEvent) => {
    const n = ordered.length;
    if (ev.key === "Escape") { ev.stopPropagation(); onClose(); return; }
    if (!n) return;
    const go = { ArrowDown: (at + 1) % n, ArrowUp: (at - 1 + n) % n, Home: 0, End: n - 1 } as Record<string, number>;
    if (ev.key in go) { ev.preventDefault(); setAt(go[ev.key]); }
    if (ev.key === "Enter" && active) { ev.preventDefault(); onPick(active); }
  };
  const optId = (it: PaletteItem) => listId + "-" + it.id;
  return (
    <>
      <div className="pc-scrim" onClick={onClose} />
      <section className="pc-dialog pc-palette" role="dialog" aria-modal="true" aria-label="Command palette">
        <div className="pc-palette__search">
          <Icon name="search" />
          <input ref={input} role="combobox" aria-expanded="true" aria-controls={listId} aria-autocomplete="list"
            aria-activedescendant={active ? optId(active) : undefined} placeholder={placeholder} value={q}
            onChange={e => { setQ(e.target.value); setAt(0); }} onKeyDown={onKey} />
          <Kbd>esc</Kbd>
        </div>
        <div className="pc-palette__list" id={listId} role="listbox" aria-label="Results">
          {ordered.length === 0 && <p className="pc-palette__none">Nothing matches.</p>}
          {groups.map(g => (
            <div key={g} role="group" aria-label={g}>
              <div className="pc-menu__label">{g}</div>
              {shown.filter(it => it.group === g).map(it => (
                <div key={it.id} id={optId(it)} role="option" aria-selected={it === active} className="pc-palette__opt"
                  onMouseMove={() => setAt(ordered.indexOf(it))} onClick={() => onPick(it)}>
                  {it.icon && <Icon name={it.icon} />}<span className="pc-palette__label">{it.label}</span>
                  {it.hint && <span className="pc-meta">{it.hint}</span>}{it.kbd && <Kbd>{it.kbd}</Kbd>}
                </div>
              ))}
            </div>
          ))}
        </div>
      </section>
    </>
  );
}

// ---------------------------------------------------------------------------
// PC-31 Shortcut sheet
// ---------------------------------------------------------------------------

export interface ShortcutGroup {
  /** Where the keys work: Anywhere, In the message box. */
  title: string;
  /** What it does, then its keys. Two keys mean either works. */
  items: Array<{ does: React.ReactNode; keys: string[] }>;
}

export interface ShortcutSheetProps {
  groups: ShortcutGroup[];
  onClose: () => void;
}

/** Every key in one Dialog, grouped by where it works, the keys right-aligned in mono. Opens with ?. */
export function ShortcutSheet({ groups, onClose }: ShortcutSheetProps) {
  return (
    <Dialog no="KEYS" title="Keyboard shortcuts" onClose={onClose} foot={<Button variant="primary" onClick={onClose}>Done</Button>}>
      <div className="pc-keys">
        {groups.map(g => (
          <section key={g.title}>
            <h3 className="pc-label">{g.title}</h3>
            <dl>
              {g.items.map((it, i) => (
                <React.Fragment key={i}>
                  <dt>{it.does}</dt>
                  <dd>{it.keys.map((k, j) => <React.Fragment key={k}>{j > 0 && <span className="pc-keys__or"> or </span>}<Kbd>{k}</Kbd></React.Fragment>)}</dd>
                </React.Fragment>
              ))}
            </dl>
          </section>
        ))}
      </div>
    </Dialog>
  );
}

// ---------------------------------------------------------------------------
// PC-32 Terminal
// ---------------------------------------------------------------------------

export interface TerminalLine {
  /** in: what was typed, after the prompt. out (default), err, or note (the app's own words, faint). */
  kind?: "in" | "out" | "err" | "note";
  text: string;
}

export interface TerminalProps {
  /** Shell names, one tab each. */
  tabs?: string[];
  tab?: number;
  onTab?: (index: number) => void;
  onNew?: () => void;
  onClose?: () => void;
  /** Mono path at the right of the head. */
  cwd?: string;
  lines: TerminalLine[];
}

/** The terminal panel's frame: shell tabs in mono, then the lines on bg. The shell itself (xterm) goes in the body. */
export function Terminal({ tabs = ["zsh"], tab = 0, onTab, onNew, onClose, cwd, lines }: TerminalProps) {
  return (
    <section className="pc-term" aria-label="Terminal">
      <header className="pc-term__head">
        <div role="tablist" aria-label="Shells" className="pc-term__tabs">
          {tabs.map((t, i) => (
            <button key={i} type="button" role="tab" aria-selected={i === tab} className="pc-term__tab" onClick={() => onTab?.(i)}>
              <Icon name="terminal" />{t}
            </button>
          ))}
          {onNew && <Button variant="quiet" small icon="plus" aria-label="New shell" onClick={onNew} />}
        </div>
        {cwd && <span className="pc-meta pc-term__cwd">{cwd}</span>}
        {onClose && <Button variant="quiet" small icon="x" aria-label="Close the terminal" onClick={onClose} />}
      </header>
      <pre className="pc-term__body" role="log">
        {lines.map((l, i) => <div key={i} className="pc-term__line" data-kind={l.kind ?? "out"}>{l.kind === "in" && <span className="pc-term__prompt">$ </span>}{l.text}</div>)}
      </pre>
    </section>
  );
}

// ---------------------------------------------------------------------------
// PC-33 Tooltip
// ---------------------------------------------------------------------------

export interface TooltipProps {
  /** A few words: what the control does, or its full name. Never something the person needs to read to go on. */
  tip: React.ReactNode;
  /** One focusable element: usually an icon Button. */
  children: React.ReactElement;
  /** above (default) or below. */
  side?: "above" | "below";
}

/** A small label that floats beside a control on hover and on keyboard focus, after a short wait. Escape hides it. */
export function Tooltip({ tip, children, side = "above" }: TooltipProps) {
  const [shown, setShown] = React.useState(false);
  const timer = React.useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const id = React.useId();
  const show = () => { clearTimeout(timer.current); timer.current = setTimeout(() => setShown(true), 400); };
  const hide = () => { clearTimeout(timer.current); setShown(false); };
  React.useEffect(() => () => clearTimeout(timer.current), []);
  return (
    <span className="pc-tipwrap" onMouseEnter={show} onMouseLeave={hide} onFocus={show} onBlur={hide}
      onKeyDown={e => { if (e.key === "Escape") hide(); }}>
      {React.cloneElement(children as React.ReactElement<{ "aria-describedby"?: string }>, { "aria-describedby": id })}
      <span role="tooltip" id={id} className={cx("pc-tip", side === "below" && "pc-tip--below")} hidden={!shown}>{tip}</span>
    </span>
  );
}

// ---------------------------------------------------------------------------
// PC-34 Toast
// ---------------------------------------------------------------------------

export interface ToastProps {
  /** info (default), good or bad. A bad toast stays until it is closed. */
  tone?: "info" | "good" | "bad";
  /** One line: what happened. */
  title: React.ReactNode;
  children?: React.ReactNode;
  /** One quiet button, such as Undo or Open. */
  action?: React.ReactNode;
  onClose: () => void;
  /** Milliseconds before it goes by itself. Default 6000; never for bad. */
  life?: number;
}

/** A note about something that finished away from where the person is looking. Goes by itself unless it's bad. */
export function Toast({ tone = "info", title, children, action, onClose, life = 6000 }: ToastProps) {
  React.useEffect(() => {
    if (tone === "bad") return;
    const t = setTimeout(onClose, life);
    return () => clearTimeout(t);
  }, [tone, life, onClose]);
  return (
    <div className="pc-toast" data-tone={tone} role={tone === "bad" ? "alert" : "status"}>
      <span className="pc-toast__glyph" aria-hidden="true">{tone === "bad" ? "✕" : tone === "good" ? "✓" : "○"}</span>
      <div className="pc-toast__body"><b>{title}</b>{children && <p>{children}</p>}</div>
      {action}
      <Button variant="quiet" small icon="x" aria-label="Close" onClick={onClose} />
    </div>
  );
}

/** The corner the toasts stack in, newest at the foot. */
export function Toaster({ children }: { children: React.ReactNode }) {
  return <div className="pc-toaster">{children}</div>;
}

// ---------------------------------------------------------------------------
// PC-35 Banner
// ---------------------------------------------------------------------------

export interface BannerProps {
  /** info (default), wait (needs the person), good, or bad. */
  tone?: "info" | "wait" | "good" | "bad";
  /** A fault that stops the whole page: the one place bad-soft fills the box. */
  blocking?: boolean;
  title: React.ReactNode;
  children?: React.ReactNode;
  /** One or two Buttons at the right. */
  actions?: React.ReactNode;
  onClose?: () => void;
}

const BANNER_GLYPH = { info: "○", wait: "▲", good: "✓", bad: "✕" } as const;

/** A note across the top of a page or plate about the whole of it. Drawn with a 2px line in its tone, not a tint. */
export function Banner({ tone = "info", blocking, title, children, actions, onClose }: BannerProps) {
  return (
    <div className={cx("pc-banner", blocking && "pc-banner--blocking")} data-tone={tone} role={tone === "bad" ? "alert" : "status"}>
      <span className="pc-banner__glyph" aria-hidden="true">{BANNER_GLYPH[tone]}</span>
      <div className="pc-banner__body"><b>{title}</b>{children && <span> {children}</span>}</div>
      {actions && <div className="pc-banner__actions">{actions}</div>}
      {onClose && <Button variant="quiet" small icon="x" aria-label="Dismiss" onClick={onClose} />}
    </div>
  );
}

// ---------------------------------------------------------------------------
// PC-36 Progress and Spinner
// ---------------------------------------------------------------------------

export interface ProgressProps {
  /** How far, out of max. */
  value: number;
  max?: number;
  /** What is going on, in a mono label above the bar. */
  label?: React.ReactNode;
  /** The figure at the right: 62% by default, or your own words (14 of 22 files). */
  figure?: React.ReactNode;
}

/** A ruled bar for progress you can measure: an outlined track, a solid accent fill and the figure in mono. */
export function Progress({ value, max = 100, label, figure }: ProgressProps) {
  const pct = Math.max(0, Math.min(100, (value / max) * 100));
  return (
    <div className="pc-progress">
      {(label || figure !== null) && (
        <div className="pc-progress__top">{label && <span className="pc-label">{label}</span>}<span className="pc-meta">{figure ?? Math.round(pct) + "%"}</span></div>
      )}
      <div className="pc-progress__track" role="progressbar" aria-valuemin={0} aria-valuemax={max} aria-valuenow={value}
        aria-label={typeof label === "string" ? label : undefined}>
        <span className="pc-progress__fill" style={{ width: pct + "%" }} />
      </div>
    </div>
  );
}

const SPIN = ["◐", "◓", "◑", "◒"];

/** A mono tick for work you can't measure: the run stamp's half circle, turning a quarter at a time. Still when motion is reduced. */
export function Spinner({ label = "Working" }: { label?: string }) {
  const [i, setI] = React.useState(0);
  React.useEffect(() => {
    if (typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const t = setInterval(() => setI(n => (n + 1) % SPIN.length), 150);
    return () => clearInterval(t);
  }, []);
  return label
    ? <span className="pc-spin" role="status"><span aria-hidden="true">{SPIN[i]}</span><span className="pc-spin__label">{label}</span></span>
    : <span className="pc-spin" aria-hidden="true">{SPIN[i]}</span>;
}

// ---------------------------------------------------------------------------
// PC-37 Skeleton
// ---------------------------------------------------------------------------

export interface SkeletonProps {
  /** What is loading, read once to screen readers. Default "Loading". */
  label?: string;
  /** Bones and Lines in the shape of what is coming. */
  children: React.ReactNode;
}

/** The shape of what is coming while it loads. Says Loading to screen readers once, for the whole block. */
export function Skeleton({ label = "Loading", children }: SkeletonProps) {
  return <div className="pc-skeleton" role="status" aria-busy="true" aria-label={label}>{children}</div>;
}

/** One grey block: a name, a stamp, a figure. Width and height in px or %. */
export function Bone({ w = "100%", h = 12 }: { w?: number | string; h?: number | string }) {
  return <span className="pc-bone" style={{ width: w, height: h }} />;
}

/** A paragraph's worth of lines, each a little shorter, the last at 60%. */
export function Lines({ n = 3 }: { n?: number }) {
  return (
    <span className="pc-lines">
      {Array.from({ length: n }, (_, i) => <Bone key={i} w={i === n - 1 && n > 1 ? "60%" : 96 - i * 7 + "%"} h={10} />)}
    </span>
  );
}

// ---------------------------------------------------------------------------
// PC-38 Provenance
// ---------------------------------------------------------------------------

export interface ProvenanceProps {
  crew: Crew;
  /** The member's name as the pack calls them. */
  who: string;
  /** The model that wrote it. */
  model: string;
  /** The run's number: 0142. */
  run: string;
  /** More rows for the explain sheet: started, tools, tokens. */
  facts?: Array<[React.ReactNode, React.ReactNode]>;
}

/** A mono stamp at the foot of crew work that says who wrote it: SCRIBE · SONNET · RUN 0142. Press it for the details. */
export function Provenance({ crew, who, model, run, facts = [] }: ProvenanceProps) {
  const [open, setOpen] = React.useState(false);
  const id = React.useId();
  const wrap = React.useRef<HTMLSpanElement>(null);
  React.useEffect(() => {
    if (!open) return;
    const away = (e: MouseEvent) => { if (!wrap.current?.contains(e.target as Node)) setOpen(false); };
    document.addEventListener("mousedown", away);
    return () => document.removeEventListener("mousedown", away);
  }, [open]);
  return (
    <span className="pc-prov" ref={wrap} onKeyDown={e => { if (e.key === "Escape") setOpen(false); }}>
      <button type="button" className="pc-prov__stamp" data-crew={crew} aria-expanded={open} aria-controls={id} onClick={() => setOpen(o => !o)}>
        {who} {"\u00B7"} {model} {"\u00B7"} Run {run}
      </button>
      <section className="pc-prov__sheet" id={id} hidden={!open} aria-label="Who wrote this">
        <header><span className="pc-label">Who wrote this</span></header>
        <Facts items={[["Crew", <Who crew={crew}>{who}</Who>], ["Model", <span className="pc-meta">{model}</span>], ["Run", <span className="pc-meta">{run}</span>], ...facts]} />
      </section>
    </span>
  );
}

// ---------------------------------------------------------------------------
// PC-39 Edited mark
// ---------------------------------------------------------------------------

export interface EditedProps {
  /** Who changed it: You, or a member. */
  by?: React.ReactNode;
  when?: React.ReactNode;
  /** The crew member whose words it was: Revert to the Scribe's. */
  original?: string;
  onRevert?: () => void;
}

/** A small mono mark after crew work someone changed by hand, with a way back to what the crew wrote. */
export function Edited({ by = "you", when, original, onRevert }: EditedProps) {
  return (
    <span className="pc-edited">
      <span className="pc-edited__mark">Edited</span>
      <span className="pc-meta">by {by}{when && <> {"\u00B7"} {when}</>}</span>
      {onRevert && <Button variant="quiet" small icon="back" onClick={onRevert}>{original ? `Revert to the ${original}'s` : "Revert"}</Button>}
    </span>
  );
}

// ---------------------------------------------------------------------------
// PC-40 Bill of materials
// ---------------------------------------------------------------------------

export interface BomRow {
  /** What was used: Files read, Tools, Tokens in. */
  item: React.ReactNode;
  /** How much, right-aligned in mono. */
  qty: React.ReactNode;
  /** Which ones, in a few words. */
  note?: React.ReactNode;
}

export interface BillOfMaterialsProps {
  rows: BomRow[];
  /** The last row, under a field rule: what it cost. */
  total?: BomRow;
  /** A mono id before BILL OF MATERIALS: RUN 0142. */
  no?: React.ReactNode;
}

/** What a run used, at the foot of its report, the way a parts sheet lists its parts. */
export function BillOfMaterials({ rows, total, no }: BillOfMaterialsProps) {
  return (
    <table className="pc-bom">
      <caption><div className="pc-bom__cap"><span className="pc-label">Bill of materials</span>{no !== undefined && <span className="pc-no">{no}</span>}</div></caption>
      <thead><tr><th scope="col">Item</th><th scope="col" className="num">Qty</th><th scope="col">Which</th></tr></thead>
      <tbody>
        {rows.map((r, i) => <tr key={i}><th scope="row">{r.item}</th><td className="num">{r.qty}</td><td>{r.note}</td></tr>)}
      </tbody>
      {total && <tfoot><tr><th scope="row">{total.item}</th><td className="num">{total.qty}</td><td>{total.note}</td></tr></tfoot>}
    </table>
  );
}

// ---------------------------------------------------------------------------
// PC-41 Gauge
// ---------------------------------------------------------------------------

export interface GaugeProps {
  /** 0 to 1. */
  value: number;
  /** A mono label: CONTEXT, WEEKLY. */
  label: React.ReactNode;
  /** The figure; 62% by default. */
  figure?: React.ReactNode;
  /** A line under the scale: resets 3:40 PM. */
  note?: React.ReactNode;
  /** Where it turns amber. Default 0.8. */
  warn?: number;
  /** Where it turns red and says full. Default 0.95. */
  full?: number;
  /** A small inline gauge for the message box's foot. */
  small?: boolean;
}

/** A ruled gauge with tick marks for a limit: context, a budget, a week's use. The needle and the word turn as it fills. */
export function Gauge({ value, label, figure, note, warn = 0.8, full = 0.95, small }: GaugeProps) {
  const v = Math.max(0, Math.min(1, value));
  const state = v >= full ? "full" : v >= warn ? "warn" : "ok";
  const fig = figure ?? Math.round(v * 100) + "%";
  return (
    <div className={cx("pc-gauge", small && "pc-gauge--small")} data-state={state}>
      <div className="pc-gauge__top">
        <span className="pc-label">{label}</span>
        <span className="pc-gauge__fig">{fig}{state !== "ok" && <span className="pc-gauge__word">{state === "full" ? "full" : "filling"}</span>}</span>
      </div>
      <div className="pc-gauge__scale" role="meter" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(v * 100)}
        aria-valuetext={`${fig}${state === "full" ? ", full" : state === "warn" ? ", filling" : ""}`} aria-label={typeof label === "string" ? label : undefined}>
        <span className="pc-gauge__fill" style={{ width: v * 100 + "%" }} />
        <span className="pc-gauge__warn" style={{ left: warn * 100 + "%" }} />
        <span className="pc-gauge__needle" style={{ left: v * 100 + "%" }} />
      </div>
      {!small && <div className="pc-gauge__nums" aria-hidden="true"><span>0</span><span>50</span><span>100</span></div>}
      {note && !small && <div className="pc-meta">{note}</div>}
    </div>
  );
}

// ---------------------------------------------------------------------------
// PC-42 Counter
// ---------------------------------------------------------------------------

export interface CounterProps {
  value: number;
  /** Pad with leading zeros to this many digits, like a counter wheel: 0142. */
  pad?: number;
}

/** A number that ticks over digit by digit like a counter wheel when it changes. Still when motion is reduced. */
export function Counter({ value, pad = 0 }: CounterProps) {
  const text = String(value).padStart(pad, "0");
  return (
    <span className="pc-counter" aria-label={text} role="img">
      {text.split("").map((ch, i) => /\d/.test(ch) ? (
        <span key={text.length - i} className="pc-counter__d" aria-hidden="true">
          <span className="pc-counter__strip" style={{ transform: `translateY(${-Number(ch) * 10}%)` }}>
            {"0123456789".split("").map(d => <span key={d}>{d}</span>)}
          </span>
        </span>
      ) : <span key={"s" + i} aria-hidden="true">{ch}</span>)}
    </span>
  );
}

// ---------------------------------------------------------------------------
// PC-43 Thumb index
// ---------------------------------------------------------------------------

export interface ThumbItem {
  key: string;
  /** One to three characters: a letter, a step number, §2. */
  label: string;
  /** The full name, for the tooltip and screen readers. */
  name: string;
  /** It holds something that waits on the person. */
  needs?: boolean;
}

export interface ThumbIndexProps {
  items: ThumbItem[];
  current?: string;
  onPick: (key: string) => void;
}

/** Tabs down the page's edge, like the cut tabs of a printed catalog, to jump between the sections of a long thread or report. */
export function ThumbIndex({ items, current, onPick }: ThumbIndexProps) {
  return (
    <nav className="pc-thumbs" aria-label="Sections">
      {items.map(it => (
        <button key={it.key} type="button" className={cx("pc-thumb", it.needs && "pc-thumb--needs")} title={it.name}
          aria-label={it.name + (it.needs ? ", waits on you" : "")} aria-current={it.key === current || undefined} onClick={() => onPick(it.key)}>
          {it.label}
        </button>
      ))}
    </nav>
  );
}

// ---------------------------------------------------------------------------
// PC-44 Section
// ---------------------------------------------------------------------------

export interface SectionProps {
  /** The section's number: printed as § 2, and its link. */
  n: number | string;
  title: React.ReactNode;
  children?: React.ReactNode;
}

/** A numbered section of a long report. The § and number are a link to it, so a part can be pointed at: see § 2. */
export function Section({ n, title, children }: SectionProps) {
  const id = "sec-" + String(n).replace(/[^A-Za-z0-9_-]/g, "-");
  return (
    <section className="pc-section" id={id} aria-labelledby={id + "-h"}>
      <h3 className="pc-section__head" id={id + "-h"}><a className="pc-section__mark" href={"#" + id} aria-label={"Section " + n}>{"\u00A7"} {n}</a>{title}</h3>
      {children}
    </section>
  );
}

/** A pointer to a section in running text: § 2, set in mono. */
export function SectionRef({ n }: { n: number | string }) {
  return <a className="pc-secref" href={"#sec-" + String(n).replace(/[^A-Za-z0-9_-]/g, "-")}>{"\u00A7"}{"\u00A0"}{n}</a>;
}

// ---------------------------------------------------------------------------
// PC-45 Checkpoint
// ---------------------------------------------------------------------------

export interface CheckpointProps {
  /** The checkpoint's number. */
  n: number;
  when: React.ReactNode;
  /** What changed by here: 4 files. */
  note?: React.ReactNode;
  onRestore?: () => void;
}

/** A ruled line across the log where the workspace was saved, with a way back to it. */
export function Checkpoint({ n, when, note, onRestore }: CheckpointProps) {
  return (
    <div className="pc-checkpoint" role="separator" aria-label={`Checkpoint ${n}`}>
      <span className="pc-label">Checkpoint {String(n).padStart(2, "0")}</span>
      <span className="pc-meta">{when}{note && <> {"\u00B7"} {note}</>}</span>
      {onRestore && <Button variant="quiet" small icon="refresh" onClick={onRestore}>Restore</Button>}
    </div>
  );
}

// ---------------------------------------------------------------------------
// PC-46 Cite
// ---------------------------------------------------------------------------

export interface CiteProps {
  /** The source's number in the list at the foot. */
  n: number;
  /** Where it goes. */
  href: string;
  /** The source's name, for the tooltip and screen readers. */
  title: string;
}

/** A source marker in running text: its number in a small mono box, like a reference callout on a drawing. */
export function Cite({ n, href, title }: CiteProps) {
  return <a className="pc-cite" href={href} title={title} aria-label={`Source ${n}: ${title}`}>{n}</a>;
}

// ---------------------------------------------------------------------------
// PC-47 Disclosure and Show more
// ---------------------------------------------------------------------------

export interface DisclosureProps {
  /** The line that opens it: Tool calls, Sources, Older steps. */
  summary: React.ReactNode;
  /** Mono words at the right of the line: 6 calls. */
  meta?: React.ReactNode;
  defaultOpen?: boolean;
  /** Controlled: leave out to let it keep its own. */
  open?: boolean;
  onToggle?: (open: boolean) => void;
  children: React.ReactNode;
}

/** A line that folds away detail the person may want: a run's tool calls, older steps. A triangle turns when it opens. */
export function Disclosure({ summary, meta, defaultOpen = false, open, onToggle, children }: DisclosureProps) {
  const [own, setOwn] = React.useState(defaultOpen);
  const isOpen = open ?? own;
  const id = React.useId();
  const flip = () => { const next = !isOpen; if (open === undefined) setOwn(next); onToggle?.(next); };
  return (
    <div className="pc-disc" data-open={isOpen || undefined}>
      <button type="button" className="pc-disc__head" aria-expanded={isOpen} aria-controls={id} onClick={flip}>
        <span className="pc-disc__mark" aria-hidden="true">{"\u25B8"}</span>
        <span className="pc-disc__sum">{summary}</span>
        {meta && <span className="pc-meta">{meta}</span>}
      </button>
      <div className="pc-disc__body" id={id} hidden={!isOpen}>{children}</div>
    </div>
  );
}

export interface ShowMoreProps {
  items: React.ReactNode[];
  /** How many show before the button. Default 3. */
  limit?: number;
  /** What the items are, for the button: files, steps. Default "more". */
  noun?: string;
}

/** A list that shows its first few items and a quiet button for the rest: Show 9 more files. */
export function ShowMore({ items, limit = 3, noun }: ShowMoreProps) {
  const [all, setAll] = React.useState(false);
  const firstNew = React.useRef<HTMLLIElement>(null);
  const rest = items.length - limit;
  React.useEffect(() => { if (all) firstNew.current?.focus(); }, [all]);
  return (
    <div className="pc-more">
      <ul className="pc-more__list">
        {items.slice(0, all ? items.length : limit).map((it, i) => (
          <li key={i} ref={i === limit ? firstNew : undefined} tabIndex={i === limit ? -1 : undefined}>{it}</li>
        ))}
      </ul>
      {rest > 0 && (
        <button type="button" className="pc-more__btn" aria-expanded={all} onClick={() => setAll(a => !a)}>
          {all ? "Show fewer" : `Show ${rest} more${noun ? " " + noun : ""}`}
        </button>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// PC-48 Combobox
// ---------------------------------------------------------------------------

export interface ComboOption {
  value: string;
  label: string;
  /** Mono words at the right: a path, a count. */
  meta?: React.ReactNode;
  /** A heading the option sits under. Options with the same group are drawn together, in the order the groups first appear. */
  group?: string;
}

export interface ComboboxProps {
  /** The box's name for screen readers, when no Field label wraps it. */
  label?: string;
  options: ComboOption[];
  value: string | null;
  onChange: (value: string) => void;
  placeholder?: string;
  /** Words for an empty list. Default "No match". */
  empty?: React.ReactNode;
  /** Open with the list showing, before anyone types: a picker that sits in a sheet. */
  defaultOpen?: boolean;
  /** Take what's typed as the value when Enter is pressed with no row chosen: an address bar, a branch name. No row is active until you arrow to one. */
  freeText?: boolean;
  /** With freeText: the words at the list's foot. Default "Enter to use what you typed". */
  freeTextHint?: React.ReactNode;
  /** An icon at the left of the box: globe for an address bar. */
  icon?: IconName;
}

/** A box you type in to filter a long list, then pick with the arrows and Enter: a repository, a crew member, a file. Options can sit under group headings, and with freeText it also takes what you typed, like an address bar. */
export function Combobox({ label, options, value, onChange, placeholder, empty = "No match", defaultOpen = false, freeText = false,
  freeTextHint = "Enter to use what you typed", icon }: ComboboxProps) {
  const chosen = options.find(o => o.value === value);
  const shownValue = chosen?.label ?? (freeText ? value ?? "" : "");
  const [text, setText] = React.useState(shownValue);
  const [open, setOpen] = React.useState(defaultOpen);
  const [active, setActive] = React.useState(freeText ? -1 : 0);
  const id = React.useId();
  const q = text.trim().toLowerCase();
  const hits = !q || (chosen && text === chosen.label) ? options : options.filter(o => o.label.toLowerCase().includes(q) || (o.group ?? "").toLowerCase().includes(q));
  const order: string[] = [];
  hits.forEach(o => { const g = o.group ?? ""; if (!order.includes(g)) order.push(g); });
  const shown = order.flatMap(g => hits.filter(o => (o.group ?? "") === g));
  React.useEffect(() => { setText(shownValue); }, [shownValue]);
  const pick = (o: ComboOption) => { onChange(o.value); setText(o.label); setOpen(false); };
  const putBack = () => setText(shownValue);
  const onKey = (ev: React.KeyboardEvent<HTMLInputElement>) => {
    if (ev.key === "ArrowDown" || ev.key === "ArrowUp") {
      ev.preventDefault();
      if (!open) { setOpen(true); setActive(Math.max(freeText ? -1 : 0, shown.findIndex(o => o.value === value))); return; }
      const step = ev.key === "ArrowDown" ? 1 : -1, n = Math.max(1, shown.length);
      setActive(a => (a < 0 ? (step > 0 ? 0 : n - 1) : (a + step + n) % n));
    } else if (ev.key === "Enter") {
      if (open && active >= 0 && shown[active]) { ev.preventDefault(); pick(shown[active]); }
      else if (freeText && text.trim()) { ev.preventDefault(); onChange(text.trim()); setOpen(false); }
    } else if (ev.key === "Escape") {
      if (open) { ev.stopPropagation(); setOpen(false); putBack(); }
    }
  };
  const mark = (s: string) => {
    const at = q ? s.toLowerCase().indexOf(q) : -1;
    return at < 0 ? s : <>{s.slice(0, at)}<b>{s.slice(at, at + q.length)}</b>{s.slice(at + q.length)}</>;
  };
  return (
    <span className={cx("pc-combo", icon && "pc-combo--icon")} data-open={open || undefined}>
      {icon && <Icon name={icon} className="pc-combo__icon" />}
      <input className="pc-input pc-combo__input" role="combobox" aria-label={label} aria-expanded={open} aria-controls={id} aria-autocomplete="list"
        aria-activedescendant={open && active >= 0 && shown[active] ? id + "-" + active : undefined} value={text} placeholder={placeholder}
        onChange={e => { setText(e.target.value); setOpen(true); setActive(freeText ? -1 : 0); }} onKeyDown={onKey}
        onFocus={() => setOpen(true)} onBlur={() => { setOpen(false); if (!freeText) putBack(); }} />
      {!freeText && <Icon name="chevron" className="pc-combo__chev" />}
      <ul className="pc-combo__list" id={id} role="listbox" hidden={!open || (freeText && !q && !shown.length)} aria-label={label}>
        {shown.length === 0 && !freeText && <li className="pc-combo__empty" role="presentation">{empty}</li>}
        {shown.map((o, i) => (
          <React.Fragment key={o.value}>
            {o.group && (i === 0 || shown[i - 1].group !== o.group) && <li className="pc-combo__group" role="presentation">{o.group}</li>}
            <li id={id + "-" + i} role="option" aria-selected={o.value === value} data-active={i === active || undefined}
              className="pc-combo__opt" onMouseDown={e => { e.preventDefault(); pick(o); }} onMouseEnter={() => setActive(i)}>
              <Icon name="check" className="pc-tick" />
              <span className="pc-combo__label">{mark(o.label)}</span>
              {o.meta && <span className="pc-meta">{o.meta}</span>}
            </li>
          </React.Fragment>
        ))}
        {freeText && q && <li className="pc-combo__free" role="presentation"><Kbd>↵</Kbd>{freeTextHint}</li>}
      </ul>
    </span>
  );
}

// ---------------------------------------------------------------------------
// PC-50 Popover: anything that floats next to the thing that opened it
// ---------------------------------------------------------------------------

/** Which side of its anchor a floating part opens on, and which edge it lines up with. It flips to the other side when there's no room, and stays 8px inside the window. */
export type Placement = "top" | "bottom" | "left" | "right" | "top-start" | "top-end" | "bottom-start" | "bottom-end" | "left-start" | "left-end" | "right-start" | "right-end";

/** What a floating part is placed against: an element, a ref to one, or a point (a click, a caret, a text selection) in window coordinates. */
export type Anchor = Element | React.RefObject<Element | null> | { x: number; y: number; width?: number; height?: number } | null | undefined;

const FOCUSABLE = "a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex='-1']), [contenteditable='true']";

function anchorEl(a: Anchor): Element | null {
  if (!a) return null;
  if (typeof Element !== "undefined" && a instanceof Element) return a;
  if ("current" in a) return a.current;
  return null;
}

function anchorRect(a: Anchor): { left: number; top: number; right: number; bottom: number; width: number; height: number } | null {
  if (!a) return null;
  const el = anchorEl(a);
  if (el) return el.getBoundingClientRect();
  if ("current" in a || !("x" in a)) return null;
  const pt = a as { x: number; y: number; width?: number; height?: number };
  const w = pt.width ?? 0, h = pt.height ?? 0;
  return { left: pt.x, top: pt.y, right: pt.x + w, bottom: pt.y + h, width: w, height: h };
}

const OPPOSITE: Record<string, string> = { top: "bottom", bottom: "top", left: "right", right: "left" };

/** Works out where a box of w by h goes next to rect r. */
export function placeNear(r: { left: number; top: number; right: number; bottom: number; width: number; height: number },
  w: number, h: number, placement: Placement = "bottom-start", gap = 6) {
  const vw = window.innerWidth, vh = window.innerHeight, pad = 8;
  let [side, align = "center"] = placement.split("-");
  const fits = (s: string) => s === "bottom" ? r.bottom + gap + h <= vh - pad : s === "top" ? r.top - gap - h >= pad
    : s === "right" ? r.right + gap + w <= vw - pad : r.left - gap - w >= pad;
  if (!fits(side) && fits(OPPOSITE[side])) side = OPPOSITE[side];
  let x: number, y: number;
  if (side === "top" || side === "bottom") {
    y = side === "bottom" ? r.bottom + gap : r.top - gap - h;
    x = align === "start" ? r.left : align === "end" ? r.right - w : r.left + r.width / 2 - w / 2;
  } else {
    x = side === "right" ? r.right + gap : r.left - gap - w;
    y = align === "start" ? r.top : align === "end" ? r.bottom - h : r.top + r.height / 2 - h / 2;
  }
  x = Math.max(pad, Math.min(x, vw - w - pad));
  y = Math.max(pad, Math.min(y, vh - h - pad));
  return { x, y, side };
}

/** Keeps a fixed-position element next to its anchor while it's open: on scroll, on resize, and when its own size changes. */
export function useAnchored(box: React.RefObject<HTMLElement | null>, anchor: Anchor, open: boolean, placement: Placement = "bottom-start", gap = 6, matchWidth = false) {
  const update = React.useCallback(() => {
    const el = box.current, r = anchorRect(anchor);
    if (!el || !r) return;
    if (matchWidth) el.style.minWidth = r.width + "px";
    const p = placeNear(r, el.offsetWidth, el.offsetHeight, placement, gap);
    el.style.left = p.x + "px"; el.style.top = p.y + "px"; el.style.visibility = "visible";
    el.dataset.side = p.side;
  }, [box, anchor, placement, gap, matchWidth]);
  React.useLayoutEffect(() => {
    if (!open) return;
    update();
    window.addEventListener("scroll", update, true);
    window.addEventListener("resize", update);
    const ro = typeof ResizeObserver === "function" && box.current ? new ResizeObserver(update) : null;
    if (ro && box.current) ro.observe(box.current);
    return () => { window.removeEventListener("scroll", update, true); window.removeEventListener("resize", update); ro?.disconnect(); };
  }, [open, update]);
  return update;
}

export interface PopoverProps {
  open: boolean;
  /** Called with why it closed: Escape, a press outside it, or a pick inside it (a menu row). */
  onClose: (why: "escape" | "outside" | "pick") => void;
  /** What it opens next to. A press on the anchor itself doesn't count as outside. */
  anchor: Anchor;
  /** bottom-start by default. */
  placement?: Placement;
  /** Space between the anchor and the panel, in px. Default 6. */
  gap?: number;
  /** At least as wide as the anchor: a select's list. */
  matchWidth?: boolean;
  /** Move focus into the panel when it opens. Default true; a suggestion list under a text box leaves focus where it is. */
  initialFocus?: boolean;
  /** Draw the plate (surface, float line, padding). Leave off when the child is already a Menu. */
  plate?: boolean;
  /** Close when a menu row inside is pressed. Default true. */
  closeOnPick?: boolean;
  role?: string;
  label?: string;
  id?: string;
  className?: string;
  children: React.ReactNode;
}

/** Floats next to its anchor and stays there: it flips when there's no room, closes on Escape or a press outside, and gives focus back to its button. Menu, ModelPicker, AttachMenu and the pickers sit in one. */
export function Popover({ open, onClose, anchor, placement = "bottom-start", gap = 6, matchWidth, initialFocus = true, plate,
  closeOnPick = true, role, label, id, className, children }: PopoverProps) {
  const box = React.useRef<HTMLDivElement>(null);
  const close = React.useRef(onClose); close.current = onClose;
  useAnchored(box, anchor, open, placement, gap, matchWidth);
  React.useEffect(() => {
    if (!open) return;
    const down = (e: PointerEvent) => {
      const t = e.target as Node;
      if (box.current?.contains(t) || anchorEl(anchor)?.contains(t)) return;
      close.current("outside");
    };
    document.addEventListener("pointerdown", down, true);
    if (initialFocus) box.current?.querySelector<HTMLElement>(FOCUSABLE)?.focus();
    return () => document.removeEventListener("pointerdown", down, true);
  }, [open, anchor, initialFocus]);
  if (!open) return null;
  const giveBack = () => { const a = anchorEl(anchor) as HTMLElement | null; a?.focus?.(); };
  return (
    <div ref={box} id={id} role={role} aria-label={label} className={cx("pc-pop", plate && "pc-pop--plate", className)} style={{ visibility: "hidden" }}
      onKeyDown={e => { if (e.key === "Escape") { e.stopPropagation(); close.current("escape"); giveBack(); } }}
      onClick={e => { if (closeOnPick && (e.target as Element).closest?.(".pc-menu__item:not(:disabled)")) { close.current("pick"); giveBack(); } }}>
      {children}
    </div>
  );
}

export interface MenuButtonProps extends Omit<ButtonProps, "children" | "onClick"> {
  /** The button's words. A chevron follows them. */
  children: React.ReactNode;
  /** MenuItems, MenuLabels and MenuSeparators. */
  menu: React.ReactNode;
  /** The menu's name for screen readers. */
  menuLabel?: string;
  placement?: Placement;
  defaultOpen?: boolean;
}

/** A button that opens a Menu next to itself. Down arrow opens it too; Escape and a pick put focus back on the button. */
export function MenuButton({ children, menu, menuLabel, placement = "bottom-start", defaultOpen = false, ...button }: MenuButtonProps) {
  const [open, setOpen] = React.useState(defaultOpen);
  const btn = React.useRef<HTMLButtonElement>(null);
  const id = React.useId();
  return (
    <>
      <Button ref={btn} {...button} aria-haspopup="menu" aria-expanded={open} aria-controls={open ? id : undefined}
        onClick={() => setOpen(o => !o)} onKeyDown={e => { if (e.key === "ArrowDown" && !open) { e.preventDefault(); setOpen(true); } }}>
        {children}<Icon name="chevron" />
      </Button>
      <Popover open={open} onClose={() => setOpen(false)} anchor={btn} placement={placement} id={id} initialFocus={!defaultOpen}>
        <Menu label={menuLabel}>{menu}</Menu>
      </Popover>
    </>
  );
}

// ---------------------------------------------------------------------------
// PC-51 Context menu
// ---------------------------------------------------------------------------

export interface ContextMenuProps {
  /** What the menu is for: the bookmarks bar, a row. */
  children: React.ReactNode;
  /** MenuItems. */
  menu: React.ReactNode;
  label?: string;
  className?: string;
}

/** A Menu that opens where the right click (or long press) landed, and from the keyboard with Shift+F10 or the menu key. */
export function ContextMenu({ children, menu, label, className }: ContextMenuProps) {
  const [at, setAt] = React.useState<{ x: number; y: number } | null>(null);
  const from = React.useRef<HTMLElement | null>(null);
  return (
    <div className={cx("pc-ctx", className)}
      onContextMenu={e => { e.preventDefault(); from.current = e.target as HTMLElement; setAt({ x: e.clientX, y: e.clientY }); }}
      onKeyDown={e => {
        if ((e.key === "F10" && e.shiftKey) || e.key === "ContextMenu") {
          e.preventDefault(); from.current = e.target as HTMLElement;
          const r = from.current.getBoundingClientRect(); setAt({ x: r.left + 8, y: r.bottom });
        }
      }}>
      {children}
      <Popover open={!!at} anchor={at} placement="bottom-start" gap={2}
        onClose={why => { setAt(null); if (why !== "outside") from.current?.focus?.(); }}>
        <Menu label={label}>{menu}</Menu>
      </Popover>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Modals: one stack for Dialog, Confirm, Palette, Overlay and a modal Sheet
// ---------------------------------------------------------------------------

const modalStack: number[] = [];
const modalSubs = new Set<() => void>();
let modalSeq = 0;
const tellModals = () => modalSubs.forEach(f => f());

/** Puts a modal on the stack. Only the top one takes Escape and keeps Tab inside itself; the ones under it go inert. Focus goes back where it was when it closes. Returns its depth (0 for the first). */
export function useModal(box: React.RefObject<HTMLElement | null>, onClose: () => void, active = true) {
  const me = React.useRef(0);
  if (!me.current) me.current = ++modalSeq;
  const close = React.useRef(onClose); close.current = onClose;
  const [depth, setDepth] = React.useState(0);
  React.useEffect(() => {
    if (!active) return;
    const id = me.current, before = document.activeElement as HTMLElement | null;
    modalStack.push(id);
    const sync = () => {
      const top = modalStack[modalStack.length - 1] === id;
      setDepth(modalStack.indexOf(id));
      const el = box.current as (HTMLElement & { inert?: boolean }) | null;
      if (el) { el.inert = !top; if (top) el.removeAttribute("aria-hidden"); else el.setAttribute("aria-hidden", "true"); }
    };
    modalSubs.add(sync); tellModals();
    const key = (e: KeyboardEvent) => {
      if (modalStack[modalStack.length - 1] !== id || !box.current) return;
      if (e.key === "Escape") { e.preventDefault(); close.current(); return; }
      if (e.key !== "Tab") return;
      const all = Array.from(box.current.querySelectorAll<HTMLElement>(FOCUSABLE)).filter(n => n.offsetParent !== null || n === document.activeElement);
      if (!all.length) { e.preventDefault(); box.current.focus(); return; }
      const first = all[0], last = all[all.length - 1], now = document.activeElement;
      if (e.shiftKey && (now === first || !box.current.contains(now))) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && (now === last || !box.current.contains(now))) { e.preventDefault(); first.focus(); }
    };
    document.addEventListener("keydown", key);
    return () => {
      document.removeEventListener("keydown", key);
      const at = modalStack.indexOf(id); if (at >= 0) modalStack.splice(at, 1);
      modalSubs.delete(sync); tellModals();
      if (before && document.contains(before)) before.focus?.();
    };
  }, [active, box]);
  return depth;
}

// ---------------------------------------------------------------------------
// PC-52 Overlay: full screen
// ---------------------------------------------------------------------------

export interface OverlayProps {
  title: React.ReactNode;
  /** A mono id before the title. */
  no?: React.ReactNode;
  onClose: () => void;
  /** Buttons in the head, before Close. */
  actions?: React.ReactNode;
  /** A column down the left: usually a NavList of the overlay's own pages. */
  nav?: React.ReactNode;
  children: React.ReactNode;
  /** Fill the nearest positioned parent instead of the window: a preview, a frame. */
  contained?: boolean;
}

/** A whole screen over the app for a place you go and come back from: Settings, Orbit, Trail, Constellation, Standup. Page-coloured, a ruled head with Close and Esc, and an optional nav down the left. */
export function Overlay({ title, no, onClose, actions, nav, children, contained }: OverlayProps) {
  const box = React.useRef<HTMLDivElement>(null);
  const id = React.useId();
  useModal(box, onClose);
  React.useEffect(() => { (box.current?.querySelector(".pc-overlay__body")?.querySelector<HTMLElement>(FOCUSABLE) ?? box.current)?.focus(); }, []);
  return (
    <div ref={box} className={cx("pc-overlay", contained && "pc-overlay--contained")} role="dialog" aria-modal="true" aria-labelledby={id} tabIndex={-1}>
      <header className="pc-overlay__head">
        {no !== undefined && <span className="pc-no">{no}</span>}
        <h1 className="pc-overlay__title" id={id}>{title}</h1>
        <div className="pc-overlay__actions">{actions}<Button variant="quiet" small icon="x" onClick={onClose} kbd="Esc">Close</Button></div>
      </header>
      <div className="pc-overlay__main">
        {nav && <nav className="pc-overlay__nav">{nav}</nav>}
        <div className="pc-overlay__body">{children}</div>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// PC-53 Sheet: a side drawer with no crew member
// ---------------------------------------------------------------------------

export interface SheetProps {
  title: React.ReactNode;
  no?: React.ReactNode;
  /** Mono facts under the title: size, kind, when. */
  meta?: React.ReactNode[];
  onClose: () => void;
  /** right (default) or left. */
  side?: "right" | "left";
  /** Width in px. Default 480. */
  width?: number;
  /** Buttons in the head, before Close. */
  actions?: React.ReactNode;
  tabs?: React.ReactNode;
  foot?: React.ReactNode;
  /** Fade the page and hold focus inside, like a Dialog. Default false: the page stays usable beside it. */
  modal?: boolean;
  children?: React.ReactNode;
}

/** A panel in from the side for a file, a ticket or a feed item. The Drawer's frame without the crew member's square. */
export function Sheet({ title, no, meta, onClose, side = "right", width = 480, actions, tabs, foot, modal, children }: SheetProps) {
  const box = React.useRef<HTMLElement>(null);
  const id = React.useId();
  useModal(box, onClose, !!modal);
  return (
    <>
      {modal && <div className="pc-scrim" onClick={onClose} />}
      <aside ref={box} className="pc-sheet" data-side={side} style={{ width }} role={modal ? "dialog" : "complementary"} aria-modal={modal || undefined}
        aria-labelledby={id} tabIndex={-1} onKeyDown={e => { if (!modal && e.key === "Escape") onClose(); }}>
        <header className="pc-sheet__head">
          <div className="pc-sheet__titles">
            {no !== undefined && <span className="pc-no">{no}</span>}
            <h2 className="pc-sheet__title" id={id}>{title}</h2>
            {meta && meta.length > 0 && <div className="pc-drawer__meta">{meta.map((m, i) => <span key={i}>{m}</span>)}</div>}
          </div>
          {actions}
          <Button variant="quiet" icon="x" aria-label="Close" onClick={onClose} />
        </header>
        {tabs}
        <div className="pc-sheet__body">{children}</div>
        {foot && <footer className="pc-sheet__foot">{foot}</footer>}
      </aside>
    </>
  );
}

// ---------------------------------------------------------------------------
// PC-54 Selection toolbar
// ---------------------------------------------------------------------------

export interface SelectionToolbarProps {
  /** The words people select from. */
  children: React.ReactNode;
  /** The buttons, given the selected words and a way to clear the selection. Small quiet Buttons, two to four. */
  actions: (text: string, clear: () => void) => React.ReactNode;
  label?: string;
}

/** A short row of buttons that floats over words you've selected: Pick to note, Copy, Ask. It goes when the selection does. */
export function SelectionToolbar({ children, actions, label = "Selection" }: SelectionToolbarProps) {
  const wrap = React.useRef<HTMLDivElement>(null);
  const [sel, setSel] = React.useState<{ text: string; at: { x: number; y: number; width: number; height: number } } | null>(null);
  React.useEffect(() => {
    const on = () => {
      const s = document.getSelection();
      if (!s || s.isCollapsed || !s.rangeCount) { setSel(null); return; }
      const r = s.getRangeAt(0);
      if (!wrap.current?.contains(r.commonAncestorContainer)) { setSel(null); return; }
      const text = s.toString().trim(), b = r.getBoundingClientRect();
      setSel(text ? { text, at: { x: b.left, y: b.top, width: b.width, height: b.height } } : null);
    };
    document.addEventListener("selectionchange", on);
    return () => document.removeEventListener("selectionchange", on);
  }, []);
  const clear = () => { document.getSelection()?.removeAllRanges(); setSel(null); };
  return (
    <div ref={wrap} className="pc-seltool-wrap">
      {children}
      <Popover open={!!sel} anchor={sel?.at} placement="top" initialFocus={false} closeOnPick={false} role="toolbar" label={label}
        className="pc-seltool" onClose={why => { if (why === "escape") clear(); }}>
        <div onMouseDown={e => e.preventDefault()} className="pc-seltool__row">{sel && actions(sel.text, clear)}</div>
      </Popover>
    </div>
  );
}

// ---------------------------------------------------------------------------
// PC-55 Slider
// ---------------------------------------------------------------------------

export interface SliderProps {
  value: number;
  onChange: (value: number) => void;
  min?: number;
  max?: number;
  step?: number;
  /** Its name for screen readers, when no Field label wraps it. */
  label?: string;
  /** How the value reads at the right, in mono: 14 px, 0:42, 80%. Return null to hide it. */
  format?: (value: number) => React.ReactNode;
  /** Ticks under the track, with optional mono labels. */
  marks?: Array<number | { value: number; label: React.ReactNode }>;
  disabled?: boolean;
  id?: string;
}

/** A ruled track filled with the accent up to a square handle, its value in mono at the right. Arrow keys step, Page keys jump, Home and End go to the ends. */
export function Slider({ value, onChange, min = 0, max = 100, step = 1, label, format, marks, disabled, id }: SliderProps) {
  const span = max - min || 1;
  const at = (v: number) => Math.max(0, Math.min(100, ((v - min) / span) * 100));
  const shown = format ? format(value) : value;
  const pos = (p: number) => `calc(${p}% + ${(7 - p * 0.14).toFixed(2)}px)`;
  return (
    <span className={cx("pc-slider", marks && "pc-slider--marks")} style={{ "--pct": at(value) + "%" } as React.CSSProperties}>
      <input type="range" className="pc-slider__input" id={id} min={min} max={max} step={step} value={value} disabled={disabled}
        aria-label={label} aria-valuetext={typeof shown === "string" ? shown : undefined} onChange={e => onChange(Number(e.target.value))} />
      {shown !== null && <output className="pc-slider__value">{shown}</output>}
      {marks && (
        <span className="pc-slider__marks" aria-hidden="true">
          {marks.map(m => { const v = typeof m === "number" ? m : m.value; const l = typeof m === "number" ? null : m.label;
            return <span key={v} className="pc-slider__mark" style={{ left: pos(at(v)) }}>{l}</span>; })}
        </span>
      )}
    </span>
  );
}

// ---------------------------------------------------------------------------
// PC-56 Time input
// ---------------------------------------------------------------------------

export interface TimeInputProps {
  /** 24-hour "HH:MM", whatever the display. */
  value: string;
  onChange: (value: string) => void;
  label?: string;
  /** Show 1:30 PM instead of 13:30. Default true. */
  hour12?: boolean;
  /** Minutes per arrow press on the minutes. Default 5. */
  step?: number;
  disabled?: boolean;
}

/** A time in one box, as hour, minute and AM/PM parts in mono. Arrows change the focused part, digits type it, A and P set the half of the day, left and right move between parts. */
export function TimeInput({ value, onChange, label = "Time", hour12 = true, step = 5, disabled }: TimeInputProps) {
  const [h, m] = (/^\d{1,2}:\d{2}$/.test(value) ? value : "00:00").split(":").map(Number);
  const typed = React.useRef({ part: "", text: "", at: 0 });
  const parts = React.useRef<Array<HTMLSpanElement | null>>([]);
  const set = (hh: number, mm: number) => onChange(String((hh + 24) % 24).padStart(2, "0") + ":" + String((mm + 60) % 60).padStart(2, "0"));
  const pm = h >= 12, shownH = hour12 ? ((h + 11) % 12) + 1 : h;
  const move = (i: number, d: number) => parts.current[i + d]?.focus();
  const key = (part: "h" | "m" | "p", i: number) => (e: React.KeyboardEvent) => {
    if (disabled) return;
    const k = e.key;
    if (k === "ArrowLeft" || k === "ArrowRight") { e.preventDefault(); move(i, k === "ArrowLeft" ? -1 : 1); return; }
    if (k === "ArrowUp" || k === "ArrowDown") {
      e.preventDefault(); const d = k === "ArrowUp" ? 1 : -1;
      if (part === "h") set(h + d, m);
      else if (part === "m") { const n = Math.round((m + d * step) / step) * step; set(h, ((n % 60) + 60) % 60); }
      else set(h + 12, m);
      return;
    }
    if (part === "p" && /^[ap]$/i.test(k)) { e.preventDefault(); const want = k.toLowerCase() === "p"; if (want !== pm) set(h + 12, m); return; }
    if (/^\d$/.test(k) && part !== "p") {
      e.preventDefault();
      const t = typed.current, now = Date.now();
      t.text = (t.part === part && now - t.at < 1200 ? t.text : "") + k; t.part = part; t.at = now;
      let n = Number(t.text);
      if (part === "h") {
        if (hour12) { n = Math.min(12, Math.max(n, t.text.length > 1 ? 1 : 0)); set(n === 0 ? h : (n % 12) + (pm ? 12 : 0), m); }
        else set(Math.min(23, n), m);
        if (t.text.length > 1 || n > (hour12 ? 1 : 2)) { t.text = ""; move(i, 1); }
      } else {
        set(h, Math.min(59, n));
        if (t.text.length > 1 || n > 5) { t.text = ""; if (hour12) move(i, 1); }
      }
    }
  };
  const seg = (part: "h" | "m" | "p", i: number, text: string, name: string, now: number, lo: number, hi: number) => (
    <span ref={el => { parts.current[i] = el; }} className="pc-time__part" role="spinbutton" tabIndex={disabled ? -1 : 0} aria-label={name}
      aria-valuenow={now} aria-valuemin={lo} aria-valuemax={hi} aria-valuetext={text} onKeyDown={key(part, i)}>{text}</span>
  );
  return (
    <span className="pc-input pc-time" role="group" aria-label={label} aria-disabled={disabled || undefined}>
      {seg("h", 0, hour12 ? String(shownH) : String(h).padStart(2, "0"), "Hours", shownH, hour12 ? 1 : 0, hour12 ? 12 : 23)}
      <span className="pc-time__colon" aria-hidden="true">:</span>
      {seg("m", 1, String(m).padStart(2, "0"), "Minutes", m, 0, 59)}
      {hour12 && seg("p", 2, pm ? "PM" : "AM", "AM or PM", pm ? 1 : 0, 0, 1)}
      <Icon name="clock" className="pc-time__icon" />
    </span>
  );
}

// ---------------------------------------------------------------------------
// PC-57 Swatch picker
// ---------------------------------------------------------------------------

export interface Swatch {
  value: string;
  label: string;
  /** Any CSS colour, or a token: var(--c-scout). */
  color: string;
}

/** The crew colours, as swatches. */
export const CREW_SWATCHES: Swatch[] = (["quartermaster", "scout", "scribe", "artificer", "warden", "wizard", "other"] as Crew[])
  .map(c => ({ value: c, label: c === "other" ? "Other" : c[0].toUpperCase() + c.slice(1), color: `var(--c-${c})` }));

export interface SwatchPickerProps {
  /** Default: the crew colours. */
  options?: Swatch[];
  value: string;
  onChange: (value: string) => void;
  label: string;
  /** Square size in px. Default 28. */
  size?: number;
  /** Say the chosen colour's name at the end of the row. Default true. */
  showName?: boolean;
}

/** A row of colour squares to pick one: a crew member's colour, an accent. The chosen one gets a 2px ring in the text colour and its name is said beside the row, so colour isn't the only sign. */
export function SwatchPicker({ options = CREW_SWATCHES, value, onChange, label, size = 28, showName = true }: SwatchPickerProps) {
  const refs = React.useRef<Array<HTMLButtonElement | null>>([]);
  const at = Math.max(0, options.findIndex(o => o.value === value));
  const go = (i: number) => { const n = (i + options.length) % options.length; onChange(options[n].value); refs.current[n]?.focus(); };
  return (
    <span className="pc-swatches">
      <span role="radiogroup" aria-label={label} className="pc-swatches__row" onKeyDown={e => {
        const d = e.key === "ArrowRight" || e.key === "ArrowDown" ? 1 : e.key === "ArrowLeft" || e.key === "ArrowUp" ? -1 : 0;
        if (d) { e.preventDefault(); go(at + d); }
      }}>
        {options.map((o, i) => (
          <button key={o.value} ref={el => { refs.current[i] = el; }} type="button" role="radio" aria-checked={o.value === value} aria-label={o.label}
            tabIndex={i === at ? 0 : -1} className="pc-swatch" style={{ width: size, height: size, background: o.color }} onClick={() => onChange(o.value)} />
        ))}
      </span>
      {showName && <span className="pc-meta" aria-hidden="true">{options[at]?.label}</span>}
    </span>
  );
}

// ---------------------------------------------------------------------------
// PC-58 File drop
// ---------------------------------------------------------------------------

export interface FileDropProps {
  onFiles: (files: File[]) => void;
  /** As on an input: image/*, .zip. */
  accept?: string;
  multiple?: boolean;
  /** Big words in the well. */
  title?: React.ReactNode;
  /** What goes in, how big. */
  hint?: React.ReactNode;
  buttonLabel?: string;
  /** Just the button, still taking a drop: a toolbar's or composer's Attach. */
  compact?: boolean;
  disabled?: boolean;
}

/** A well to drop files on, with a button that opens the picker. While files hang over it the dashed edge turns into a 2px accent line. */
export function FileDrop({ onFiles, accept, multiple = true, title = "Drop files here", hint, buttonLabel = "Choose files", compact, disabled }: FileDropProps) {
  const input = React.useRef<HTMLInputElement>(null);
  const [over, setOver] = React.useState(false);
  const depth = React.useRef(0);
  const hasFiles = (e: React.DragEvent) => Array.from(e.dataTransfer?.types ?? []).includes("Files");
  const drag = {
    onDragEnter: (e: React.DragEvent) => { if (disabled || !hasFiles(e)) return; e.preventDefault(); depth.current++; setOver(true); },
    onDragOver: (e: React.DragEvent) => { if (disabled || !hasFiles(e)) return; e.preventDefault(); e.dataTransfer.dropEffect = "copy"; },
    onDragLeave: () => { depth.current = Math.max(0, depth.current - 1); if (!depth.current) setOver(false); },
    onDrop: (e: React.DragEvent) => {
      if (disabled || !hasFiles(e)) return; e.preventDefault(); depth.current = 0; setOver(false);
      const files = Array.from(e.dataTransfer.files); if (files.length) onFiles(multiple ? files : files.slice(0, 1));
    },
  };
  const picker = <input ref={input} type="file" hidden accept={accept} multiple={multiple} disabled={disabled}
    onChange={e => { const f = Array.from(e.target.files ?? []); if (f.length) onFiles(f); e.target.value = ""; }} />;
  if (compact) return (
    <span className={cx("pc-drop", "pc-drop--compact")} data-over={over || undefined} {...drag}>
      <Button variant="quiet" small icon="plus" disabled={disabled} onClick={() => input.current?.click()}>{buttonLabel}</Button>{picker}
    </span>
  );
  return (
    <div className="pc-drop" data-over={over || undefined} aria-disabled={disabled || undefined} {...drag}>
      <Icon name="file" className="pc-drop__icon" />
      <span className="pc-drop__title">{over ? "Let go to add them" : title}</span>
      {hint && <span className="pc-hint">{hint}</span>}
      <Button small disabled={disabled} onClick={() => input.current?.click()}>{buttonLabel}</Button>
      {picker}
    </div>
  );
}

// ---------------------------------------------------------------------------
// PC-59 Tag
// ---------------------------------------------------------------------------

export interface TagProps {
  children: React.ReactNode;
  /** A small square before the words, in any colour or token. */
  color?: string;
  /** Shorthand for a crew member's colour. */
  crew?: Crew;
  /** Shows an × to take the tag off. */
  onRemove?: () => void;
  /** Makes the tag a filter you can press. */
  onClick?: () => void;
  /** With onClick: the filter is on. */
  selected?: boolean;
  title?: string;
}

/** A label that names a thing, not a state: a ticket's label, a note's topic, a workspace, a release line. Ruled, one corner, muted words. A state is a Stamp. */
export function Tag({ children, color, crew, onRemove, onClick, selected, title }: TagProps) {
  const dot = (color || crew) && <span className="pc-tag__dot" style={{ background: color ?? `var(--c-${crew})` }} aria-hidden="true" />;
  const words = typeof children === "string" ? children : "tag";
  if (onClick) return (
    <button type="button" className="pc-tag pc-tag--button" aria-pressed={selected} title={title} onClick={onClick}>{dot}<span>{children}</span></button>
  );
  return (
    <span className="pc-tag" title={title}>{dot}<span>{children}</span>
      {onRemove && <button type="button" className="pc-tag__x" aria-label={"Remove " + words} onClick={onRemove}><Icon name="x" /></button>}
    </span>
  );
}

/** A wrapping row of Tags, as a list. */
export function TagList({ children, label }: { children: React.ReactNode; label?: string }) {
  return <ul className="pc-tags" aria-label={label}>{React.Children.map(children, (c, i) => c && <li key={i}>{c}</li>)}</ul>;
}

// ---------------------------------------------------------------------------
// PC-60 Rich input: a message box with @ and / suggestions
// ---------------------------------------------------------------------------

export interface Suggestion {
  id: string;
  label: string;
  /** Mono words at the right: a role, what the command does. */
  meta?: React.ReactNode;
  icon?: IconName;
  /** Shows the crew member's square. */
  crew?: Crew;
}

export interface RichToken { kind: "mention" | "command"; id: string; label: string }
export interface RichValue { text: string; tokens: RichToken[] }
export interface RichInputHandle { clear(): void; focus(): void; value(): RichValue }

export interface RichInputProps {
  /** Offered after @: the crew, people. */
  mentions?: Suggestion[];
  /** Offered after / at the start of a line. */
  commands?: Suggestion[];
  placeholder?: string;
  label?: string;
  defaultValue?: string;
  onChange?: (value: RichValue) => void;
  /** ⌘↵ or Ctrl↵. */
  onSubmit?: (value: RichValue) => void;
  /** Tallest it grows before it scrolls, in px. Default 240. */
  maxHeight?: number;
  /** Focus it on mount, caret at the end, and offer suggestions if the text ends in a trigger. */
  autoFocus?: boolean;
  className?: string;
}

function readRich(root: HTMLElement | null): RichValue {
  const tokens: RichToken[] = [];
  let text = "";
  const walk = (n: Node) => {
    n.childNodes.forEach(c => {
      if (c.nodeType === 3) text += (c.textContent ?? "").replace(/ /g, " ");
      else if (c instanceof HTMLElement) {
        if (c.dataset.token) { tokens.push({ kind: c.dataset.token as RichToken["kind"], id: c.dataset.id ?? "", label: c.dataset.label ?? "" }); text += c.textContent; }
        else if (c.tagName === "BR") text += "\n";
        else { if (c.tagName === "DIV" && text && !text.endsWith("\n")) text += "\n"; walk(c); }
      }
    });
  };
  if (root) walk(root);
  return { text, tokens };
}

/** The message box the app actually has: it grows with the text, and @ or / opens a list of crew or commands right at the caret. A pick goes in as a token that deletes as one piece. */
export const RichInput = React.forwardRef<RichInputHandle, RichInputProps>(function RichInput(
  { mentions = [], commands = [], placeholder, label = "Message", defaultValue, onChange, onSubmit, maxHeight = 240, autoFocus, className }, ref) {
  const box = React.useRef<HTMLDivElement>(null);
  const [q, setQ] = React.useState<{ kind: "mention" | "command"; text: string; node: Text; start: number; end: number; at: { x: number; y: number; width: number; height: number } } | null>(null);
  const [active, setActive] = React.useState(0);
  const [empty, setEmpty] = React.useState(!defaultValue);
  const id = React.useId();
  const list = q ? (q.kind === "mention" ? mentions : commands).filter(s => s.label.toLowerCase().includes(q.text.toLowerCase())).slice(0, 8) : [];
  const emit = () => { const v = readRich(box.current); setEmpty(!v.text.trim()); onChange?.(v); };
  const look = () => {
    const s = document.getSelection();
    if (!s || !s.isCollapsed || !s.anchorNode || s.anchorNode.nodeType !== 3 || !box.current?.contains(s.anchorNode)) { setQ(null); return; }
    const node = s.anchorNode as Text, end = s.anchorOffset, before = (node.textContent ?? "").slice(0, end);
    const m = before.match(/(^|[\s ])([@/])([\w.-]*)$/);
    if (!m) { setQ(null); return; }
    const kind = m[2] === "@" ? "mention" : "command";
    const start = end - m[3].length - 1, r = document.createRange();
    if (kind === "command") {
      r.setStart(box.current!, 0); r.setEnd(node, start);
      if ((r.toString().split("\n").pop() ?? "").trim()) { setQ(null); return; }
    }
    r.setStart(node, start); r.setEnd(node, end);
    const b = r.getBoundingClientRect();
    setQ(old => { if (!old || old.text !== m[3] || old.kind !== kind) setActive(0); return { kind, text: m[3], node, start, end, at: { x: b.left, y: b.top, width: b.width, height: b.height } }; });
  };
  const pick = (sug: Suggestion) => {
    if (!q) return;
    const r = document.createRange(); r.setStart(q.node, q.start); r.setEnd(q.node, Math.min(q.end, q.node.length)); r.deleteContents();
    const t = document.createElement("span");
    t.className = "pc-token"; t.contentEditable = "false"; t.dataset.token = q.kind; t.dataset.id = sug.id; t.dataset.label = sug.label;
    if (sug.crew) t.dataset.crew = sug.crew;
    t.textContent = (q.kind === "mention" ? "@" : "/") + sug.label;
    const space = document.createTextNode(" ");
    r.insertNode(space); r.insertNode(t);
    const s = document.getSelection(); const c = document.createRange(); c.setStart(space, 1); c.collapse(true); s?.removeAllRanges(); s?.addRange(c);
    setQ(null); emit();
  };
  React.useImperativeHandle(ref, () => ({
    clear: () => { if (box.current) box.current.innerHTML = ""; setQ(null); emit(); },
    focus: () => box.current?.focus(),
    value: () => readRich(box.current),
  }));
  React.useEffect(() => {
    if (defaultValue && box.current) box.current.textContent = defaultValue;
    if (autoFocus && box.current) {
      box.current.focus();
      const s = document.getSelection(), r = document.createRange(), last = box.current.lastChild;
      if (last && last.nodeType === 3) { r.setStart(last, (last.textContent ?? "").length); r.collapse(true); s?.removeAllRanges(); s?.addRange(r); look(); }
    }
  }, []);
  const onKey = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (q && list.length) {
      if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); setActive(a => (a + (e.key === "ArrowDown" ? 1 : -1) + list.length) % list.length); return; }
      if (e.key === "Enter" || e.key === "Tab") { e.preventDefault(); pick(list[Math.min(active, list.length - 1)]); return; }
      if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); setQ(null); return; }
    }
    if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) { e.preventDefault(); onSubmit?.(readRich(box.current)); }
  };
  const open = !!q && list.length > 0;
  return (
    <div className={cx("pc-rich", className)}>
      <div ref={box} className="pc-rich__box" contentEditable suppressContentEditableWarning role="textbox" aria-multiline="true" aria-label={label}
        aria-autocomplete="list" aria-expanded={open} aria-controls={open ? id : undefined} aria-activedescendant={open ? `${id}-${active}` : undefined}
        data-placeholder={placeholder} data-empty={empty || undefined} style={{ maxHeight }}
        onInput={() => { emit(); look(); }} onKeyDown={onKey} onKeyUp={e => { if (!["ArrowDown", "ArrowUp", "Enter", "Tab", "Escape"].includes(e.key)) look(); }}
        onClick={look} onBlur={() => setTimeout(() => setQ(null), 120)}
        onPaste={e => { e.preventDefault(); document.execCommand("insertText", false, e.clipboardData.getData("text/plain")); }} />
      <Popover open={open} anchor={q?.at} placement="top-start" initialFocus={false} closeOnPick={false} onClose={() => setQ(null)}>
        <ul className="pc-suggest" role="listbox" id={id} aria-label={q?.kind === "command" ? "Commands" : "Crew"}>
          {list.map((s, i) => (
            <li key={s.id} id={`${id}-${i}`} role="option" aria-selected={i === active} className="pc-suggest__opt"
              onMouseDown={e => { e.preventDefault(); pick(s); }} onMouseEnter={() => setActive(i)}>
              {s.crew ? <span className="pc-suggest__mark" data-crew={s.crew} /> : s.icon ? <Icon name={s.icon} /> : <span className="pc-suggest__sigil">{q?.kind === "command" ? "/" : "@"}</span>}
              <span className="pc-suggest__label">{s.label}</span>
              {s.meta && <span className="pc-meta">{s.meta}</span>}
            </li>
          ))}
        </ul>
      </Popover>
    </div>
  );
});

// ---------------------------------------------------------------------------
// PC-61 Split pane
// ---------------------------------------------------------------------------

export interface SplitPaneProps {
  /** The two panes. */
  children: [React.ReactNode, React.ReactNode];
  /** row (side by side, default) or column (one above the other). */
  direction?: "row" | "column";
  /** The first pane's share, in percent. Default 50. */
  defaultSize?: number;
  min?: number;
  max?: number;
  /** The handle's name for screen readers. */
  label?: string;
  onResize?: (percent: number) => void;
  className?: string;
  style?: React.CSSProperties;
}

/** Two panes with a handle between them: drag it, or focus it and use the arrows (Shift for bigger steps). Enter folds the first pane to its smallest and back; a double click puts it back where it started. */
export function SplitPane({ children, direction = "row", defaultSize = 50, min = 15, max = 85, label = "Resize panes", onResize, className, style }: SplitPaneProps) {
  const [size, setSize] = React.useState(defaultSize);
  const [dragging, setDragging] = React.useState(false);
  const wrap = React.useRef<HTMLDivElement>(null);
  const was = React.useRef(defaultSize);
  const set = (p: number) => { const v = Math.max(min, Math.min(max, p)); setSize(v); onResize?.(v); };
  const row = direction === "row";
  const fromPointer = (e: React.PointerEvent) => {
    const r = wrap.current?.getBoundingClientRect(); if (!r) return;
    set(row ? ((e.clientX - r.left) / r.width) * 100 : ((e.clientY - r.top) / r.height) * 100);
  };
  return (
    <div ref={wrap} className={cx("pc-pane", className)} data-dir={direction} data-dragging={dragging || undefined} style={style}>
      <div className="pc-pane__a" style={{ flexBasis: size + "%" }}>{children[0]}</div>
      <div className="pc-pane__handle" role="separator" tabIndex={0} aria-label={label} aria-orientation={row ? "vertical" : "horizontal"}
        aria-valuenow={Math.round(size)} aria-valuemin={min} aria-valuemax={max}
        onPointerDown={e => { e.preventDefault(); (e.target as Element).setPointerCapture(e.pointerId); setDragging(true); }}
        onPointerMove={e => { if (dragging) fromPointer(e); }}
        onPointerUp={e => { setDragging(false); (e.target as Element).releasePointerCapture?.(e.pointerId); }}
        onDoubleClick={() => set(defaultSize)}
        onKeyDown={e => {
          const back = row ? "ArrowLeft" : "ArrowUp", fwd = row ? "ArrowRight" : "ArrowDown", step = e.shiftKey ? 10 : 2;
          if (e.key === back || e.key === fwd) { e.preventDefault(); set(size + (e.key === fwd ? step : -step)); }
          else if (e.key === "Home") { e.preventDefault(); set(min); }
          else if (e.key === "End") { e.preventDefault(); set(max); }
          else if (e.key === "Enter") { e.preventDefault(); if (size > min) { was.current = size; set(min); } else set(was.current); }
        }}>
        <span className="pc-pane__grip" aria-hidden="true" />
      </div>
      <div className="pc-pane__b">{children[1]}</div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// PC-62 Tree
// ---------------------------------------------------------------------------

export interface TreeNode {
  id: string;
  label: React.ReactNode;
  /** Default: folder for a node with children, file for one without. */
  icon?: IconName;
  /** Mono words at the right: a count, a size, a status. */
  meta?: React.ReactNode;
  children?: TreeNode[];
}

export interface TreeProps {
  items: TreeNode[];
  label: string;
  selected?: string | null;
  onSelect?: (id: string, node: TreeNode) => void;
  /** Open folders, when you keep them yourself. */
  expanded?: string[];
  defaultExpanded?: string[];
  onExpand?: (ids: string[]) => void;
}

/** Folders and files in rows that fold. Up and down move, right opens a folder or steps in, left closes it or steps out, Enter picks. A hairline down each open folder shows what's inside it. */
export function Tree({ items, label, selected = null, onSelect, expanded, defaultExpanded = [], onExpand }: TreeProps) {
  const [own, setOwn] = React.useState<string[]>(defaultExpanded);
  const open = expanded ?? own;
  const setOpen = (ids: string[]) => { if (!expanded) setOwn(ids); onExpand?.(ids); };
  const flat: Array<{ node: TreeNode; level: number; parent: string | null }> = [];
  const walk = (nodes: TreeNode[], level: number, parent: string | null) => nodes.forEach(n => {
    flat.push({ node: n, level, parent });
    if (n.children?.length && open.includes(n.id)) walk(n.children, level + 1, n.id);
  });
  walk(items, 1, null);
  const [focus, setFocus] = React.useState<string | null>(null);
  const current = flat.some(f => f.node.id === focus) ? focus : (selected && flat.some(f => f.node.id === selected) ? selected : flat[0]?.node.id);
  const root = React.useRef<HTMLUListElement>(null);
  const goTo = (id: string) => { setFocus(id); requestAnimationFrame(() => root.current?.querySelector<HTMLElement>(`[data-id="${CSS.escape(id)}"]`)?.focus()); };
  const toggle = (id: string) => setOpen(open.includes(id) ? open.filter(x => x !== id) : [...open, id]);
  const onKey = (e: React.KeyboardEvent) => {
    const i = flat.findIndex(f => f.node.id === current); const f = flat[i]; if (!f) return;
    const has = !!f.node.children?.length, isOpen = open.includes(f.node.id);
    const k = e.key;
    if (k === "ArrowDown" || k === "ArrowUp") { e.preventDefault(); const n = flat[i + (k === "ArrowDown" ? 1 : -1)]; if (n) goTo(n.node.id); }
    else if (k === "Home" || k === "End") { e.preventDefault(); goTo(flat[k === "Home" ? 0 : flat.length - 1].node.id); }
    else if (k === "ArrowRight") { e.preventDefault(); if (has && !isOpen) toggle(f.node.id); else if (has) goTo(f.node.children![0].id); }
    else if (k === "ArrowLeft") { e.preventDefault(); if (has && isOpen) toggle(f.node.id); else if (f.parent) goTo(f.parent); }
    else if (k === "Enter" || k === " ") { e.preventDefault(); if (has && k === " ") toggle(f.node.id); onSelect?.(f.node.id, f.node); }
  };
  const draw = (nodes: TreeNode[], level: number): React.ReactNode => nodes.map(n => {
    const has = !!n.children?.length, isOpen = has && open.includes(n.id);
    return (
      <li key={n.id} role="treeitem" data-id={n.id} aria-level={level} aria-expanded={has ? isOpen : undefined} aria-selected={n.id === selected}
        tabIndex={n.id === current ? 0 : -1} className="pc-tree__item" onFocus={e => { if (e.target === e.currentTarget) setFocus(n.id); }}>
        <span className="pc-tree__row" style={{ paddingLeft: 4 + (level - 1) * 16 }}
          onClick={e => { e.stopPropagation(); setFocus(n.id); if (has) toggle(n.id); onSelect?.(n.id, n); }}>
          <span className="pc-tree__chev" data-open={isOpen || undefined}>{has && <Icon name="chevronRight" />}</span>
          <Icon name={n.icon ?? (has ? "folder" : "file")} />
          <span className="pc-tree__label">{n.label}</span>
          {n.meta !== undefined && <span className="pc-meta">{n.meta}</span>}
        </span>
        {isOpen && <ul role="group" className="pc-tree__group" style={{ "--guide": 12 + (level - 1) * 16 + "px" } as React.CSSProperties}>{draw(n.children!, level + 1)}</ul>}
      </li>
    );
  });
  return <ul ref={root} role="tree" aria-label={label} className="pc-tree" onKeyDown={onKey}>{draw(items, 1)}</ul>;
}

// ---------------------------------------------------------------------------
// PC-63 Pager and Breadcrumb
// ---------------------------------------------------------------------------

export interface PagerProps {
  /** From 1. */
  page: number;
  pages: number;
  onPage: (page: number) => void;
  /** Words in place of "N of M": a week's dates. */
  of?: React.ReactNode;
  label?: string;
  /** Names for the two buttons. Default Previous and Next. */
  prevLabel?: string;
  nextLabel?: string;
}

/** Previous, where you are, next. The middle reads "3 of 12" in mono, or the words you give it. */
export function Pager({ page, pages, onPage, of, label = "Pages", prevLabel = "Previous", nextLabel = "Next" }: PagerProps) {
  return (
    <nav className="pc-pager" aria-label={label}>
      <Button variant="quiet" small icon="chevronLeft" aria-label={prevLabel} disabled={page <= 1} onClick={() => onPage(page - 1)} />
      <span className="pc-pager__at" aria-live="polite">{of ?? <><b>{page}</b> of {pages}</>}</span>
      <Button variant="quiet" small icon="chevronRight" aria-label={nextLabel} disabled={page >= pages} onClick={() => onPage(page + 1)} />
    </nav>
  );
}

export interface Crumb { label: React.ReactNode; href?: string; onClick?: () => void }

/** Where you are inside a place, from its top: Settings / Crew / Scout. Each step but the last goes back up; the last is where you are. */
export function Breadcrumb({ items, label = "Breadcrumb" }: { items: Crumb[]; label?: string }) {
  return (
    <nav className="pc-crumbs" aria-label={label}>
      <ol>
        {items.map((c, i) => {
          const last = i === items.length - 1;
          return (
            <li key={i}>
              {last ? <span aria-current="page">{c.label}</span>
                : c.href ? <a href={c.href} onClick={c.onClick ? e => { e.preventDefault(); c.onClick!(); } : undefined}>{c.label}</a>
                : <button type="button" onClick={c.onClick}>{c.label}</button>}
              {!last && <span className="pc-crumbs__sep" aria-hidden="true">/</span>}
            </li>
          );
        })}
      </ol>
    </nav>
  );
}

// ---------------------------------------------------------------------------
// PC-64 Stepper
// ---------------------------------------------------------------------------

export interface Step {
  label: React.ReactNode;
  /** Mono words under the label: a time, a count. */
  meta?: React.ReactNode;
  /** Overrides what current works out. */
  state?: "done" | "current" | "todo" | "blocked";
}

export interface StepperProps {
  steps: Step[];
  /** The step you're on, from 0. Steps before it are done. */
  current: number;
  /** horizontal (a wizard's head, default) or vertical (a route's waypoints). */
  orientation?: "horizontal" | "vertical";
  label?: string;
  /** Lets people go back to a done step. */
  onStep?: (index: number) => void;
}

/** Numbered steps on a ruled track: done ones filled amber with a tick and the track drawn in, the current one ringed, the rest in field lines, a blocked one hatched. */
export function Stepper({ steps, current, orientation = "horizontal", label = "Progress", onStep }: StepperProps) {
  return (
    <ol className="pc-stepper" data-orient={orientation} aria-label={label}>
      {steps.map((s, i) => {
        const state = s.state ?? (i < current ? "done" : i === current ? "current" : "todo");
        const mark = <span className="pc-stepper__mark" aria-hidden="true">{state === "done" ? <Icon name="check" /> : i + 1}</span>;
        const words = <span className="pc-stepper__words"><span className="pc-stepper__label">{s.label}</span>{s.meta && <span className="pc-meta">{s.meta}</span>}</span>;
        const said = state === "done" ? "done" : state === "current" ? "current" : state === "blocked" ? "blocked" : "not started";
        return (
          <li key={i} className="pc-stepper__item" data-state={state} aria-current={state === "current" ? "step" : undefined}>
            {onStep && state === "done"
              ? <button type="button" className="pc-stepper__btn" onClick={() => onStep(i)}>{mark}{words}<span className="pc-sr">, {said}</span></button>
              : <>{mark}{words}<span className="pc-sr">, {said}</span></>}
          </li>
        );
      })}
    </ol>
  );
}

// ---------------------------------------------------------------------------
// PC-65 Reorder list and Drop target
// ---------------------------------------------------------------------------

export interface ReorderListProps<T extends { id: string }> {
  items: T[];
  onReorder: (items: T[]) => void;
  render: (item: T) => React.ReactNode;
  /** The list's name. */
  label: string;
  /** What the handle calls one row, for screen readers. Default: its id. */
  name?: (item: T) => string;
}

const DRAG_TYPE = "application/x-pc-item";

/** Rows you drag by their handle to put in order; a 2px accent line shows where one will land. From the keyboard: Space on a handle picks the row up, the arrows move it, Space puts it down, Escape puts it back. */
export function ReorderList<T extends { id: string }>({ items, onReorder, render, label, name = it => it.id }: ReorderListProps<T>) {
  const [drag, setDrag] = React.useState<string | null>(null);
  const [over, setOver] = React.useState<{ id: string; pos: "before" | "after" } | null>(null);
  const [held, setHeld] = React.useState<{ id: string; from: T[] } | null>(null);
  const [said, setSaid] = React.useState("");
  const handles = React.useRef(new Map<string, HTMLButtonElement | null>());
  const moveTo = (id: string, target: string, pos: "before" | "after") => {
    if (id === target) return items;
    const rest = items.filter(i => i.id !== id), it = items.find(i => i.id === id)!;
    let at = rest.findIndex(i => i.id === target); if (pos === "after") at++;
    rest.splice(at, 0, it); return rest;
  };
  const keyOn = (it: T) => (e: React.KeyboardEvent) => {
    const i = items.findIndex(x => x.id === it.id);
    if (e.key === " " || e.key === "Enter") {
      e.preventDefault();
      if (held) { setHeld(null); setSaid(`${name(it)} put down, ${i + 1} of ${items.length}.`); }
      else { setHeld({ id: it.id, from: items }); setSaid(`${name(it)} picked up. Use the arrows to move it, Space to put it down.`); }
    } else if (held && (e.key === "ArrowUp" || e.key === "ArrowDown")) {
      e.preventDefault(); const j = i + (e.key === "ArrowDown" ? 1 : -1); if (j < 0 || j >= items.length) return;
      const next = items.slice(); next.splice(i, 1); next.splice(j, 0, it); onReorder(next);
      setSaid(`${j + 1} of ${items.length}.`); requestAnimationFrame(() => handles.current.get(it.id)?.focus());
    } else if (held && e.key === "Escape") {
      e.preventDefault(); onReorder(held.from); setHeld(null); setSaid(`${name(it)} put back.`);
    }
  };
  return (
    <>
      <ul className="pc-reorder" aria-label={label}>
        {items.map(it => (
          <li key={it.id} className="pc-reorder__row" data-drag={drag === it.id || undefined} data-held={held?.id === it.id || undefined}
            data-drop={over?.id === it.id && drag !== it.id ? over.pos : undefined}
            onDragOver={e => {
              if (!drag) return; e.preventDefault();
              const r = e.currentTarget.getBoundingClientRect(); setOver({ id: it.id, pos: e.clientY < r.top + r.height / 2 ? "before" : "after" });
            }}
            onDragLeave={e => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setOver(o => (o?.id === it.id ? null : o)); }}
            onDrop={e => { if (!drag || !over) return; e.preventDefault(); onReorder(moveTo(drag, over.id, over.pos)); setDrag(null); setOver(null); }}>
            <button type="button" className="pc-reorder__grip" aria-label={"Move " + name(it)} aria-pressed={held?.id === it.id}
              ref={el => { handles.current.set(it.id, el); }} draggable
              onDragStart={e => { setDrag(it.id); e.dataTransfer.effectAllowed = "move"; e.dataTransfer.setData(DRAG_TYPE, it.id); e.dataTransfer.setData("text/plain", name(it));
                const row = e.currentTarget.parentElement; if (row) e.dataTransfer.setDragImage(row, 16, 16); }}
              onDragEnd={() => { setDrag(null); setOver(null); }} onKeyDown={keyOn(it)}>
              <svg viewBox="0 0 10 16" aria-hidden="true"><g fill="currentColor"><rect x="1" y="2" width="2" height="2" /><rect x="7" y="2" width="2" height="2" /><rect x="1" y="7" width="2" height="2" /><rect x="7" y="7" width="2" height="2" /><rect x="1" y="12" width="2" height="2" /><rect x="7" y="12" width="2" height="2" /></g></svg>
            </button>
            <div className="pc-reorder__body">{render(it)}</div>
          </li>
        ))}
      </ul>
      <span className="pc-sr" aria-live="assertive">{said}</span>
    </>
  );
}

export interface DropTargetProps {
  /** Gets the dragged row's id (from a ReorderList, or anything that sets the same data). */
  onDrop: (id: string) => void;
  children: React.ReactNode;
  /** Words for screen readers and the hint while something hangs over it. */
  label?: string;
  className?: string;
}

/** A place to drop a dragged row: a folder, a group, the bar. While a row hangs over it, it takes the 2px accent line. */
export function DropTarget({ onDrop, children, label, className }: DropTargetProps) {
  const [over, setOver] = React.useState(false);
  const ok = (e: React.DragEvent) => Array.from(e.dataTransfer?.types ?? []).includes(DRAG_TYPE);
  return (
    <div className={cx("pc-droptarget", className)} data-over={over || undefined} aria-label={label}
      onDragEnter={e => { if (ok(e)) { e.preventDefault(); setOver(true); } }}
      onDragOver={e => { if (ok(e)) { e.preventDefault(); e.dataTransfer.dropEffect = "move"; } }}
      onDragLeave={e => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setOver(false); }}
      onDrop={e => { if (!ok(e)) return; e.preventDefault(); setOver(false); const id = e.dataTransfer.getData(DRAG_TYPE); if (id) onDrop(id); }}>
      {children}
    </div>
  );
}

// ---------------------------------------------------------------------------
// PC-66 Week calendar
// ---------------------------------------------------------------------------

export interface CalEvent {
  id: string;
  /** Which column, from 0. */
  day: number;
  /** "HH:MM", 24-hour. */
  start: string;
  end: string;
  title: React.ReactNode;
  crew?: Crew;
  /** Mono words under the time. */
  meta?: React.ReactNode;
}

export interface WeekCalendarProps {
  /** One per column: Mon, and its date. */
  days: Array<{ label: React.ReactNode; date?: React.ReactNode; today?: boolean }>;
  events: CalEvent[];
  /** First and last hour shown. Default 8 to 18. */
  from?: number;
  to?: number;
  /** Px per hour. Default 44. */
  hourHeight?: number;
  /** "HH:MM": draws the now line across today's column. */
  now?: string;
  onEvent?: (id: string) => void;
  /** Above the grid at the right: usually a Pager for the weeks. */
  head?: React.ReactNode;
  title?: React.ReactNode;
  label?: string;
}

const mins = (t: string) => { const [h, m] = t.split(":").map(Number); return h * 60 + (m || 0); };
const clock = (t: string) => { const [h, m] = t.split(":").map(Number); return `${((h + 11) % 12) + 1}:${String(m || 0).padStart(2, "0")}`; };

/** A week in columns and hours: ruled hour lines, today's head in the accent, a now line, and each block with its crew colour down its left edge. Blocks that overlap sit side by side. */
export function WeekCalendar({ days, events, from = 8, to = 18, hourHeight = 44, now, onEvent, head, title, label = "Week" }: WeekCalendarProps) {
  const hours = Array.from({ length: to - from }, (_, i) => from + i);
  const top = (t: string) => ((mins(t) - from * 60) / 60) * hourHeight;
  const lay = (list: CalEvent[]) => {
    const sorted = list.slice().sort((a, b) => mins(a.start) - mins(b.start));
    const cols: number[] = []; const placed: Array<{ e: CalEvent; col: number; of: number }> = [];
    let group: Array<{ e: CalEvent; col: number; of: number }> = []; let groupEnd = 0;
    sorted.forEach(e => {
      if (mins(e.start) >= groupEnd && group.length) { const n = Math.max(...group.map(g => g.col)) + 1; group.forEach(g => (g.of = n)); group = []; cols.length = 0; }
      let c = cols.findIndex(end => end <= mins(e.start)); if (c < 0) { c = cols.length; cols.push(0); }
      cols[c] = mins(e.end); const p = { e, col: c, of: 1 }; group.push(p); placed.push(p); groupEnd = Math.max(groupEnd, mins(e.end));
    });
    if (group.length) { const n = Math.max(...group.map(g => g.col)) + 1; group.forEach(g => (g.of = n)); }
    return placed;
  };
  const grid = { gridTemplateColumns: `48px repeat(${days.length}, minmax(0, 1fr))` };
  return (
    <section className="pc-week" aria-label={label}>
      {(title || head) && <header className="pc-week__top">{title && <h3 className="pc-week__title">{title}</h3>}{head}</header>}
      <div className="pc-week__heads" style={grid}>
        <span />
        {days.map((d, i) => <span key={i} className="pc-week__day" data-today={d.today || undefined}><span className="pc-label">{d.label}</span>{d.date !== undefined && <span className="pc-week__date">{d.date}</span>}</span>)}
      </div>
      <div className="pc-week__grid" style={{ ...grid, height: hours.length * hourHeight, "--hour": hourHeight + "px" } as React.CSSProperties}>
        <div className="pc-week__hours">{hours.map(h => <span key={h} style={{ top: (h - from) * hourHeight }}>{((h + 11) % 12) + 1} {h < 12 ? "AM" : "PM"}</span>)}</div>
        {days.map((d, i) => (
          <div key={i} className="pc-week__col" data-today={d.today || undefined}>
            {lay(events.filter(e => e.day === i)).map(({ e, col, of }) => {
              const style = { top: top(e.start), height: Math.max(18, top(e.end) - top(e.start) - 2), left: `calc(${(col / of) * 100}% + 2px)`, width: `calc(${100 / of}% - 4px)` };
              const short = style.height < 36 || undefined;
              const body = <><span className="pc-week__ev-title">{e.title}</span><span className="pc-week__ev-time">{clock(e.start)} to {clock(e.end)}{e.meta ? <> · {e.meta}</> : null}</span></>;
              return onEvent
                ? <button key={e.id} type="button" className="pc-week__ev" data-short={short} data-crew={e.crew} style={style} onClick={() => onEvent(e.id)}>{body}</button>
                : <div key={e.id} className="pc-week__ev" data-short={short} data-crew={e.crew} style={style}>{body}</div>;
            })}
            {d.today && now && mins(now) >= from * 60 && mins(now) <= to * 60 && <span className="pc-week__now" style={{ top: top(now) }} aria-label={"Now, " + clock(now)} />}
          </div>
        ))}
      </div>
    </section>
  );
}

// ---------------------------------------------------------------------------
// PC-67 Charts: stacked bar with legend, bar list
// ---------------------------------------------------------------------------

export type ChartTone = "accent" | "good" | "bad" | "info" | "field" | "muted";

export interface ChartPart {
  label: string;
  value: number;
  /** One of the crew colours. */
  crew?: Crew;
  tone?: ChartTone;
  /** Any CSS colour or token, if neither of the above. */
  color?: string;
}

const AUTO_COLOURS = ["var(--accent)", "var(--info)", "var(--good)", "var(--c-wizard)", "var(--c-scribe)", "var(--field)"];
const partColour = (p: ChartPart, i: number) => p.color ?? (p.crew ? `var(--c-${p.crew})` : p.tone ? `var(--${p.tone})` : AUTO_COLOURS[i % AUTO_COLOURS.length]);

export interface StackedBarProps {
  parts: ChartPart[];
  label: React.ReactNode;
  /** How a value reads in mono. Default: the number. */
  format?: (value: number) => string;
  /** Words after the total: runs, hours. */
  unit?: string;
  /** The key under the bar. Default true. */
  legend?: boolean;
}

/** One ruled bar split into its parts, with a key under it that gives each part's number and share, so you never have to judge widths. */
export function StackedBar({ parts, label, format = v => String(v), unit, legend = true }: StackedBarProps) {
  const sum = parts.reduce((a, p) => a + p.value, 0) || 1;
  const said = parts.map(p => `${p.label} ${format(p.value)}`).join(", ");
  return (
    <figure className="pc-stack">
      <figcaption className="pc-stack__head"><span className="pc-label">{label}</span><span className="pc-meta">{format(sum)}{unit ? " " + unit : ""}</span></figcaption>
      <div className="pc-stack__bar" role="img" aria-label={`${typeof label === "string" ? label + ": " : ""}${said}`}>
        {parts.map((p, i) => p.value > 0 && <span key={p.label} style={{ flexGrow: p.value, background: partColour(p, i) }} />)}
      </div>
      {legend && (
        <ul className="pc-legend">
          {parts.map((p, i) => (
            <li key={p.label}><span className="pc-legend__key" style={{ background: partColour(p, i) }} aria-hidden="true" />
              <span className="pc-legend__label">{p.label}</span><span className="pc-legend__value">{format(p.value)}</span>
              <span className="pc-meta">{Math.round((p.value / sum) * 100)}%</span></li>
          ))}
        </ul>
      )}
    </figure>
  );
}

export interface BarListProps {
  items: Array<ChartPart & { meta?: React.ReactNode }>;
  label: string;
  /** The longest bar's value. Default: the biggest value. */
  max?: number;
  format?: (value: number) => string;
}

/** A ranked list: the name, a ruled track filled to its share, and the number in mono. Reads well at any length, unlike a pie. */
export function BarList({ items, label, max, format = v => String(v) }: BarListProps) {
  const top = max ?? Math.max(1, ...items.map(i => i.value));
  return (
    <ul className="pc-barlist" aria-label={label}>
      {items.map((it, i) => (
        <li key={it.label}>
          <span className="pc-barlist__label">{it.label}{it.meta && <span className="pc-meta"> {it.meta}</span>}</span>
          <span className="pc-barlist__track" aria-hidden="true"><span style={{ width: Math.min(100, (it.value / top) * 100) + "%", background: partColour(it, it.tone || it.crew || it.color ? i : 0) }} /></span>
          <span className="pc-barlist__value">{format(it.value)}</span>
        </li>
      ))}
    </ul>
  );
}

// ---------------------------------------------------------------------------
// PC-68 Stat tile
// ---------------------------------------------------------------------------

export interface StatProps {
  /** Mono capitals over the number. */
  label: React.ReactNode;
  value: React.ReactNode;
  /** Small words after the number: runs, h, %. */
  unit?: React.ReactNode;
  /** A change, in mono under the number: +12 this week. */
  delta?: React.ReactNode;
  /** good (green), bad (red) or plain (default). The words still say which way it went. */
  tone?: "good" | "bad" | "plain";
  /** One line under it: compared with what. */
  foot?: React.ReactNode;
}

/** One big number with a mono label over it, for a stats page or a thread's head. */
export function Stat({ label, value, unit, delta, tone = "plain", foot }: StatProps) {
  return (
    <div className="pc-stat">
      <span className="pc-stat__label">{label}</span>
      <span className="pc-stat__value">{value}{unit && <span className="pc-stat__unit">{unit}</span>}</span>
      {delta && <span className="pc-stat__delta" data-tone={tone}>{delta}</span>}
      {foot && <span className="pc-stat__foot">{foot}</span>}
    </div>
  );
}

/** Stats side by side with a hairline between them. */
export function StatRow({ children, label }: { children: React.ReactNode; label?: string }) {
  return <div className="pc-statrow" role="group" aria-label={label}>{children}</div>;
}

// ---------------------------------------------------------------------------
// PC-69 Crew mark
// ---------------------------------------------------------------------------

export interface CrewMarkProps {
  crew: Crew;
  /** Their name: said to screen readers and shown on hover, since the square alone says nothing. */
  label: string;
  /** 12, 16 (default), 24, 32 or 40. */
  size?: 12 | 16 | 24 | 32 | 40;
  /** A letter in the square, from 24px up. */
  initial?: string;
  /** working (a notch in the corner), held (hatched), off (outlined, no fill). */
  state?: "working" | "held" | "off";
}

/** A crew member's square on its own, where there's no room for the name: the crew strip, a memory rail, a drawer's head. */
export function CrewMark({ crew, label, size = 16, initial, state }: CrewMarkProps) {
  return (
    <span className="pc-mark" data-crew={crew} data-state={state} role="img" aria-label={state ? `${label}, ${state}` : label} title={label}
      style={{ width: size, height: size }}>
      {initial && size >= 24 && <span className="pc-mark__initial" style={{ fontSize: Math.round(size * 0.45) }}>{initial.slice(0, 1)}</span>}
    </span>
  );
}

/** A row of CrewMarks, as a list. */
export function CrewStrip({ members, size = 16, label = "Crew" }: { members: Array<Omit<CrewMarkProps, "size">>; size?: CrewMarkProps["size"]; label?: string }) {
  return <ul className="pc-crewstrip" aria-label={label}>{members.map((m, i) => <li key={i}><CrewMark {...m} size={size} /></li>)}</ul>;
}

// ---------------------------------------------------------------------------
// PC-70 Image viewer and image grid
// ---------------------------------------------------------------------------

export interface MediaItem {
  src: string;
  alt: string;
  kind?: "image" | "video";
  poster?: string;
  caption?: React.ReactNode;
  /** Mono facts: size, when. */
  meta?: React.ReactNode;
}

export interface ImageViewerProps {
  items: MediaItem[];
  index: number;
  onIndex?: (index: number) => void;
  onClose?: () => void;
  label?: string;
}

/** One picture or clip at a time, on the page's colour: zoom out, fit, zoom in, the pager, Close. Arrows step through, + and − zoom, 0 fits. */
export function ImageViewer({ items, index, onIndex, onClose, label = "Viewer" }: ImageViewerProps) {
  const [zoom, setZoom] = React.useState<number | "fit">("fit");
  const it = items[index];
  React.useEffect(() => setZoom("fit"), [index]);
  const z = zoom === "fit" ? 1 : zoom;
  const step = (d: number) => setZoom(Math.max(0.25, Math.min(4, Math.round((z + d) * 4) / 4)));
  if (!it) return null;
  const video = it.kind === "video";
  return (
    <section className="pc-viewer" aria-label={label} tabIndex={0} onKeyDown={e => {
      if (e.key === "ArrowLeft" && index > 0) onIndex?.(index - 1);
      else if (e.key === "ArrowRight" && index < items.length - 1) onIndex?.(index + 1);
      else if (!video && (e.key === "+" || e.key === "=")) step(0.25);
      else if (!video && e.key === "-") step(-0.25);
      else if (!video && e.key === "0") setZoom("fit");
      else if (e.key === "Escape") onClose?.();
    }}>
      <header className="pc-viewer__bar">
        {items.length > 1 && onIndex ? <Pager page={index + 1} pages={items.length} onPage={p => onIndex(p - 1)} label="Pictures" /> : <span />}
        {!video && (
          <span className="pc-viewer__zoom">
            <Button variant="quiet" small aria-label="Zoom out" onClick={() => step(-0.25)}>−</Button>
            <Button variant="quiet" small onClick={() => setZoom("fit")} aria-pressed={zoom === "fit"}>{zoom === "fit" ? "Fit" : Math.round(z * 100) + "%"}</Button>
            <Button variant="quiet" small aria-label="Zoom in" onClick={() => step(0.25)}>+</Button>
          </span>
        )}
        {onClose && <Button variant="quiet" small icon="x" aria-label="Close" onClick={onClose} />}
      </header>
      <div className="pc-viewer__stage" data-fit={zoom === "fit" || undefined}>
        {video ? <video src={it.src} poster={it.poster} controls aria-label={it.alt} />
          : <img src={it.src} alt={it.alt} style={zoom === "fit" ? undefined : { width: `${z * 100}%`, maxWidth: "none", maxHeight: "none" }} draggable={false} />}
      </div>
      {(it.caption || it.meta) && <footer className="pc-viewer__foot"><span>{it.caption}</span>{it.meta && <span className="pc-meta">{it.meta}</span>}</footer>}
    </section>
  );
}

export interface ImageGridProps {
  items: MediaItem[];
  onOpen?: (index: number) => void;
  label: string;
  /** Smallest tile width, px. Default 132. */
  min?: number;
}

/** Thumbnails in a ruled grid, 4:3 and cropped to fill; a clip says VIDEO in mono. Press one to open it in the viewer. */
export function ImageGrid({ items, onOpen, label, min = 132 }: ImageGridProps) {
  return (
    <ul className="pc-imagegrid" aria-label={label} style={{ gridTemplateColumns: `repeat(auto-fill, minmax(${min}px, 1fr))` }}>
      {items.map((it, i) => (
        <li key={i}>
          <button type="button" className="pc-imagegrid__tile" onClick={() => onOpen?.(i)} aria-label={"Open " + it.alt}>
            <img src={it.poster ?? it.src} alt="" loading="lazy" />
            {it.kind === "video" && <span className="pc-imagegrid__badge">VIDEO</span>}
          </button>
          {it.caption && <span className="pc-imagegrid__cap">{it.caption}</span>}
        </li>
      ))}
    </ul>
  );
}

// ---------------------------------------------------------------------------
// PC-71 Console
// ---------------------------------------------------------------------------

export interface ConsoleLine {
  /** in (what was typed), out (its answer), log, info, warn or error. */
  kind: "in" | "out" | "log" | "info" | "warn" | "error";
  text: string;
  /** Mono at the right: file and line. */
  source?: string;
}

export interface ConsoleProps {
  lines: ConsoleLine[];
  /** Shows the input line at the foot. Enter runs, Shift+Enter adds a line, up and down go through what you ran. */
  onRun?: (code: string) => void;
  onClear?: () => void;
  label?: string;
  prompt?: string;
  placeholder?: string;
}

const SIGIL: Record<ConsoleLine["kind"], string> = { in: ">", out: "<", log: " ", info: "i", warn: "!", error: "×" };

/** A page's console: mono lines with a sign in its own column, warnings and errors on their soft tints, and a prompt at the foot that remembers what you ran. */
export function Console({ lines, onRun, onClear, label = "Console", prompt = ">", placeholder = "Type an expression" }: ConsoleProps) {
  const [code, setCode] = React.useState("");
  const past = React.useRef<string[]>([]); const at = React.useRef(-1);
  const scroll = React.useRef<HTMLDivElement>(null);
  React.useEffect(() => { const el = scroll.current; if (el) el.scrollTop = el.scrollHeight; }, [lines.length]);
  const errors = lines.filter(l => l.kind === "error").length, warns = lines.filter(l => l.kind === "warn").length;
  return (
    <section className="pc-console" aria-label={label}>
      <header className="pc-console__bar">
        <span className="pc-label">{label}</span>
        <span className="pc-meta">{errors} {errors === 1 ? "error" : "errors"} · {warns} {warns === 1 ? "warning" : "warnings"}</span>
        {onClear && <Button variant="quiet" small onClick={onClear}>Clear</Button>}
      </header>
      <div ref={scroll} className="pc-console__lines" role="log" aria-live="polite">
        {lines.map((l, i) => (
          <div key={i} className="pc-console__line" data-kind={l.kind}>
            <span className="pc-console__sigil" aria-label={l.kind === "log" ? undefined : l.kind}>{SIGIL[l.kind]}</span>
            <pre>{l.text}</pre>
            {l.source && <span className="pc-console__src">{l.source}</span>}
          </div>
        ))}
      </div>
      {onRun && (
        <label className="pc-console__in">
          <span className="pc-console__sigil" aria-hidden="true">{prompt}</span>
          <textarea rows={1} value={code} placeholder={placeholder} aria-label="Run in the console" spellCheck={false}
            onChange={e => setCode(e.target.value)} onKeyDown={e => {
              if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); if (!code.trim()) return; past.current.unshift(code); at.current = -1; onRun(code); setCode(""); }
              else if ((e.key === "ArrowUp" || e.key === "ArrowDown") && !code.includes("\n")) {
                const n = at.current + (e.key === "ArrowUp" ? 1 : -1); if (n < -1 || n >= past.current.length) return;
                e.preventDefault(); at.current = n; setCode(n < 0 ? "" : past.current[n]);
              }
            }} />
        </label>
      )}
    </section>
  );
}

// ---------------------------------------------------------------------------
// PC-72 Code editor
// ---------------------------------------------------------------------------

export interface CodeEditorProps {
  value: string;
  onChange?: (value: string) => void;
  /** Mono in the head. */
  filename?: string;
  language?: string;
  /** Unsaved changes: a dot after the name. */
  dirty?: boolean;
  readOnly?: boolean;
  /** ⌘S or Ctrl+S. */
  onSave?: () => void;
  label?: string;
  tabSize?: number;
  /** Lines tall at the least. Default 10. */
  rows?: number;
}

/** A file to edit in mono with line numbers: Tab indents (Shift+Tab takes it back), Enter keeps the indent, ⌘S saves, Escape lets Tab leave the box. The head says the file and where the caret is. */
export function CodeEditor({ value, onChange, filename, language, dirty, readOnly, onSave, label = "Code", tabSize = 2, rows = 10 }: CodeEditorProps) {
  const ta = React.useRef<HTMLTextAreaElement>(null), gut = React.useRef<HTMLPreElement>(null);
  const [caret, setCaret] = React.useState({ ln: 1, col: 1 });
  const free = React.useRef(false);
  const count = value.split("\n").length;
  const where = () => { const el = ta.current; if (!el) return; const b = el.value.slice(0, el.selectionStart).split("\n"); setCaret({ ln: b.length, col: b[b.length - 1].length + 1 }); };
  const edit = (next: string, s: number, e: number) => { onChange?.(next); requestAnimationFrame(() => { ta.current?.setSelectionRange(s, e); where(); }); };
  const onKey = (ev: React.KeyboardEvent<HTMLTextAreaElement>) => {
    const el = ev.currentTarget, s = el.selectionStart, e = el.selectionEnd, pad = " ".repeat(tabSize);
    if ((ev.metaKey || ev.ctrlKey) && ev.key.toLowerCase() === "s") { ev.preventDefault(); onSave?.(); return; }
    if (ev.key === "Escape") { free.current = true; return; }
    if (readOnly) return;
    if (ev.key === "Tab" && !free.current) {
      ev.preventDefault();
      const ls = value.lastIndexOf("\n", s - 1) + 1;
      if (ev.shiftKey) {
        const block = value.slice(ls, e), out = block.replace(new RegExp(`^ {1,${tabSize}}`, "gm"), "");
        edit(value.slice(0, ls) + out + value.slice(e), Math.max(ls, s - (block.length - out.length > 0 ? Math.min(tabSize, block.length - out.length) : 0)), e - (block.length - out.length));
      } else if (s !== e && value.slice(s, e).includes("\n")) {
        const block = value.slice(ls, e), out = block.replace(/^/gm, pad);
        edit(value.slice(0, ls) + out + value.slice(e), s + tabSize, e + (out.length - block.length));
      } else edit(value.slice(0, s) + pad + value.slice(e), s + tabSize, s + tabSize);
    } else if (ev.key === "Enter" && !ev.shiftKey) {
      ev.preventDefault();
      const ls = value.lastIndexOf("\n", s - 1) + 1, indent = (value.slice(ls, s).match(/^\s*/) ?? [""])[0];
      edit(value.slice(0, s) + "\n" + indent + value.slice(e), s + 1 + indent.length, s + 1 + indent.length);
    }
  };
  return (
    <section className="pc-editor" aria-label={label}>
      <header className="pc-editor__head">
        {filename && <span className="pc-editor__file">{filename}{dirty && <span className="pc-editor__dirty" aria-label="unsaved">●</span>}</span>}
        {language && <span className="pc-meta">{language}</span>}
        {readOnly && <span className="pc-ro"><Icon name="lock" />Read only</span>}
        <span className="pc-meta pc-editor__pos">Ln {caret.ln}, Col {caret.col}</span>
      </header>
      <div className="pc-editor__body" style={{ minHeight: rows * 20 + 16 }}>
        <pre ref={gut} className="pc-editor__gutter" aria-hidden="true">
          {Array.from({ length: count }, (_, i) => <span key={i} data-on={i + 1 === caret.ln || undefined}>{i + 1}{"\n"}</span>)}
        </pre>
        <textarea ref={ta} className="pc-editor__text" value={value} readOnly={readOnly} spellCheck={false} wrap="off" aria-label={label + (filename ? ", " + filename : "")}
          autoCapitalize="off" autoCorrect="off" onChange={e => onChange?.(e.target.value)} onKeyDown={onKey}
          onKeyUp={where} onClick={where} onSelect={where} onFocus={() => { free.current = false; }}
          onScroll={e => { if (gut.current) gut.current.scrollTop = e.currentTarget.scrollTop; }} />
      </div>
    </section>
  );
}

// ---------------------------------------------------------------------------
// PC-73 Media controls
// ---------------------------------------------------------------------------

export interface MediaControlsProps {
  playing: boolean;
  onPlay: () => void;
  onPause: () => void;
  /** Seconds. */
  position: number;
  duration: number;
  onSeek: (seconds: number) => void;
  rate?: number;
  onRate?: (rate: number) => void;
  rates?: number[];
  /** Seconds per skip. Default 10. */
  skip?: number;
  /** What's playing. */
  title?: React.ReactNode;
  label?: string;
}

const mmss = (s: number) => { s = Math.max(0, Math.round(s)); const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), r = s % 60; return (h ? h + ":" + String(m).padStart(2, "0") : m) + ":" + String(r).padStart(2, "0"); };

/** Play and pause in the one filled button, skip back and on either side, a Slider to scrub with the times in mono, and the speed. For Read aloud and clips. */
export function MediaControls({ playing, onPlay, onPause, position, duration, onSeek, rate = 1, onRate, rates = [0.75, 1, 1.25, 1.5, 2], skip = 10, title, label = "Player" }: MediaControlsProps) {
  return (
    <div className="pc-media" role="group" aria-label={label}>
      <span className="pc-media__buttons">
        <Button variant="quiet" small icon="back" aria-label={`Back ${skip} seconds`} onClick={() => onSeek(Math.max(0, position - skip))} />
        <Button variant="primary" icon={playing ? "pause" : "play"} aria-label={playing ? "Pause" : "Play"} onClick={playing ? onPause : onPlay} />
        <Button variant="quiet" small icon="forward" aria-label={`On ${skip} seconds`} onClick={() => onSeek(Math.min(duration, position + skip))} />
      </span>
      <span className="pc-media__scrub">
        {title && <span className="pc-media__title">{title}</span>}
        <Slider value={position} min={0} max={Math.max(1, duration)} step={1} label="Position" onChange={onSeek} format={v => `${mmss(v)} / ${mmss(duration)}`} />
      </span>
      {onRate && <Button variant="outline" small aria-label={`Speed ${rate} times`} onClick={() => onRate(rates[(rates.indexOf(rate) + 1) % rates.length] ?? 1)}>{rate}×</Button>}
    </div>
  );
}

// ---------------------------------------------------------------------------
// PC-74 Loading bar
// ---------------------------------------------------------------------------

/** A 2px line along a frame's top edge while a page loads and you can't say how far it's got. With reduced motion it holds still as a dashed line. */
export function LoadingBar({ label = "Loading", active = true }: { label?: string; active?: boolean }) {
  if (!active) return null;
  return <div className="pc-loading" role="progressbar" aria-label={label} aria-busy="true"><span className="pc-loading__run" /></div>;
}

// ---------------------------------------------------------------------------
// PC-75 Screenshot timeline and redaction
// ---------------------------------------------------------------------------

export interface Shot {
  id: string;
  src: string;
  /** Mono time: 0:04. */
  at: string;
  /** What happened then. */
  label?: string;
  /** A mono flag on the frame. */
  flag?: "click" | "nav" | "error";
}

/** A bug report's screenshots in order along a ruled line, each with its time. The one you're on gets the 2px accent line; an error frame says ERR. Arrows step through. */
export function ShotTimeline({ shots, selected, onSelect, label = "Screenshots" }: { shots: Shot[]; selected?: string; onSelect?: (id: string) => void; label?: string }) {
  const i = Math.max(0, shots.findIndex(s => s.id === selected));
  const refs = React.useRef<Array<HTMLButtonElement | null>>([]);
  return (
    <div className="pc-shots" role="listbox" aria-label={label} aria-orientation="horizontal" onKeyDown={e => {
      const d = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0; if (!d) return;
      e.preventDefault(); const n = Math.max(0, Math.min(shots.length - 1, i + d)); onSelect?.(shots[n].id); refs.current[n]?.focus();
    }}>
      {shots.map((s, k) => (
        <button key={s.id} ref={el => { refs.current[k] = el; }} type="button" role="option" aria-selected={k === i} tabIndex={k === i ? 0 : -1}
          className="pc-shot" onClick={() => onSelect?.(s.id)}>
          <span className="pc-shot__frame"><img src={s.src} alt="" />{s.flag && <span className="pc-shot__flag" data-flag={s.flag}>{s.flag === "error" ? "ERR" : s.flag.toUpperCase()}</span>}</span>
          <span className="pc-shot__at">{s.at}</span>
          {s.label && <span className="pc-shot__label">{s.label}</span>}
        </button>
      ))}
    </div>
  );
}

export interface RedactBox { id: string; x: number; y: number; w: number; h: number }

export interface RedactorProps {
  src: string;
  alt: string;
  /** Boxes as shares of the picture's width and height, 0 to 1. */
  boxes: RedactBox[];
  onChange: (boxes: RedactBox[]) => void;
  label?: string;
}

/** A screenshot to hide things on before it's sent: drag over anything private and a solid block covers it. Each block has its own remove button; Undo and Clear sit in the head. */
export function Redactor({ src, alt, boxes, onChange, label = "Hide what's private" }: RedactorProps) {
  const stage = React.useRef<HTMLDivElement>(null);
  const [draft, setDraft] = React.useState<{ x0: number; y0: number; x: number; y: number } | null>(null);
  const at = (e: React.PointerEvent) => { const r = stage.current!.getBoundingClientRect(); return { x: Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)), y: Math.max(0, Math.min(1, (e.clientY - r.top) / r.height)) }; };
  const box = (d: { x0: number; y0: number; x: number; y: number }) => ({ x: Math.min(d.x0, d.x), y: Math.min(d.y0, d.y), w: Math.abs(d.x - d.x0), h: Math.abs(d.y - d.y0) });
  const pct = (b: { x: number; y: number; w: number; h: number }) => ({ left: b.x * 100 + "%", top: b.y * 100 + "%", width: b.w * 100 + "%", height: b.h * 100 + "%" });
  return (
    <section className="pc-redact" aria-label={label}>
      <header className="pc-redact__bar">
        <span className="pc-label">{label}</span>
        <span className="pc-meta">{boxes.length} hidden</span>
        <Button variant="quiet" small disabled={!boxes.length} onClick={() => onChange(boxes.slice(0, -1))}>Undo</Button>
        <Button variant="quiet" small disabled={!boxes.length} onClick={() => onChange([])}>Clear</Button>
      </header>
      <div ref={stage} className="pc-redact__stage"
        onPointerDown={e => { if ((e.target as Element).closest("button")) return; e.preventDefault(); (e.currentTarget as Element).setPointerCapture(e.pointerId); const p = at(e); setDraft({ x0: p.x, y0: p.y, x: p.x, y: p.y }); }}
        onPointerMove={e => { if (draft) { const p = at(e); setDraft({ ...draft, x: p.x, y: p.y }); } }}
        onPointerUp={() => { if (draft) { const b = box(draft); if (b.w > 0.01 && b.h > 0.01) onChange([...boxes, { id: Math.random().toString(36).slice(2, 8), ...b }]); setDraft(null); } }}>
        <img src={src} alt={alt} draggable={false} />
        {boxes.map((b, i) => (
          <span key={b.id} className="pc-redact__box" style={pct(b)}>
            <button type="button" className="pc-redact__x" aria-label={`Show block ${i + 1} again`} onClick={() => onChange(boxes.filter(x => x.id !== b.id))}><Icon name="x" /></button>
          </span>
        ))}
        {draft && <span className="pc-redact__box pc-redact__box--draft" style={pct(box(draft))} />}
      </div>
    </section>
  );
}

// ---------------------------------------------------------------------------
// PC-76 Point tips: a Tooltip for a point inside an SVG drawing
// ---------------------------------------------------------------------------

const TipCtx = React.createContext<((t: { tip: React.ReactNode; x: number; y: number; id: string } | null) => void) | null>(null);

/** Wraps a chart or drawing so the TipPoints inside its SVG can show a tip. The tip is ordinary HTML, drawn above the point. */
export function TipLayer({ children, className }: { children: React.ReactNode; className?: string }) {
  const wrap = React.useRef<HTMLSpanElement>(null);
  const [tip, setTip] = React.useState<{ tip: React.ReactNode; x: number; y: number; id: string } | null>(null);
  return (
    <TipCtx.Provider value={setTip}>
      <span ref={wrap} className={cx("pc-tiplayer", className)}>
        {children}
        {tip && <span role="tooltip" id={tip.id} className="pc-tip pc-tip--point" style={{ left: tip.x, top: tip.y }}>{tip.tip}</span>}
      </span>
    </TipCtx.Provider>
  );
}

export interface TipPointProps {
  tip: React.ReactNode;
  /** SVG user units, when there are no children: a 16px target is drawn there. */
  x?: number;
  y?: number;
  /** An SVG shape to attach to: a bar, a dot, a node. */
  children?: React.ReactElement;
  /** Show it now, without hover or focus (for a preview, or a chosen point). */
  shown?: boolean;
}

/** Goes inside the SVG of a TipLayer. It's a focusable group: hover or focus shows the tip over it, Escape hides it. */
export function TipPoint({ tip, x, y, children, shown }: TipPointProps) {
  const set = React.useContext(TipCtx);
  const g = React.useRef<SVGGElement>(null);
  const id = React.useId();
  const show = () => {
    const el = g.current, layer = el?.closest(".pc-tiplayer"); if (!el || !layer || !set) return;
    const r = el.getBoundingClientRect(), l = layer.getBoundingClientRect();
    set({ tip, id, x: r.left - l.left + r.width / 2, y: r.top - l.top });
  };
  const hide = () => set?.(null);
  React.useEffect(() => { if (shown) show(); }, [shown]);
  return (
    <g ref={g} className="pc-tippoint" tabIndex={0} role="img" aria-label={typeof tip === "string" ? tip : undefined} aria-describedby={id}
      onMouseEnter={show} onMouseLeave={shown ? undefined : hide} onFocus={show} onBlur={shown ? undefined : hide} onKeyDown={e => { if (e.key === "Escape") hide(); }}>
      {children ?? <circle cx={x} cy={y} r={8} className="pc-tippoint__hit" />}
    </g>
  );
}
