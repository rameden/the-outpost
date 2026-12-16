// The Parts Catalog: every piece of the page is drawn from these parts.
// Mirrored from the design system "The Parts Catalog" (its components/src/index.tsx), less its theme-pack
// section: the app's own packs and palettes are in stores/themes.store.ts. Each part draws with the pc-*
// classes in styles/parts.css and the tokens in styles/tokens.css and palettes.css, so it follows
// data-theme and data-palette with no props. Change a part in the catalog first, then here, so the two
// stay one design. What the catalog doesn't have yet is listed in notes/parts-catalog-plan.md.

import * as React from "react";
import { cx } from "../utils/format.ts";

// ---------------------------------------------------------------------------
// The app's 81 line icons (24 grid, 1.8 stroke, round caps). components/bits.tsx draws them too.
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
  children: React.ReactNode;
}

/** A crew member's swatch, name and what they're doing, as a button that opens their page. */
export function CrewTag({ crew, meta, current, className, children, ...rest }: CrewTagProps) {
  return (
    <button type="button" {...rest} className={cx("pc-crew", className)} data-crew={crew} aria-current={current || undefined}>
      {children}{meta !== undefined && <> <span className="pc-meta">{meta}</span></>}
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
}

/** The message box: a ruled box that grows with the text, takes a 2px accent edge on focus, and has Send or Stop at its foot. */
export function Composer({ placeholder, value, onChange, onSend, onAttach, attachments, meta, sendLabel = "Send",
  running, onStop, label = "Message", maxHeight = 240 }: ComposerProps) {
  const [own, setOwn] = React.useState("");
  const box = React.useRef<HTMLTextAreaElement>(null);
  const text = value ?? own;
  const set = (t: string) => { if (value === undefined) setOwn(t); onChange?.(t); };
  const empty = !text.trim();
  const send = () => { if (empty) return; onSend?.(text); if (value === undefined) setOwn(""); };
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
      <textarea ref={box} rows={1} aria-label={label} placeholder={placeholder} value={text} onChange={e => set(e.target.value)}
        onKeyDown={e => { if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) { e.preventDefault(); send(); } }} />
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
}

/** The strip across the top: the mark and camp name, what needs the person, the status, then tools. */
export function TopBar({ place, logoSrc, decisions, onDecisions, status, tools }: TopBarProps) {
  return (
    <header className="pc-top">
      <div className="pc-top__brand">{logoSrc && <img src={logoSrc} alt="" />}<b>Outpost</b><span className="pc-label">{place}</span></div>
      {!!decisions && (
        <Button variant="primary" small onClick={onDecisions}>
          {decisions === 1 ? "1 decision needs you" : `${decisions} decisions need you`}
        </Button>
      )}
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
  children: React.ReactNode;
}

/** One row of the side list: icon and name, then a count or a mono aside. Long names cut with an ellipsis. */
export function NavItem({ icon, current, count, needs, aside, running, thread, className, children, ...rest }: NavItemProps) {
  return (
    <li>
      <button type="button" {...rest} aria-current={current || undefined} data-state={thread === "idle" ? "idle" : undefined}
        className={cx("pc-nav__item", thread && "pc-nav__item--thread", className)}>
        {icon && !thread && <Icon name={icon} />}
        <span className="pc-nav__name">{children}</span>
        {count !== undefined && <Count needs={needs}>{count}</Count>}
        {aside && <span className={cx("pc-nav__aside", running && "pc-nav__aside--run")}>{aside}</span>}
      </button>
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
  children: React.ReactNode;
}

/** One row of a menu: an icon or tick, the words, then a key or a note. */
export function MenuItem({ icon, kbd, meta, danger, checked, className, children, ...rest }: MenuItemProps) {
  const radio = checked !== undefined;
  return (
    <button type="button" {...rest} role={radio ? "menuitemradio" : "menuitem"} aria-checked={radio ? checked : undefined}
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

/** A plate that floats over a faded page for one short task. Escape closes it; focus goes in when it opens. */
export function Dialog({ no, title, onClose, foot, children, closeOnScrim = true }: DialogProps) {
  const box = React.useRef<HTMLElement>(null);
  const id = React.useId();
  React.useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    const first = box.current?.querySelector<HTMLElement>("input, textarea, select, button:not([aria-label='Close'])");
    (first ?? box.current)?.focus();
    return () => before?.focus?.();
  }, []);
  const onKey = (ev: React.KeyboardEvent) => { if (ev.key === "Escape") { ev.stopPropagation(); onClose(); } };
  return (
    <>
      <div className="pc-scrim" onClick={closeOnScrim ? onClose : undefined} />
      <section ref={box} className="pc-dialog" role="dialog" aria-modal="true" aria-labelledby={id} tabIndex={-1} onKeyDown={onKey}>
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
  /** Messages waiting their turn, numbered under the plan. */
  queued?: React.ReactNode[];
  /** Send a queued message now, in the middle of the run. */
  onSteer?: (index: number) => void;
  onRemove?: (index: number) => void;
  /** Open at first. Default false: the head says enough. */
  defaultOpen?: boolean;
}

/** The running plan above the message box: one ruled head that counts, and the steps folded under it. */
export function RunCard({ steps, quests = 0, queued = [], onSteer, onRemove, defaultOpen = false }: RunCardProps) {
  const [open, setOpen] = React.useState(defaultOpen);
  const id = React.useId();
  const done = steps.filter(s => s.state === "done").length;
  const head = [`Plan: ${done} of ${steps.length} done`, quests > 0 && `${quests} quest${quests === 1 ? "" : "s"} out`,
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
}

/** A box you type in to filter a long list, then pick with the arrows and Enter: a repository, a crew member, a file. */
export function Combobox({ label, options, value, onChange, placeholder, empty = "No match", defaultOpen = false }: ComboboxProps) {
  const chosen = options.find(o => o.value === value);
  const [text, setText] = React.useState(chosen?.label ?? "");
  const [open, setOpen] = React.useState(defaultOpen);
  const [active, setActive] = React.useState(0);
  const id = React.useId();
  const q = text.trim().toLowerCase();
  const shown = !q || (chosen && text === chosen.label) ? options : options.filter(o => o.label.toLowerCase().includes(q));
  React.useEffect(() => { setText(chosen?.label ?? ""); }, [chosen?.label]);
  const pick = (o: ComboOption) => { onChange(o.value); setText(o.label); setOpen(false); };
  const onKey = (ev: React.KeyboardEvent<HTMLInputElement>) => {
    if (ev.key === "ArrowDown" || ev.key === "ArrowUp") {
      ev.preventDefault();
      if (!open) { setOpen(true); setActive(Math.max(0, shown.findIndex(o => o.value === value))); return; }
      const step = ev.key === "ArrowDown" ? 1 : -1;
      setActive(a => (a + step + shown.length) % Math.max(1, shown.length));
    } else if (ev.key === "Enter" && open && shown[active]) {
      ev.preventDefault(); pick(shown[active]);
    } else if (ev.key === "Escape") {
      if (open) { ev.stopPropagation(); setOpen(false); setText(chosen?.label ?? ""); }
    }
  };
  const mark = (s: string) => {
    const at = q ? s.toLowerCase().indexOf(q) : -1;
    return at < 0 ? s : <>{s.slice(0, at)}<b>{s.slice(at, at + q.length)}</b>{s.slice(at + q.length)}</>;
  };
  return (
    <span className="pc-combo" data-open={open || undefined}>
      <input className="pc-input pc-combo__input" role="combobox" aria-label={label} aria-expanded={open} aria-controls={id} aria-autocomplete="list"
        aria-activedescendant={open && shown[active] ? id + "-" + active : undefined} value={text} placeholder={placeholder}
        onChange={e => { setText(e.target.value); setOpen(true); setActive(0); }} onKeyDown={onKey}
        onFocus={() => setOpen(true)} onBlur={() => { setOpen(false); setText(chosen?.label ?? ""); }} />
      <Icon name="chevron" className="pc-combo__chev" />
      <ul className="pc-combo__list" id={id} role="listbox" hidden={!open} aria-label={label}>
        {shown.length === 0 && <li className="pc-combo__empty" role="presentation">{empty}</li>}
        {shown.map((o, i) => (
          <li key={o.value} id={id + "-" + i} role="option" aria-selected={o.value === value} data-active={i === active || undefined}
            className="pc-combo__opt" onMouseDown={e => { e.preventDefault(); pick(o); }} onMouseEnter={() => setActive(i)}>
            <Icon name="check" className="pc-tick" />
            <span className="pc-combo__label">{mark(o.label)}</span>
            {o.meta && <span className="pc-meta">{o.meta}</span>}
          </li>
        ))}
      </ul>
    </span>
  );
}
