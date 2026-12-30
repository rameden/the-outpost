// The Parts Catalog: every piece of the page is drawn from these parts.
// Written by scripts/parts-sync.ts from the design system "The Parts Catalog" (its components/src/index.tsx):
// change a part in the catalog, then run the script, so the two stay one design. Each part draws with the
// pc-* classes in styles/parts.css and the tokens in styles/tokens.css and palettes.css, so it follows
// data-theme and data-palette with no props. What the catalog doesn't have yet: notes/parts-catalog-plan.md.
// Catalog version 1798558605-8ee4.

import * as React from "react";
import { cx } from "../utils/format.ts";
import { useModal as usePageModal } from "../hooks/useModal.ts"; // App patch (parts-sync.ts): one modal stack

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
  mic: "M12 3.500a3 3 0 00-3 3v5a3 3 0 006 0v-5a3 3 0 00-3-3zM6 11.500a6 6 0 0012 0M12 17.500V21M9 21h6", // App patch (parts-sync.ts): a microphone: dictation in the message box (TalkButton)
} as const;

/** The name of one of the app's icons. */
export type IconName = keyof typeof ICONS;

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------


/** The crew colours. Anything else draws in c-other. */
export type Crew = "quartermaster" | "scout" | "scribe" | "artificer" | "warden" | "wizard" | "surveyor" /* App patch (parts-sync.ts): the senior engineer */ | "outrider" /* App patch (parts-sync.ts): Velocity's crew member */ | "other";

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
  /** It waits on the person: filled in accent with accent-ink figures. */
  needs?: boolean;
  /** App patch (parts-sync.ts). What it counts, on hover. */
  title?: string;
}

/** A small sans number in even figures after a name: tabs, nav rows, rails. */
export function Count({ children, needs, title }: CountProps) {
  return <span className={cx("pc-count", needs && "pc-count--needs")} title={title}>{children}</span>;
}

/** A key or chord, in mono, inside a button or a menu row. */
export function Kbd({ children }: { children: React.ReactNode }) {
  return <span className="pc-kbd">{children}</span>;
}

// ---------------------------------------------------------------------------
// PC-01 Button
// ---------------------------------------------------------------------------

export interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  /** outline (default), primary (the one filled button per view), quiet, or danger (red words on the ordinary outline). */
  variant?: "outline" | "primary" | "quiet" | "danger";
  small?: boolean;
  /** An icon before the words. With no children the button is square: give it an aria-label. */
  icon?: IconName;
  /** A key shown at the end, such as ⌘↵. */
  kbd?: string;
}

/** The one button: outlined by default, filled amber at most once per view, quiet for Cancel, red words for danger. */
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
  /** The label above the box, in 600 13px sans `muted`, sentence case. It names the box (a label tied to it by id). */
  label: React.ReactNode;
  /** One line under the box, read out with it; turns bad with `error`. */
  hint?: React.ReactNode;
  /** The value is wrong: the box gets a bad edge and aria-invalid, and the hint says why. */
  error?: boolean;
  /** The value can be read and copied but not changed here: say why in `hint`. Give the Input `readOnly` too. */
  readOnly?: boolean;
  className?: string;
  style?: React.CSSProperties;
  /** One Input, Select or TextArea. Its own id and aria-describedby are kept. */
  children: React.ReactNode;
}

/** A label, one box to type in or pick from, and a hint. The box always has a field-coloured edge, unless it is read-only. */
export function Field({ label, hint, error, readOnly, className, style, children }: FieldProps) {
  const auto = React.useId();
  const hintId = auto + "-hint";
  const only = React.Children.count(children) === 1 && React.isValidElement(children) ? children as React.ReactElement<any> : null;
  const boxId: string = only?.props.id ?? auto + "-box";
  const box = only ? React.cloneElement(only, {
    id: boxId,
    "aria-invalid": error || only.props["aria-invalid"] || undefined,
    "aria-describedby": [only.props["aria-describedby"], hint ? hintId : null].filter(Boolean).join(" ") || undefined,
  }) : children;
  return (
    <div className={cx("pc-field", error && "pc-field--bad", readOnly && "pc-field--ro", className)} style={style}>
      <span className="pc-field__top"><label className="pc-label" htmlFor={only ? boxId : undefined}>{label}</label>{readOnly && <span className="pc-ro"><Icon name="lock" />Read only</span>}</span>
      {box}
      {hint && <span className="pc-hint" id={hintId}>{hint}</span>}
    </div>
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

/** A check, a radio or a switch, with its words beside it. The whole row is the target. */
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
  /** Draw the choices as quiet text links (no boxes), as in a Diff's head: the chosen one in accent-deep 600. */
  links?: boolean;
}

/** Two to four buttons that pick one way to show something; the chosen one gets the 2px accent line. */
export function Segmented<T extends string = string>({ label, options, value, onChange, links }: SegmentedProps<T>) {
  return (
    <span className={cx("pc-seg", links && "pc-seg--links")} role="group" aria-label={label}>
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

/** A word and a glyph in a soft sans pill, tinted by tone, that says where a piece of work stands. */
export function Stamp({ tone = "idle", children, land }: StampProps) {
  return <span className={cx("pc-stamp", tone !== "idle" && "pc-stamp--" + tone, land && "pc-stamp--land")}>{children}</span>;
}

// ---------------------------------------------------------------------------
// PC-05 Crew tag
// ---------------------------------------------------------------------------

export interface CrewTagProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  crew: Crew;
  /** What they're doing, after the name: give it only while they're out ("Reading the docs"). */
  meta?: React.ReactNode;
  /** The member whose page is open. */
  current?: boolean;
  /** Paths in a 24-unit box, drawn as a line mark in their colour like the crew's own (an added member's drawing). Same as Avatar's mark. */
  mark?: React.ReactNode;
  /** Anything else to show in the ring instead of a drawing, such as an img. Same as Avatar's picture. */
  picture?: React.ReactNode;
  /** The older name for mark. */
  drawing?: React.ReactNode;
  /** active (a 2px border in their colour) or waiting (in the accent). The border is there, clear, the rest of the time. */
  status?: "idle" | "active" | "waiting";
  children: React.ReactNode;
}

/** A crew member as the slim crew bar draws them: their ring, their name and, while they're out, what they're doing. Opens their page. */
export function CrewTag({ crew, meta, current, mark, picture, drawing, status, className, children, ...rest }: CrewTagProps) {
  return (
    <button type="button" {...rest} className={cx("pc-crew", className)} data-crew={crew} data-status={status && status !== "idle" ? status : undefined}
      aria-current={current || undefined}>
      <Avatar crew={crew} size={22} mark={mark ?? drawing} picture={picture} initial={typeof children === "string" ? children : undefined} />
      <span className="pc-crew__name">{children}</span>
      {meta !== undefined && meta !== null && <span className="pc-meta pc-crew__meta">{meta}</span>}
    </button>
  );
}

/** A crew member's dot and name, for the right edge of a step. */
export function Who({ crew, children }: { crew: Crew; children: React.ReactNode }) {
  return <span className="pc-who" data-crew={crew}>{children}</span>;
}

// ---------------------------------------------------------------------------
// PC-06 Plate
// ---------------------------------------------------------------------------

export interface PlateProps {
  /** The plate's number in quiet sans with even figures: EXP-014, PLAN 01. */
  no?: React.ReactNode;
  title: React.ReactNode;
  /** A Stamp at the right of the head. Leave it out when status already says where the work stands. */
  stamp?: React.ReactNode;
  /** An icon before the title for where the work stands: done a green check, fail a red cross, wait the accent bell, run the accent arrows, idle a quiet clock. */
  status?: "idle" | "run" | "wait" | "done" | "fail";
  /** What the icon says to a screen reader. Defaults: Done, Failed, Needs you, Working, Not started. */
  statusLabel?: string;
  /** A small button at the right of the head, in the stamp's place: Open report. */
  action?: React.ReactNode;
  /** wait draws the accent edge for work that needs the person; quiet drops the edge. */
  tone?: "wait" | "quiet";
  /** Actions and meta under a hairline. */
  foot?: React.ReactNode;
  className?: string;
  /** Wrap prose in PlateBody; lists such as a WorkOrder's steps go in as they are. */
  children?: React.ReactNode;
}

/** A numbered sheet for one finding, plan or report: head, body, foot. */
const PLATE_STATUS: Record<NonNullable<PlateProps["status"]>, [IconName, string]> = {
  done: ["check", "Done"], fail: ["x", "Failed"], wait: ["bell", "Needs you"], run: ["refresh", "Working"], idle: ["clock", "Not started"],
};

export function Plate({ no, title, stamp, status, statusLabel, action, tone, foot, className, children }: PlateProps) {
  const mark = status && PLATE_STATUS[status];
  return (
    <section className={cx("pc-plate", tone && "pc-plate--" + tone, className)}>
      <header className="pc-plate__head">
        <h3 className="pc-plate__title">
          {mark && <span className={"pc-plate__mark pc-plate__mark--" + status}><Icon name={mark[0]} /><span className="pc-sr">{(statusLabel ?? mark[1]) + ": "}</span></span>}
          <span>{title}</span>
        </h3>
        {no !== undefined ? <span className="pc-no">{no}</span> : <span />}
        {(stamp || action) && <span className="pc-plate__end">{stamp}{action}</span>}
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
  /** The person's own request: You in bold sans, the body at 500. */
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
  /** App patch (parts-sync.ts). The column names its row: its cells are row headers. */
  rowHead?: boolean;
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

/** A ruled table with bold sans column labels and right-aligned numbers. A sortable column's head is a button: press it to sort, again to reverse. */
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
                {c.label}<svg className="pc-sort__mark" viewBox="0 0 12 12" aria-hidden="true" focusable="false">
                  {!on ? <path d="M3 5 L6 2 L9 5 M3 7 L6 10 L9 7" />
                    : sort!.dir === "ascending" ? <path d="M3 7.5 L6 4.5 L9 7.5" /> : <path d="M3 4.5 L6 7.5 L9 4.5" />}
                </svg>
              </button>
            ) : c.label}
          </th>
        );
      })}</tr></thead>
      <tbody>
        {sorted.map((r, i) => (
          <tr key={i}>{columns.map(c => c.rowHead ? <th key={c.key} scope="row">{r[c.key]}</th> : <td key={c.key} className={c.num ? "num" : undefined}>{r[c.key]}</td>)}</tr>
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
  /** App patch (parts-sync.ts). Gives each tab the id `${ids}-${tab}`, controlling the panel `${ids}-${tab}-pane`. */
  ids?: string;
}

/** Words on the page's colour with a 2px accent line under the open one. Arrow keys move between them; Home and End go to the first and last. */
export function Tabs({ tabs, value, onChange, label, ids }: TabsProps) {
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
        <button key={t.id} type="button" className="pc-tab" role="tab" data-tab={t.id} id={ids && `${ids}-${t.id}`} aria-controls={ids && `${ids}-${t.id}-pane`}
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
  /** Called once with the text on Send, ⌘↵ or Ctrl↵. Send waits until there is something to send. While the crew is out, `how.steer` says whether to steer the run now or queue the message. With a RichInput, give onSendRich instead to get the tokens; when it is given, onSend is not called. */
  onSend?: (text: string, how: SendHow) => void;
  /** Shows the + button. */
  onAttach?: () => void;
  /** AttachmentChips, shown in a row above the text. */
  attachments?: React.ReactNode;
  /** Quiet sans words between the buttons: model, when it starts, who reads it. */
  meta?: React.ReactNode;
  sendLabel?: string;
  /** Kept for older code and ignored: Send never shows an icon or a key. ⌘↵ / Ctrl↵ still sends. */
  sendKbd?: boolean;
  /** The crew is out: Send gives way to the app's split action button, a red Stop with a chevron for Queue or Steer (a SendButton). */
  running?: boolean;
  onStop?: () => void;
  /** While running: Stop shows Stopping… */
  stopping?: boolean;
  /** While running, what ⌘↵ / Ctrl↵ and the Queue or Steer button do with a new message: queue it (false) or steer the run now (true). */
  steer?: boolean;
  onSteer?: (steer: boolean) => void;
  /** The pack's words, for the Queue, Steer and Stop titles: { crew: "staff", expedition: "assignment" }. */
  words?: PackWords;
  /** At the right end, just before Send: a ContextMeter, as the app sets its meter. */
  meter?: React.ReactNode;
  /** The box's name for screen readers. Default "Message". */
  label?: string;
  /** Tallest the box grows before it scrolls, in px. Default 240. */
  maxHeight?: number;
  /** Crew to offer after @. Giving this or commands swaps the plain box for a RichInput (value and onChange then only report). */
  mentions?: Suggestion[];
  /** Commands to offer after / at the start of a line. */
  commands?: Suggestion[];
  /** With a RichInput: called once with the text and the tokens on Send, in place of onSend. */
  onSendRich?: (value: RichValue, how: SendHow) => void;
  /** With a RichInput: words to start with. */
  defaultText?: string;
  /** With a RichInput: focus it at the end of its words on mount. */
  autoFocus?: boolean;
  /** App patch (parts-sync.ts): the app's own box in place of the textarea. The caller keeps the text (give value too) and the box's keys. */
  input?: React.ReactNode;
  /** App patch (parts-sync.ts): quiet buttons after +, for where and how the message goes: the project, the folders, the model. */
  tools?: React.ReactNode;
  /** App patch (parts-sync.ts): more for the + button: its name, and aria-expanded while what it opens is open. */
  attachProps?: React.ButtonHTMLAttributes<HTMLButtonElement>;
  attachRef?: React.Ref<HTMLButtonElement>;
  /** App patch (parts-sync.ts): whether there's something to send, when the caller knows better than the text (attachments alone are a message). */
  canSend?: boolean;
  /** App patch (parts-sync.ts): a message is on its way: Send waits and says so. */
  sending?: boolean;
  /** App patch (parts-sync.ts): files are held over the box: FileDrop's dashed accent edge on the accent tint. */
  dropping?: boolean;
  /** App patch (parts-sync.ts): Enter alone sends, and Shift-Enter is a new line. For the plain box. */
  enterSends?: boolean;
  /** App patch (parts-sync.ts): a TalkButton, just before Send: dictation. */
  talk?: React.ReactNode;
  /** App patch (parts-sync.ts): what says the box is listening, in the foot's gap up against the TalkButton: a Waveform, which takes the room there is, and after it the time or a Spinner. Words for a screen reader go in a pc-sr span. */
  listening?: React.ReactNode;
}

/** How a message was sent: while the crew is out, steer says whether it goes in now (true) or waits in the queue (false). */
export interface SendHow { running: boolean; steer: boolean; }

/** A theme pack's own words for the crew and a run (ThemePack's words). Any left out read as the Guild's: crew, expedition. */
export interface PackWords { crew?: string; expedition?: string; quest?: string; /** App patch (parts-sync.ts): more than one quest. */ quests?: string; camp?: string; }
const packWords = (w?: PackWords) => ({ crew: "crew", expedition: "expedition", quest: "quest", quests: `${w?.quest ?? "quest"}s`, camp: "camp", ...w });

/** The message box: a ruled box that grows with the text, takes a 2px accent edge on focus, and has Send at its foot, or while the crew is out the split Stop with Queue or Steer. Give it mentions or commands and it becomes the app's contentEditable box, with @ and / suggestions at the caret. */
export function Composer({ placeholder, value, onChange, onSend, onAttach, attachments, meta, sendLabel = "Send",
  running, onStop, stopping, steer, onSteer, words, meter, label = "Message", maxHeight = 240, mentions, commands, onSendRich, defaultText, autoFocus, input, tools, attachProps, attachRef, canSend, sending, dropping, enterSends, talk, listening }: ComposerProps) {
  const pw = packWords(words);
  const [own, setOwn] = React.useState(defaultText ?? "");
  const box = React.useRef<HTMLTextAreaElement>(null);
  const rich = React.useRef<RichInputHandle>(null);
  const isRich = !!(mentions || commands);
  const text = isRich ? own : value ?? own;
  const set = (t: string) => { if (value === undefined || isRich) setOwn(t); onChange?.(t); };
  const empty = canSend === undefined ? !text.trim() : !canSend;
  const how: SendHow = { running: !!running, steer: !!running && !!steer };
  const send = () => {
    if (empty) return;
    if (isRich) {
      const v = rich.current?.value() ?? { text, tokens: [] };
      if (onSendRich) onSendRich(v, how); else onSend?.(v.text, how);
      rich.current?.clear(); setOwn(""); return;
    }
    onSend?.(text, how); if (value === undefined) setOwn("");
  };
  React.useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = Math.min(el.scrollHeight, maxHeight) + "px";
    el.style.overflowY = el.scrollHeight > maxHeight ? "auto" : "hidden";
  }, [text, maxHeight]);
  return (
    <div className={cx("pc-composer", dropping && "pc-composer--drop")}>
      {attachments && <div className="pc-composer__chips">{attachments}</div>}
      {input ?? (isRich
        ? <RichInput ref={rich} mentions={mentions} commands={commands} placeholder={placeholder} label={label} maxHeight={maxHeight}
            defaultValue={defaultText} autoFocus={autoFocus} onChange={v => set(v.text)} onSubmit={send} />
        : <textarea ref={box} rows={1} aria-label={label} placeholder={placeholder} value={text} onChange={e => set(e.target.value)}
            onKeyDown={e => { if (e.key === "Enter" && (enterSends ? !e.shiftKey : e.metaKey || e.ctrlKey) && !e.nativeEvent.isComposing) { e.preventDefault(); send(); } }} />)}
      <div className="pc-composer__foot">
        {onAttach && <Button variant="quiet" small icon="plus" aria-label="Attach" {...attachProps} ref={attachRef} onClick={onAttach} />}
        {tools && <span className="pc-composer__tools">{tools}</span>}
        {meta && <span className="pc-meta">{meta}</span>}
        {listening && <span className="pc-composer__listening">{listening}</span>}
        {meter && <span className="pc-composer__meter">{meter}</span>}
        {talk}
        {running && <Button small onClick={send} disabled={empty || sending} title={(steer ? `Say it to the ${pw.crew} now` : `Send once the ${pw.expedition} has finished`) + " (⌘↵ / Ctrl↵)"}>{steer ? "Steer" : "Queue"}</Button>}
        {running
          ? <SendButton running onStop={onStop} stopping={stopping} steer={steer} onSteer={onSteer} words={words} />
          : <Button variant="primary" small onClick={send} disabled={empty || sending} aria-busy={sending || undefined}>{sendLabel}</Button>}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// App patch (parts-sync.ts): Talk button, Waveform and Key capture. Dictation in the message box and its key in Settings; not in the catalog yet.
// ---------------------------------------------------------------------------

export interface TalkButtonProps extends Omit<ButtonProps, "variant" | "small" | "icon" | "kbd" | "children"> {
  /** The microphone is open: the button stays pressed, and the next press ends it. */
  listening?: boolean;
  /** What was said is on its way back as text: the button waits. */
  busy?: boolean;
  /** Why it can't listen here (a page that isn't secure), as its tooltip. It shows as off but still takes a press, so the caller can say why in the open. */
  off?: string;
  /** The key that does the same, for its tooltip: Ctrl+Shift+Space. */
  keys?: string;
  /** The key is pressed once to start and again to stop, not held: the tooltip says so. */
  tap?: boolean;
}

/** App patch (parts-sync.ts). The microphone in the message box's foot: press to talk, press again to stop. A quiet icon Button that stays pressed, with a solid 2px accent edge, while it listens. */
export const TalkButton = React.forwardRef<HTMLButtonElement, TalkButtonProps>(function TalkButton(
  { listening, busy, off, keys, tap, className, title, ...rest }, ref) {
  return (
    <Button variant="quiet" small icon="mic" aria-label="Dictate" aria-pressed={off ? undefined : !!listening} aria-disabled={off ? true : undefined} aria-busy={busy || undefined}
      title={title ?? off ?? (listening ? "Stop listening, and put your words in the box" : `Dictate${keys ? (tap ? ` (or press ${keys}, talk, and press it again)` : ` (or hold ${keys} and talk)`) : ""}`)}
      {...rest} ref={ref} className={cx("pc-talk", className)} />
  );
});

export interface WaveformProps {
  /** How loud it has been, oldest first, each from 0 (silence) to 1: a dash for each. The last is now. */
  levels: number[];
  /** It has stopped listening: the dashes stand as they were, in the quiet colour. */
  still?: boolean;
  /** Its name for screen readers. Default "Microphone level". */
  label?: string;
}

/** App patch (parts-sync.ts). How loud the microphone has heard you: a row of dashes, the newest at the right, each standing up in accent as far as the sound was loud. It fills the room it's given, and the oldest fade as they run off its left end. It moves many times a second, so keep it out of a live region. */
export function Waveform({ levels, still, label = "Microphone level" }: WaveformProps) {
  const at = (v: number) => Math.round(Math.max(0, Math.min(1, v || 0)) * 100);
  return (
    <span className="pc-wave" role="meter" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={at(levels[levels.length - 1])} data-still={still || undefined}>
      {levels.map((v, i) => <i key={i} data-on={at(v) > 6 || undefined} style={{ "--v": at(v) / 100 } as React.CSSProperties} />)}
    </span>
  );
}

export interface KeyCaptureProps {
  /** What the key does, for screen readers and the button: Dictation key. */
  label: string;
  /** The key as it's set now, as it's written: Ctrl+Shift+Space. */
  keys: string;
  /** A key came down while it waited (Ctrl, Shift, Alt or ⌘ alone included). Answer true to take it, and it stops waiting; false and it waits on, say for the rest of a chord or after a key you refused. */
  onKey: (ev: React.KeyboardEvent<HTMLButtonElement>) => boolean;
  /** It began or stopped waiting, so the page can hold its own shortcuts off meanwhile. */
  onWaiting?: (waiting: boolean) => void;
  /** Puts the default back. Shown when given: give it only while the key isn't the default. */
  onReset?: () => void;
  /** The line under it: why the last key was refused, or what else is known to take the one that's set. */
  note?: React.ReactNode;
  /** bad (default): refused. wait: set, with a caution. */
  tone?: "bad" | "wait";
}

/** App patch (parts-sync.ts). A keyboard shortcut you set by pressing it: the key as it is in a Kbd, and a Button that waits for the new one with a solid 2px accent edge. Esc, Tab or a click elsewhere stops the wait and keeps the key. */
export function KeyCapture({ label, keys, onKey, onWaiting, onReset, note, tone = "bad" }: KeyCaptureProps) {
  const [waiting, setWaiting] = React.useState(false);
  const down = React.useRef(false); // a key went down while it waited: its coming up isn't a press of the button
  const noteId = React.useId();
  const wait = (on: boolean) => { if (on !== waiting) { setWaiting(on); onWaiting?.(on); } };
  const still = React.useRef(waiting);
  still.current = waiting;
  React.useEffect(() => () => { if (still.current) onWaiting?.(false); }, []); // taken away while it waited // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <div className="pc-keycap">
      <div className="pc-keycap__row">
        <Kbd>{keys}</Kbd>
        <Button small className="pc-keycap__set" aria-pressed={waiting} aria-label={waiting ? `Press the new ${label.toLowerCase()}. Esc keeps ${keys}.` : `Change the ${label.toLowerCase()}, now ${keys}`} aria-describedby={note ? noteId : undefined}
          onClick={() => wait(!waiting)} onBlur={() => wait(false)}
          onKeyDown={e => {
            if (!waiting) return;
            if (e.key === "Tab" && !e.ctrlKey && !e.altKey && !e.metaKey) return; // the keyboard's way out
            e.preventDefault(); e.stopPropagation();
            down.current = true;
            if (e.key === "Escape" && !e.ctrlKey && !e.altKey && !e.metaKey && !e.shiftKey) return wait(false);
            if (onKey(e)) wait(false);
          }}
          onKeyUp={e => { if (!down.current) return; e.preventDefault(); if (!["Control", "Shift", "Alt", "Meta"].includes(e.key)) down.current = false; }}>
          {waiting ? "Press the new key…" : "Change"}
        </Button>
        {waiting ? <span className="pc-keycap__hint">Esc keeps {keys}</span> : onReset && <LinkButton icon={false} onClick={onReset}>Back to the default</LinkButton>}
      </div>
      {note && <p className="pc-keycap__note" id={noteId} data-tone={tone} role={tone === "bad" ? "alert" : "status"}>{note}</p>}
    </div>
  );
}

// ---------------------------------------------------------------------------
// App patch (parts-sync.ts): Velocity bar, Velocity button, Read-back and Action ring. Velocity's own parts (you say what you want, and a crew member works the page); not in the catalog yet.
// ---------------------------------------------------------------------------
export type VelocityState = "idle" | "listening" | "working" | "confirm" | "done" | "error" | "off";

export interface VelocityBarProps {
  /** Where the ask stands. idle: on, and waiting for you. listening: the microphone is open. working: from the moment you let go until the line comes back, so a slow turn never sits silent. confirm: a send or an answer waits for your yes (its ReadBack is the bar's children). done and error: the line that came back. off: Velocity is switched off. */
  state: VelocityState;
  /** The crew member's name in the pack in use. Default "Outrider". */
  name?: string;
  /** The name as a sentence says it, with "the" when it takes one: "the Outrider", "Turbo". Default "the" and the name. */
  called?: string;
  /** Their ring, in place of the CrewMark the bar draws: the pack's picture of them. */
  mark?: React.ReactNode;
  /** Your words as heard: so far while it listens, and in full after. For a typed ask, what you typed. */
  heard?: string;
  /** The one line back: what was done, or what went wrong. When off, why (default "Velocity is off."). */
  reply?: React.ReactNode;
  /** While it listens, how loud each moment was, oldest first, each 0 to 1: a Waveform's levels. */
  levels?: number[];
  /** The talk key as it's written: Ctrl+Alt+Space. */
  keys?: string;
  /** The key is pressed once to start and again to stop, not held. */
  tap?: boolean;
  /** Why the microphone can't be used here (it was refused, the page isn't secure): the Talk button shows as off, and the bar says to type. */
  noMic?: string;
  /** The Talk button was pressed: start listening, or stop. Left out, the bar has no Talk button. */
  onTalk?: () => void;
  /** A typed ask, on Enter or the Ask button. Left out, the bar has no field to type in. */
  onAsk?: (text: string) => void;
  /** What's typed, when the caller keeps it (with onText). Left out, the bar keeps it and empties the field after an ask. */
  text?: string;
  onText?: (text: string) => void;
  /** Stops a listen or a turn that's under way: a quiet button with Esc on it. The key itself is the caller's. */
  onStop?: () => void;
  /** The quiet words at the end of the line, in place of the bar's own: how this listen ends, when it wasn't the key that began it. */
  hint?: React.ReactNode;
  /** Small Buttons at the end of the line: Turn on when it's off, Try again after an error. */
  actions?: React.ReactNode;
  /** Under the line: the ReadBack, while state is confirm. */
  children?: React.ReactNode;
  className?: string;
}

const VELOCITY_SAYS: Record<Exclude<VelocityState, "idle">, [NonNullable<StampProps["tone"]>, string]> = {
  listening: ["run", "Listening"], working: ["run", "Working"], confirm: ["wait", "Needs your yes"],
  done: ["done", "Done"], error: ["fail", "Didn't work"], off: ["idle", "Off"],
};

/** App patch (parts-sync.ts). Velocity in one bar: the crew member's ring, a box that is the field you type an ask in and, while one is under way, your words as they were heard, the Talk button, and under them one line that says where it stands (listening with the level, working, needs your yes, done, didn't work, off) and what came back. It takes the keyboard only when you click into it. The box is one line and one height in every state: words arriving as you speak run off its left end. */
export function VelocityBar({ state, name = "Outrider", called = `the ${name}`, mark, heard, reply, levels, keys, tap, noMic, onTalk, onAsk, text, onText, onStop, hint, actions, children, className }: VelocityBarProps) {
  const [own, setOwn] = React.useState("");
  const typed = text ?? own;
  const type = (next: string) => { if (text === undefined) setOwn(next); onText?.(next); };
  const ask = () => { const said = typed.trim(); if (!said || !onAsk) return; onAsk(said); if (text === undefined) setOwn(""); };
  const under = state === "listening" || state === "working" || state === "confirm"; // an ask is under way: the box shows what was heard
  const box = React.useRef<HTMLDivElement>(null);
  // The newest words stay in sight: a long sentence runs off the box's left end, and the box never wraps or grows.
  React.useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    el.scrollLeft = el.scrollWidth;
    el.toggleAttribute("data-over", el.scrollWidth > el.clientWidth + 1);
  }, [heard, under]);
  const says = state === "idle" ? null : VELOCITY_SAYS[state];
  const quote = heard && (state === "done" || state === "error") ? <q className="pc-vbar__quote" title={heard}>{heard}</q> : null;
  const how = hint ?? (
    state === "idle" ? (noMic ? <>{noMic}{onAsk && " Type what you want instead."}</>
      : onTalk && keys ? (tap ? <>Press <Kbd>{keys}</Kbd>, say what you want, and press it again{onAsk && ", or type it"}.</> : <>Hold <Kbd>{keys}</Kbd> and say what you want{onAsk && ", or type it"}.</>)
      : onAsk ? "Type what you want, and press Enter." : null)
    : state === "listening" && keys ? (tap ? <>Press <Kbd>{keys}</Kbd> again when you're done.</> : <>Let go of <Kbd>{keys}</Kbd> when you're done.</>)
    : null);
  return (
    <section className={cx("pc-vbar", className)} data-state={state} aria-label={`Velocity: ${name}`}>
      <div className="pc-vbar__row">
        {mark ?? <CrewMark crew="outrider" label={name} size={24} state={state === "working" ? "working" : state === "confirm" ? "held" : state === "off" ? "off" : undefined} />}
        {under || !onAsk
          ? <div ref={box} className="pc-vbar__heard" role="group" aria-label="What was heard">{heard || <span className="pc-vbar__none">{state === "listening" ? "Say what you want…" : state === "off" ? "" : " "}</span>}</div>
          : <Input className="pc-vbar__box" aria-label={`Type what you want ${called} to do`} placeholder={`Ask ${called}…`} enterKeyHint="send" autoComplete="off" value={typed} disabled={state === "off"}
              onChange={e => type(e.target.value)}
              onKeyDown={e => { if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); ask(); } }} />}
        {!under && onAsk && <Button small onClick={ask} disabled={state === "off" || !typed.trim()}>Ask</Button>}
        {onStop && (state === "listening" || state === "working") && <Button variant="quiet" small kbd="Esc" onMouseDown={e => e.preventDefault()} onClick={onStop}>{state === "listening" ? "Cancel" : "Stop"}</Button>}
        {onTalk && <TalkButton aria-label={`Talk to ${called}`} listening={state === "listening"} busy={state === "working"} off={noMic} keys={keys} tap={tap} disabled={state === "off"}
          title={noMic ?? (state === "listening" ? "Stop listening" : `Talk to ${called}${keys ? (tap ? ` (or press ${keys}, talk, and press it again)` : ` (or hold ${keys} and talk)`) : ""}`)}
          onMouseDown={e => e.preventDefault() /* the keyboard stays where it was */} onClick={onTalk} />}
      </div>
      <div className="pc-vbar__line">
        <span className="pc-vbar__said" role={state === "error" ? "alert" : "status"}>
          {says && <Stamp tone={says[0]}>{state === "working" && <Spinner label="" />}{says[1]}</Stamp>}
          {(state === "done" || state === "error") && reply != null && <span className="pc-vbar__reply">{reply}</span>}
          {state === "off" && <span className="pc-vbar__reply">{reply ?? "Velocity is off."}</span>}
          {quote}
        </span>
        {state === "listening" && levels && <Waveform levels={levels} />}
        {how && <span className="pc-vbar__hint">{how}</span>}
        {actions && <span className="pc-vbar__actions">{actions}</span>}
      </div>
      {children}
    </section>
  );
}

export interface VelocityButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  /** Velocity's mark, drawn by the page in its wordmark's colour. */
  mark?: React.ReactNode;
  /** The talk key as it's written: Ctrl+Alt+Space. */
  keys?: string;
  /** A turn is on (listening, working, a line back, a read-back): pressed, with a solid 2px accent edge. */
  pressed?: boolean;
  /** The bar hangs open from it. */
  open?: boolean;
  /** The word. Default "Velocity". */
  children?: React.ReactNode;
}

/** App patch (parts-sync.ts). The top bar's way into Velocity, and what its bar hangs from: the mark, the word and the talk key, quiet as the bar's own controls. Pressed while a turn is on, with a solid 2px accent edge. On a narrow window the word goes, and the mark and the key stay; on a phone's, the key goes too (there's no key to hold), and it's a 30px square like the bar's other icons. */
export const VelocityButton = React.forwardRef<HTMLButtonElement, VelocityButtonProps>(function VelocityButton(
  { mark, keys, pressed, open, className, children = "Velocity", type = "button", ...rest }, ref) {
  return (
    <button aria-label={typeof children === "string" ? children : undefined} {...rest} ref={ref} type={type} className={cx("pc-vbtn", className)} aria-pressed={!!pressed} aria-expanded={!!open}>
      {mark}<span className="pc-vbtn__word">{children}</span>{keys && <Kbd>{keys}</Kbd>}
    </button>
  );
});

export interface ReadBackProps {
  /** send (default): a request on its way to the crew. answer: an answer to a card that waits. */
  kind?: "send" | "answer";
  /** Where the words are going, as it reads in the sentence: "the Quartermaster". For an answer, what is being answered: "the Artificer's question". */
  to: string;
  /** The words about to go. */
  words: string;
  /** The sentence over the words, in place of the part's own ("Send this to the Quartermaster:"). */
  lead?: React.ReactNode;
  /** The button that lets them go. Default Send, or Answer. */
  action?: string;
  /** Yes: the words go, as they stand or as they were changed. */
  onSend: (words: string) => void;
  onCancel: () => void;
  /** Whether the words are being changed, when the caller keeps that (a spoken "change it" opens the box): with onEditing. Left out, the part keeps it. */
  editing?: boolean;
  onEditing?: (editing: boolean) => void;
  /** The words are on their way: the buttons wait. */
  busy?: boolean;
  /** What to say for each answer, shown beside the buttons. false: this one can't be answered by voice, and nothing is shown. */
  say?: false | { send?: string; change?: string; cancel?: string };
  /** Why the last try didn't go. */
  error?: React.ReactNode;
  /** The words can't be changed (an approve or a deny): no Change button. */
  fixed?: boolean;
}

/** App patch (parts-sync.ts). The words about to go and where they're going, read back before a send or an answer: Send, Change (the words become a box you edit in place; Enter sends, Esc goes back) and Cancel, with what to say for each. It doesn't take the keyboard as it appears, so a spoken yes and a click both answer it. On its own it's drawn as an ask card is; inside a VelocityBar it's the bar's lower half. */
export function ReadBack({ kind = "send", to, words, lead, action, onSend, onCancel, editing, onEditing, busy, say, error, fixed }: ReadBackProps) {
  const [own, setOwn] = React.useState(false);
  const changing = !fixed && (editing ?? own);
  const [draft, setDraft] = React.useState(words);
  const root = React.useRef<HTMLDivElement>(null);
  const id = React.useId();
  const change = (on: boolean) => { if (on) setDraft(words); if (editing === undefined) setOwn(on); onEditing?.(on); };
  // Opened, by a click or a spoken "change it": the box takes the keyboard, with the cursor after the last word.
  React.useEffect(() => {
    if (!changing) return;
    setDraft(words);
    const el = root.current?.querySelector<HTMLTextAreaElement>("textarea");
    if (el) { el.focus(); el.setSelectionRange(el.value.length, el.value.length); }
  }, [changing]); // eslint-disable-line react-hooks/exhaustive-deps
  const back = () => { const had = root.current?.contains(document.activeElement); change(false); if (had) requestAnimationFrame(() => root.current?.querySelector<HTMLElement>(".pc-readback__change")?.focus()); };
  const go = () => { const out = (changing ? draft : words).trim(); if (out && !busy) onSend(out); };
  const does = action ?? (kind === "answer" ? "Answer" : "Send");
  const s = say === false ? null : { send: "yes", change: "change it", cancel: "cancel", ...say };
  return (
    <div ref={root} className="pc-readback" data-kind={kind} role="group" aria-labelledby={id + "-lead"} aria-describedby={changing ? undefined : id + "-words"}>
      <div className="pc-readback__lead" id={id + "-lead"}>{lead ?? (kind === "answer" ? `Answer ${to} with:` : `Send this to ${to}:`)}</div>
      {changing
        ? <TextArea className="pc-readback__edit" aria-labelledby={id + "-lead"} rows={2} value={draft} disabled={busy} onChange={e => setDraft(e.target.value)}
            onKeyDown={e => {
              if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); go(); }
              else if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); back(); }
            }} />
        : <blockquote className="pc-readback__words" id={id + "-words"}>{words}</blockquote>}
      {error && <div className="pc-readback__problem" role="alert">{error}</div>}
      <div className="pc-readback__row">
        <Button variant="primary" small onClick={go} disabled={busy || !(changing ? draft : words).trim()} aria-busy={busy || undefined}>{busy ? <><Spinner label="" />{does}</> : does}</Button>
        {changing
          ? <Button small onClick={back} disabled={busy}>Back</Button>
          : !fixed && <Button small className="pc-readback__change" onClick={() => change(true)} disabled={busy}>Change</Button>}
        <Button variant="quiet" small onClick={onCancel} disabled={busy}>Cancel</Button>
        {changing ? <span className="pc-readback__say">Enter sends. Esc goes back.</span>
          : s && <span className="pc-readback__say">Or say <b>{s.send}</b>{fixed ? " or " : <>, <b>{s.change}</b> or </>}<b>{s.cancel}</b>.</span>}
      </div>
    </div>
  );
}

export interface RingOptions {
  /** How long it stays, in ms. Default 900. */
  ms?: number;
  /** Whose hand it was: the ring is their colour. Default "outrider", Velocity's own. */
  crew?: Crew;
}

let ringOff: (() => void) | null = null;

/** App patch (parts-sync.ts). The action ring: a solid 2px ring drawn round a control on the page for a moment, to show what was just used. Give it the element, or a selector for it. The ring is drawn over the page (fixed, taking no clicks), so nothing in the layout moves; it follows its control if the page scrolls, and goes after `ms`. One at a time: a new ring takes the last one's place. With reduced motion it appears and goes with no fade. It answers a function that clears it early. For the eye only: say what was done in words as well. */
export function ringControl(target: Element | string | null | undefined, { ms = 900, crew = "outrider" }: RingOptions = {}): () => void {
  ringOff?.();
  if (typeof document === "undefined") return () => {};
  let el: Element | null | undefined;
  try { el = typeof target === "string" ? document.querySelector(target) : target; } catch { el = null; }
  if (!el || !el.isConnected) return () => {};
  const first = el.getBoundingClientRect();
  if (!first.width && !first.height) return () => {}; // not on show
  const GAP = 3;
  const ring = document.createElement("div");
  ring.className = "pc-ring";
  ring.setAttribute("aria-hidden", "true");
  ring.style.setProperty("--c", `var(--c-${crew})`);
  if (typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches) ring.dataset.still = "";
  else ring.style.animationDelay = `0ms, ${Math.max(0, ms - 160)}ms`; // in at once, and out over its last 160ms
  const round = getComputedStyle(el).borderTopLeftRadius;
  ring.style.borderRadius = round.endsWith("%") ? round : (parseFloat(round) || 0) + GAP + "px";
  const place = () => {
    const r = el.getBoundingClientRect();
    ring.style.left = r.left - GAP + "px"; ring.style.top = r.top - GAP + "px";
    ring.style.width = r.width + GAP * 2 + "px"; ring.style.height = r.height + GAP * 2 + "px";
  };
  place();
  document.body.appendChild(ring);
  let frame = 0;
  const follow = () => { if (!el.isConnected) return off(); place(); frame = requestAnimationFrame(follow); };
  frame = requestAnimationFrame(follow);
  const timer = setTimeout(() => off(), ms);
  function off() {
    clearTimeout(timer); cancelAnimationFrame(frame); ring.remove();
    if (ringOff === off) ringOff = null;
  }
  ringOff = off;
  return off;
}

// ---------------------------------------------------------------------------
// PC-14 Status
// ---------------------------------------------------------------------------

export interface StatusProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  /** camp (default, faint), out (good), busy (accent, on its tint) or fault (bad, word and tint too). */
  state?: "camp" | "out" | "busy" | "fault";
  /** Always a word: the dot alone says too little. */
  children: React.ReactNode;
}

/** The camp's state as a round dot and a sans word, opening a menu of what the crew is doing. */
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
  /** The camp's name, as a sans capitals label after Outpost. */
  place: React.ReactNode;
  /** The mark for the current theme (the on-light or on-dark file). */
  logoSrc?: string;
  /** How many decisions wait on the person. 0 or none hides the button. */
  decisions?: number;
  onDecisions?: () => void;
  /** The ask is already on screen (an AskCard in view): the count turns outlined, so the card's own yes stays the one filled button. Leave it off when the ask is out of sight, and the count is filled again. */
  decisionsInView?: boolean;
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
export function TopBar({ place, logoSrc, decisions, onDecisions, decisionsInView, status, tools, brand, children }: TopBarProps) {
  return (
    <header className="pc-top">
      <div className="pc-top__brand">{brand ?? <>{logoSrc && <img src={logoSrc} alt="" />}<b>Outpost</b><span className="pc-label">{place}</span></>}</div>
      {!!decisions && (
        <Button variant={decisionsInView ? "outline" : "primary"} small onClick={onDecisions}>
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
  /** Quiet sans words at the right: 2d, 1 running. */
  aside?: React.ReactNode;
  /** The aside is work under way, in good. */
  running?: boolean;
  /** A conversation row: a 7px round dot in front, green when live. */
  thread?: "live" | "idle";
  /** After the row's own button, inside its li: a quiet ⋯ or +, and a group's own NavList, which wraps under it. */
  after?: React.ReactNode;
  /** Props for the li itself: a class, draggable and its drag handlers. */
  row?: React.LiHTMLAttributes<HTMLLIElement>;
  /** What the count counts, on hover over it: 2 waiting for your decision. */
  countTitle?: string;
  children: React.ReactNode;
}

/** One row of the side list: icon and name, then a count or a quiet aside. Long names cut with an ellipsis. */
export function NavItem({ icon, current, count, needs, aside, running, thread, after, row, countTitle, className, children, ...rest }: NavItemProps) {
  return (
    <li {...row} className={cx(after !== undefined && "pc-nav__row", row?.className)}>
      <button type="button" {...rest} aria-current={current || undefined} data-state={thread === "idle" ? "idle" : undefined}
        className={cx("pc-nav__item", thread && "pc-nav__item--thread", className)}>
        {icon && !thread && <Icon name={icon} />}
        <span className="pc-nav__name">{children}</span>
        {count !== undefined && <Count needs={needs} title={countTitle}>{count}</Count>}
        {aside && <span className={cx("pc-nav__aside", running && "pc-nav__aside--run")}>{aside}</span>}
      </button>
      {after}
    </li>
  );
}

export interface NavSectionProps extends Omit<React.HTMLAttributes<HTMLDivElement>, "children"> {
  label: React.ReactNode;
  /** App patch (parts-sync.ts). Quiet buttons after the label, before the +: a fold, a ⋯ menu. The div takes the rest (a class, draggable and its handlers). */
  actions?: React.ReactNode;
  /** Shows a quiet + button. */
  onAdd?: () => void;
  addLabel?: string;
}

/** A section heading in the side list: a sans capitals label and a quiet + over a hairline. */
export function NavSection({ label, onAdd, addLabel = "Add", actions, className, ...rest }: NavSectionProps) {
  return (
    <div {...rest} className={cx("pc-nav__sec", className)}>
      <span className="pc-label">{label}</span>
      {actions}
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

/** A short list that floats on the menu shadow, with a hairline edge and large corners. Arrow keys move between rows, Home and End go to the ends, and typing a letter jumps to the next row that starts with it. */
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
  /** Sans words at the right: default. */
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
      {radio && !(check && icon) ? <Icon name="check" className="pc-tick" /> : icon && <Icon name={icon} />}
      {children}
      {kbd && <Kbd>{kbd}</Kbd>}
      {meta && <span className="pc-meta">{meta}</span>}
      {/* App patch (parts-sync.ts): a switch with an icon keeps the icon, and is ticked at its end. */}
      {radio && check && icon && <Icon name="check" className="pc-tick pc-tick--end" />}
    </button>
  );
}

/** A group's heading in sans capitals. */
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
  /** A quiet sans id before the title: TICKET. */
  no?: React.ReactNode;
  title: React.ReactNode;
  onClose: () => void;
  /** Actions on the right: Cancel quiet, then one primary. A danger button goes first and is pushed left. */
  foot?: React.ReactNode;
  children: React.ReactNode;
  /** Close on a click on the scrim. Default true. */
  closeOnScrim?: boolean;
  /** A muted line beside the title, cut short with an ellipsis: what the dialog is about. Shown where no is not given. */
  sub?: React.ReactNode;
  /** The big kind, for a task in steps: 760 by 680, a ruled head and foot, and a body that scrolls between them. */
  wide?: boolean;
  /** Under the head and over the body, such as a Stepper. */
  top?: React.ReactNode;
  /** Makes the dialog a form: Enter in a field, or a submit button in the foot, calls this. */
  onSubmit?: () => void;
  /** App patch (parts-sync.ts). Its width in px where 520 is too narrow: a long text to read over. Never wider than the window. */
  width?: number;
  /** App patch (parts-sync.ts). It says something went wrong and waits for an answer: an alert dialog, to a screen reader. */
  alert?: boolean;
}

/** A plate that floats over a faded page for one short task. Focus goes in when it opens, Tab stays inside it, and Escape closes it. A dialog opened from a dialog stacks on top: only the top one takes Escape and the keyboard, the ones under it go inert, and closing it hands focus back to the button in the one below. */
export function Dialog({ no, title, onClose, foot, children, closeOnScrim = true, sub, wide, top, onSubmit, width, alert }: DialogProps) {
  const box = React.useRef<HTMLElement>(null);
  const id = React.useId();
  const depth = useModal(box, onClose);
  const Box: any = onSubmit ? "form" : "section";
  React.useEffect(() => {
    const first = box.current?.querySelector<HTMLElement>("[data-autofocus]") ?? box.current?.querySelector<HTMLElement>(".pc-dialog__body :is(input, textarea, select, [contenteditable='true'], button)") ?? box.current?.querySelector<HTMLElement>("input, textarea, select, [contenteditable='true'], button:not([aria-label='Close'])");
    (first ?? box.current)?.focus();
  }, []);
  return (
    <>
      <div className="pc-scrim" data-depth={depth || undefined} style={{ zIndex: modalZ(depth, 0) }} onClick={closeOnScrim ? onClose : undefined} />
      <Box ref={box as any} className={cx("pc-dialog", wide && "pc-dialog--wide")} data-depth={depth || undefined} style={{ zIndex: modalZ(depth), width: width ? `min(${width}px, 100%)` : undefined /* App patch (parts-sync.ts) */ }} role={alert ? "alertdialog" : "dialog"} aria-modal="true" aria-labelledby={id} tabIndex={-1}
        onSubmit={onSubmit ? (e: React.FormEvent) => { e.preventDefault(); onSubmit(); } : undefined}>
        <header className={cx("pc-dialog__head", no !== undefined && "pc-dialog__head--no")}>
          {no !== undefined && <span className="pc-no">{no}</span>}
          <h2 className="pc-dialog__title" id={id}>{title}</h2>
          {no !== undefined ? null : sub ? <span className="pc-dialog__sub">{sub}</span> : <span />}
          <Button variant="quiet" icon="x" aria-label="Close" title="Close (Esc)" onClick={onClose} />
        </header>
        {top}
        <div className="pc-dialog__body">{children}</div>
        {foot && <footer className="pc-dialog__foot">{foot}</footer>}
      </Box>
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
  /** Where they are now, first in the meta line with its dot: idle (At camp), active (Working…) or waiting (Waiting for your OK). */
  status?: "idle" | "active" | "waiting";
  /** Words in place of the status's own, such as what they're doing right now. */
  statusLine?: React.ReactNode;
  /** The model and effort, as a button that opens the model picker: "Sonnet · medium". */
  model?: React.ReactNode;
  onModel?: (button: HTMLButtonElement) => void;
  /** Marks a model that differs from the crew default with an accent dot. */
  modelCustom?: boolean;
  /** Level and XP: "Lv 3 · 120 XP". */
  level?: React.ReactNode;
  /** How many runs they've done; with done (% finished) and cost it reads "12 runs · 92% done · $1.84". */
  runs?: number;
  done?: number;
  cost?: React.ReactNode;
  /** More quiet facts after those, such as the step they're on. */
  meta?: React.ReactNode[];
  onClose: () => void;
  /** Usually Tabs. */
  tabs?: React.ReactNode;
  /** Usually a Composer to talk to them. */
  foot?: React.ReactNode;
  /** Paths in a 24-unit box for the ring, as on Avatar. The six crew draw their own. */
  mark?: React.ReactNode;
  /** Anything else for the ring, such as an img, as on Avatar. */
  picture?: React.ReactNode;
  emoji?: string;
  /** App patch (parts-sync.ts). The pack's words, for where an idle member is: { camp: "ship" }. */
  words?: PackWords;
  /** App patch (parts-sync.ts). A class for the drawer and its ring: the colour of a member you added. */
  className?: string;
  /** App patch (parts-sync.ts). In the head, before the close button. */
  tools?: React.ReactNode;
  children?: React.ReactNode;
}

/** A crew member's page, in from the right with a hairline edge and a soft side shadow. */
export function Drawer({ crew, name, role, status, statusLine, model, onModel, modelCustom, level, runs, done, cost, meta, onClose, tabs, foot, mark, picture, emoji, words, className, tools, children }: DrawerProps) {
  const pw = packWords(words);
  const said = statusLine ?? (status === "active" ? "Working…" : status === "waiting" ? "Waiting for your OK" : pw.camp === "camp" ? `At ${pw.camp}` : `At the ${pw.camp}`);
  const runWords = runs !== undefined
    ? [`${runs} ${runs === 1 ? "run" : "runs"}`, done !== undefined ? `${done}% done` : null].filter(Boolean).join(" · ")
    : null;
  const parts: React.ReactNode[] = [];
  if (status) parts.push(<span className="pc-drawer__status"><Dot tone={status === "active" ? "live" : "idle"} />{said}</span>);
  if (model !== undefined) parts.push(
    <button type="button" className={cx("pc-drawer__model", modelCustom && "pc-drawer__model--custom")} title="Change model" aria-haspopup="dialog"
      onClick={e => onModel?.(e.currentTarget)}><span>{model}</span><Icon name="chevron" /></button>);
  if (level !== undefined) parts.push(<span>{level}</span>);
  if (runWords || cost !== undefined) parts.push(<span>{[runWords, cost].filter(x => x !== null && x !== undefined).map((x, i) => <React.Fragment key={i}>{i > 0 && " · "}{x}</React.Fragment>)}</span>);
  if (meta) parts.push(...meta.map(m => <span>{m}</span>));
  const box = React.useRef<HTMLElement>(null);
  const id = React.useId();
  useModal(box, onClose); // App patch (parts-sync.ts): on the page's modal stack
  return (
    <aside ref={box} className={cx("pc-drawer", className)} data-crew={crew} role="dialog" aria-modal="true" aria-labelledby={id} tabIndex={-1}>
      <header className="pc-drawer__head">
        <Avatar crew={crew} size={56} mark={mark} picture={picture} emoji={emoji} initial={typeof name === "string" ? name : undefined} className={className} />
        <div>
          <h2 className="pc-drawer__name" id={id}>{name}</h2>
          {role && <p className="pc-drawer__role">{role}</p>}
          {parts.length > 0 && <div className="pc-drawer__meta">{parts.map((p, i) => <React.Fragment key={i}>{p}</React.Fragment>)}</div>}
        </div>
        {tools ? <div className="pc-drawer__tools">{tools}<Button variant="quiet" icon="x" aria-label="Close" onClick={onClose} /></div> /* App patch (parts-sync.ts) */
          : <Button variant="quiet" icon="x" aria-label="Close" onClick={onClose} />}
      </header>
      {tabs}
      <div className="pc-drawer__body">{children}</div>
      {foot && <footer className="pc-drawer__foot">{foot}</footer>}
    </aside>
  );
}

/** Label-and-value rows with the label in quiet sans. */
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
  /** A quiet sans id: TICKETS 00. Not shown when quiet. */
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
  /** App patch (parts-sync.ts). The caller's own size for it: a report read in a narrow panel. */
  style?: React.CSSProperties;
}

/** A message as rich text in the read style: the spacing, lists, code, quotes and tables between the lines. */
export function Prose({ children, className, style }: ProseProps) {
  return <div className={cx("pc-prose", className)} style={style}>{children}</div>;
}

export interface CodeBlockProps {
  /** The language, in sans capitals at the left of the head. */
  lang?: string;
  /** The code as plain text, so Copy copies exactly what is shown. */
  children: string;
  /** App patch (parts-sync.ts). The same code, coloured: drawn in place of the plain text. Copy still copies `children`. */
  code?: React.ReactNode;
  /** App patch (parts-sync.ts). Copy's name to a screen reader, where another Copy stands near it (the one under an answer): Copy the code. */
  copyLabel?: string;
}

/** A block of code on surface-2 with its language and a Copy button that says Copied for a moment. */
export function CodeBlock({ lang, children, code, copyLabel }: CodeBlockProps) {
  const [copied, setCopied] = React.useState(false);
  const copy = () => {
    navigator.clipboard?.writeText(children).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1500); }, () => {});
  };
  return (
    <figure className="pc-code">
      <figcaption className="pc-code__head">
        <span className="pc-label">{lang ?? "Code"}</span>
        <Button variant="quiet" small icon={copied ? "check" : "copy"} aria-label={copyLabel && (copied ? "Copied" : copyLabel)} onClick={copy}>{copied ? "Copied" : "Copy"}</Button>
      </figcaption>
      <pre>{code ?? <code>{children}</code>}</pre>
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
  /** App patch (parts-sync.ts). False: the act can't go ahead yet (nothing picked). Its button is disabled, without busy's spinner; Cancel stays. */
  ready?: boolean;
  cancelLabel?: string;
  /** App patch (parts-sync.ts). Another way on, an outline Button between Cancel and the act. */
  also?: React.ReactNode;
  onConfirm: () => void;
  onCancel: () => void;
}

/** A short yes-or-no before an act that can't be taken back. Enter does it, Escape cancels. */
export function Confirm({ title, children, action, danger, busy, ready = true, cancelLabel = "Cancel", also, onConfirm, onCancel }: ConfirmProps) {
  const box = React.useRef<HTMLElement>(null);
  const titleId = React.useId();
  const bodyId = React.useId();
  // While busy the act can't be cancelled: the scrim, Cancel and Escape all wait for it to finish.
  const depth = useModal(box, () => { if (!busy) onCancel(); });
  React.useEffect(() => {
    box.current?.querySelector<HTMLElement>(danger ? ".pc-confirm__cancel" : ".pc-confirm__go")?.focus();
  }, [danger]);
  const onKey = (ev: React.KeyboardEvent) => {
    if (ev.key === "Enter" && !(ev.target instanceof HTMLButtonElement) && !busy && ready) { ev.preventDefault(); onConfirm(); }
  };
  return (
    <>
      <div className="pc-scrim" data-depth={depth || undefined} style={{ zIndex: modalZ(depth, 0) }} onClick={busy ? undefined : onCancel} />
      <section ref={box} className="pc-dialog pc-confirm" data-depth={depth || undefined} style={{ zIndex: modalZ(depth) }} role="alertdialog" aria-modal="true"
        aria-labelledby={titleId} aria-describedby={children ? bodyId : undefined} tabIndex={-1} onKeyDown={onKey}>
        <header className="pc-dialog__head"><h2 className="pc-dialog__title" id={titleId}>{title}</h2></header>
        {children && <div className="pc-dialog__body" id={bodyId}>{/* App patch (parts-sync.ts): paragraphs of its own aren't put in a <p> */}{React.Children.toArray(children).every(c => typeof c === "string" || typeof c === "number") ? <p>{children}</p> : children}</div>}
        <footer className="pc-dialog__foot">
          <Button variant="quiet" className="pc-confirm__cancel" onClick={onCancel} disabled={busy}>{cancelLabel}</Button>
          {also /* App patch (parts-sync.ts) */}
          <Button variant={danger ? "danger" : "primary"} className="pc-confirm__go" onClick={onConfirm}
            disabled={busy || !ready} aria-busy={busy || undefined}>{busy ? <><Spinner label="" />{action}</> : action}</Button>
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

/** The quiet line above the message box that says what just happened. Read out politely to screen readers. Three rows show at most: with more, the newest two show and a row under them says how many more there are and opens the rest. */
export function StatusLine({ items, onDismiss }: StatusLineProps) {
  const [all, setAll] = React.useState(false);
  const extra = items.length > 3 ? items.length - 2 : 0;
  React.useEffect(() => { if (!extra) setAll(false); }, [extra]);
  const shown = extra && !all ? items.slice(-2) : items;
  const faults = items.slice(0, items.length - shown.length).filter(x => x.tone === "bad").length;
  return (
    <div className="pc-statusline" role="status" aria-live="polite">
      {shown.map(it => (
        <div key={it.id} className="pc-statusline__item" data-tone={it.tone ?? "info"}>
          <span className="pc-statusline__glyph" aria-hidden="true">{it.tone === "bad" ? "✕" : it.tone === "good" ? "✓" : "·"}</span>
          <span className="pc-statusline__text">{it.text}</span>
          <Button variant="quiet" small icon="x" aria-label="Dismiss" onClick={() => onDismiss(it.id)} />
        </div>
      ))}
      {extra > 0 && (
        <div className="pc-statusline__item pc-statusline__more" data-tone={faults ? "bad" : "info"}>
          <span className="pc-statusline__glyph" aria-hidden="true">{faults ? "✕" : "·"}</span>
          <span className="pc-statusline__text">{all ? "Showing all " + items.length : extra + " more" + (faults ? ", " + faults + (faults === 1 ? " problem" : " problems") : "")}</span>
          <Button variant="quiet" small aria-expanded={all} onClick={() => setAll(a => !a)}>{all ? "Show fewer" : "Show all"}</Button>
        </div>
      )}
    </div>
  );
}

/** Keeps a status line the app's way: each line goes after 4 seconds unless it's bad, and a bad line stays until it is dismissed. With more than three, the oldest passing lines go first; bad lines are never dropped. Call say() from an event handler or an effect, never while rendering. */
export function useStatusLine(life = 4000) {
  const [items, setItems] = React.useState<StatusLineItem[]>([]);
  const next = React.useRef(0);
  const dismiss = React.useCallback((id: StatusLineItem["id"]) => setItems(xs => xs.filter(x => x.id !== id)), []);
  const say = React.useCallback((text: React.ReactNode, tone: StatusLineItem["tone"] = "info") => {
    const id = ++next.current;
    setItems(xs => {
      const out = [...xs, { id, text, tone }];
      // Drop the oldest passing lines until three are left; a bad line is never dropped, and the newest line always stays.
      while (out.length > 3) {
        const i = out.findIndex((x, k) => x.tone !== "bad" && k < out.length - 1);
        if (i < 0) break;
        out.splice(i, 1);
      }
      return out;
    });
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
  /** Quiet sans: when it starts or when it stopped. */
  when?: React.ReactNode;
  /** Pick it up and Leave it, or Start now (primary) and Take it off. */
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
  /** App patch (parts-sync.ts). The table's name for screen readers. */
  label?: string;
  /** App patch (parts-sync.ts). Shown under the head in place of the lines: why there are none. */
  children?: React.ReactNode;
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
export function Diff({ path, lines, view = "unified", actions, label, children }: DiffProps) {
  const add = lines.filter(l => l.kind === "add").length;
  const del = lines.filter(l => l.kind === "del").length;
  const cell = (l: DiffLine | undefined, side: "old" | "new") => l ? (
    <><td className="pc-diff__no">{side === "old" ? l.old : l.new}</td>
      <td className="pc-diff__sign" data-kind={l.kind}>{SIGN[l.kind]}</td>
      <td className="pc-diff__code" data-kind={l.kind}>{l.text}</td></>
  ) : <><td className="pc-diff__no" /><td className="pc-diff__sign" /><td className="pc-diff__code pc-diff__code--none" /></>;
  return (
    <section className="pc-diff">
      <header className="pc-diff__head"><Icon name="file" /><span className="pc-diff__path">{path}</span>{lines.length > 0 && <DiffCounts add={add} del={del} />}{actions}</header>
      {children !== undefined ? <div className="pc-diff__none">{children}</div> : <div className="pc-diff__scroll">
        <table className={cx("pc-diff__table", view === "split" && "pc-diff__table--split")} aria-label={label}>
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
      </div>}
    </section>
  );
}

export interface ChangedFile {
  path: string;
  /** added, removed or changed: a bold sans A, D or M before the path. */
  state?: "added" | "removed" | "changed";
  /** App patch (parts-sync.ts): optional. Without both, no counts. */
  add?: number;
  del?: number;
  /** App patch (parts-sync.ts). Drawn in place of the path. */
  name?: React.ReactNode;
  /** App patch (parts-sync.ts). The row's name for screen readers, and its tooltip. */
  label?: string;
  title?: string;
  /** App patch (parts-sync.ts). Listed, but there's nothing to open. */
  disabled?: boolean;
  /** App patch (parts-sync.ts). A control before the row and after it. */
  before?: React.ReactNode;
  after?: React.ReactNode;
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
        <li key={f.path} className={f.before !== undefined || f.after !== undefined ? "pc-files__item" : undefined}>
          {f.before}
          <button type="button" className="pc-files__row" aria-current={f.path === current || undefined} aria-disabled={f.disabled || undefined} aria-label={f.label} title={f.title} onClick={() => onOpen?.(f.path)}>
            <span className="pc-files__letter" data-state={f.state ?? "changed"} title={f.state ?? "changed"}>{letter[f.state ?? "changed"]}</span>
            <span className={cx("pc-files__path", f.name !== undefined && "pc-files__path--own")}>{f.name ?? f.path}</span>
            {f.add !== undefined && f.del !== undefined && <DiffCounts add={f.add} del={f.del} />}
          </button>
          {f.after}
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
  /** uploading says so after the name; error swaps the kind's icon for a red X and gives the chip a red edge. */
  status?: "uploading" | "ready" | "error";
  onRemove?: () => void;
  /** App patch (parts-sync.ts): a picture of it (an image's thumbnail) in place of the kind's icon. */
  thumb?: string;
  /** App patch (parts-sync.ts): with thumb, the bigger picture, as on a run's list of what it was sent with. */
  big?: boolean;
  /** App patch (parts-sync.ts): the name opens this in a new tab: a link. */
  href?: string;
  /** App patch (parts-sync.ts): the name's tip, when there's more to say than the name: a path. */
  title?: string;
  /** App patch (parts-sync.ts): small words after the name: a folder's "3 files · linked". */
  meta?: React.ReactNode;
}

const CHIP_ICON: Record<NonNullable<AttachmentChipProps["kind"]>, IconName> = { file: "file", folder: "folder", url: "link", image: "image", resource: "bookmark" };

/** Something attached to a message: its kind as an icon, its name, how the upload is going, and a remove button. */
export function AttachmentChip({ name, kind = "file", status = "ready", onRemove, thumb, big, href, title, meta }: AttachmentChipProps) {
  return (
    <span className={cx("pc-chip", status === "error" && "pc-chip--error")}>
      {status === "error"
        ? <span className="pc-chip__fail" role="img" aria-label="Upload failed" title="Upload failed"><Icon name="x" /></span>
        : thumb ? <img className={cx("pc-chip__thumb", big && "pc-chip__thumb--big")} src={thumb} alt="" /> : <Icon name={CHIP_ICON[kind]} />}
      {href ? <a className="pc-chip__name" href={href} target="_blank" rel="noopener noreferrer" title={title ?? name}>{name}</a> : <span className="pc-chip__name" title={title ?? name}>{name}</span>}
      {meta && <span className="pc-meta">{meta}</span>}
      {status === "uploading" && <span className="pc-meta">uploading{"…"}</span>}
      {onRemove && <button type="button" className="pc-chip__x" aria-label={"Remove " + name} onClick={onRemove}><Icon name="x" /></button>}
    </span>
  );
}

// ---------------------------------------------------------------------------
// PC-29 Model picker
// ---------------------------------------------------------------------------

export interface ModelOption {
  id: string;
  /** The model's own name, without its provider: GPT-5, not OpenAI · GPT-5. */
  name: string;
  /** Sans note at the right: fast, default, 1M context. */
  note?: string;
  /** The group it folds under: Auto, Claude, or a connected provider such as OpenAI. Left out, it's listed at the top, unfolded, like Default model. */
  provider?: string;
  /** The id, price and free, shown as the row's tip. */
  hint?: string;
}

export interface ModelPickerProps {
  /** Listed in order. Rows with a provider fold under one label per provider, in the order the providers first appear. */
  models: ModelOption[];
  model: string;
  onModel: (id: string) => void;
  /** Shown in place of the list while it loads. */
  loading?: boolean;
  /** How hard it thinks. Leave out to hide the row. */
  efforts?: string[];
  effort?: string;
  onEffort?: (effort: string) => void;
  /** Most turns before it stops to ask. Leave out to hide the row. */
  maxTurns?: number;
  onMaxTurns?: (n: number) => void;
  /** Keeps the picks. With onReset and onCancel it adds the Save, Reset and Cancel row at the bottom. */
  onSave?: () => void;
  /** Goes back to the crew's default model, effort and turns. */
  onReset?: () => void;
  /** Closes without keeping the picks. */
  onCancel?: () => void;
  /** App patch (parts-sync.ts): what it's called, over the list and to a screen reader: Scout's model. */
  label?: string;
  /** App patch (parts-sync.ts): a line over the buttons: what the pick costs, or why it wasn't saved. */
  note?: React.ReactNode;
}

/** The name to show for a picked model outside the picker: Provider · Model, or the model alone when it has no provider or is one of Claude's. */
export function modelLabel(m: ModelOption | undefined, fallback = "Default model"): string {
  if (!m) return fallback;
  return m.provider && m.provider !== "Claude" && m.provider !== "Auto" ? m.provider + " \u00B7 " + m.name : m.name;
}

/** The popover behind the model's name in the message box: pick one model, grouped by provider, then effort and a turn limit. */
export function ModelPicker({ models, model, onModel, loading = false, efforts, effort, onEffort, maxTurns, onMaxTurns, onSave, onReset, onCancel, label, note }: ModelPickerProps) {
  const top = models.filter(m => !m.provider);
  const names: string[] = [];
  models.forEach(m => { if (m.provider && !names.includes(m.provider)) names.push(m.provider); });
  const holds = (g: string) => models.some(m => m.provider === g && m.id === model);
  // A click flips a group; the one holding the pick starts open, even when the pick moves.
  const [flipped, setFlipped] = React.useState<ReadonlySet<string>>(new Set());
  const isOpen = (g: string) => flipped.has(g) !== holds(g);
  const setGroup = (g: string, open?: boolean) => setFlipped(s => {
    const n = new Set(s);
    const want = open === undefined ? !(n.has(g) !== holds(g)) : open;
    if (want !== holds(g)) n.add(g); else n.delete(g);
    return n;
  });
  const list = React.useRef<HTMLDivElement>(null);
  const onKey = (ev: React.KeyboardEvent<HTMLDivElement>) => {
    const lines = [...(list.current?.querySelectorAll<HTMLButtonElement>("button") ?? [])];
    const i = lines.indexOf(document.activeElement as HTMLButtonElement);
    const to = (n: number) => { if (lines.length) lines[(n + lines.length) % lines.length].focus(); };
    const group = (document.activeElement as HTMLElement | null)?.closest<HTMLElement>("[data-group]")?.dataset.group;
    if (ev.key === "ArrowDown") { ev.preventDefault(); to(i + 1); }
    else if (ev.key === "ArrowUp") { ev.preventDefault(); to(i < 0 ? -1 : i - 1); }
    else if (ev.key === "Home") { ev.preventDefault(); to(0); }
    else if (ev.key === "End") { ev.preventDefault(); to(-1); }
    else if ((ev.key === "ArrowRight" || ev.key === "ArrowLeft") && group) {
      ev.preventDefault();
      setGroup(group, ev.key === "ArrowRight");
      if (ev.key === "ArrowLeft") list.current?.querySelector<HTMLElement>(`[data-group="${CSS.escape(group)}"] > .pc-picker__head`)?.focus();
    }
  };
  // One stop in the tab order: the picked row, or the first line when the pick is folded away.
  const pickedShown = top.some(m => m.id === model) || models.some(m => m.provider && m.id === model && isOpen(m.provider));
  const row = (m: ModelOption, first: boolean) => (
    <button key={m.id} type="button" role="radio" aria-checked={m.id === model} data-id={m.id} title={m.hint}
      tabIndex={m.id === model || (!pickedShown && first) ? 0 : -1} className="pc-menu__item" onClick={() => onModel(m.id)}>
      <Icon name="check" className="pc-tick" /><span className="pc-picker__name">{m.name}</span>{m.note && <span className="pc-meta">{m.note}</span>}
    </button>
  );
  return (
    <div className="pc-menu pc-picker" role="dialog" aria-label={label ?? "Model and effort"}>
      <MenuLabel>{label ?? "Model"}</MenuLabel>
      <div className="pc-picker__list" ref={list} onKeyDown={onKey} aria-busy={loading || undefined}>
        {top.length > 0 && <div role="radiogroup" aria-label="Model">{top.map((m, i) => row(m, i === 0))}</div>}
        {loading && <div className="pc-picker__wait">Loading models\u2026</div>}
        {names.map((g, gi) => {
          const open = isOpen(g);
          return (
            <div key={g} className="pc-picker__group" data-group={g}>
              <button type="button" className="pc-picker__head" aria-expanded={open} tabIndex={!pickedShown && !top.length && gi === 0 ? 0 : -1} onClick={() => setGroup(g)}>
                <Icon name={open ? "chevron" : "chevronRight"} /><span>{g}</span>
              </button>
              {open && <div role="radiogroup" aria-label={g}>{models.filter(m => m.provider === g).map(m => row(m, false))}</div>}
            </div>
          );
        })}
      </div>
      {efforts && effort !== undefined && onEffort && (
        <><MenuSeparator /><div className="pc-picker__row"><span className="pc-label">Effort</span><Segmented label="Effort" options={efforts.map(e => ({ value: e, label: e }))} value={effort} onChange={onEffort} /></div></>
      )}
      {maxTurns !== undefined && onMaxTurns && (
        <div className="pc-picker__row"><span className="pc-label">Max turns</span>
          <input className="pc-input pc-picker__num" type="number" min={1} value={maxTurns} aria-label="Max turns" onChange={e => onMaxTurns(Number(e.target.value) || 1)} /></div>
      )}
      {note}
      {(onSave || onReset || onCancel) && (
        <div className="pc-picker__actions">
          {onSave && <Button variant="primary" small onClick={onSave}>Save</Button>}
          {onReset && <Button small onClick={onReset}>Reset</Button>}
          {onCancel && <Button variant="quiet" small onClick={onCancel}>Cancel</Button>}
        </div>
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
  /** Quiet sans words at the right, such as a path or a crew member. */
  hint?: string;
  kbd?: string;
}

export interface PaletteProps {
  items: PaletteItem[];
  onPick: (item: PaletteItem) => void;
  onClose: () => void;
  placeholder?: string;
  /** App patch (parts-sync.ts). What's typed, kept by the caller, who narrows and ranks the items: they're shown as given. */
  query?: string;
  onQuery?: (query: string) => void;
  /** App patch (parts-sync.ts). The palette's name. Default "Command palette". */
  label?: string;
  /** App patch (parts-sync.ts). Said when nothing matches. Default "Nothing matches." */
  empty?: React.ReactNode;
}

/** ⌘K: one box to type in and a grouped list under it. Arrows, Home, End, Enter and Escape work in the box. */
export function Palette({ items, onPick, onClose, placeholder = "Type a command or search", query, onQuery, label = "Command palette", empty = "Nothing matches." }: PaletteProps) {
  const [own, setOwn] = React.useState("");
  const q = query ?? own, setQ = onQuery ?? setOwn;
  const [at, setAt] = React.useState(0);
  const input = React.useRef<HTMLInputElement>(null);
  const listId = React.useId();
  const shown = query !== undefined ? items : items.filter(it => it.label.toLowerCase().includes(q.trim().toLowerCase()));
  const groups: string[] = [];
  shown.forEach(it => { if (!groups.includes(it.group)) groups.push(it.group); });
  const ordered = groups.flatMap(g => shown.filter(it => it.group === g));
  const active = ordered[Math.min(at, ordered.length - 1)];
  const box = React.useRef<HTMLElement>(null);
  const depth = useModal(box, onClose);
  React.useEffect(() => { input.current?.focus(); }, []);
  const onKey = (ev: React.KeyboardEvent) => {
    const n = ordered.length;
    if (!n) return;
    const go = { ArrowDown: (at + 1) % n, ArrowUp: (at - 1 + n) % n, Home: 0, End: n - 1, PageDown: Math.min(n - 1, at + 8), PageUp: Math.max(0, at - 8) } as Record<string, number>;
    if (ev.key in go) { ev.preventDefault(); setAt(go[ev.key]); }
    if (ev.key === "Enter" && active) { ev.preventDefault(); onPick(active); }
  };
  const optId = (it: PaletteItem) => listId + "-" + it.id;
  // Keep the active row in view as the arrows move through a long list.
  React.useEffect(() => { if (active) document.getElementById(optId(active))?.scrollIntoView?.({ block: "nearest" }); }, [active && active.id]);
  return (
    <>
      <div className="pc-scrim" data-depth={depth || undefined} style={{ zIndex: modalZ(depth, 0) }} onClick={onClose} />
      <section ref={box} className="pc-dialog pc-palette" data-depth={depth || undefined} style={{ zIndex: modalZ(depth) }} role="dialog" aria-modal="true" aria-label={label}>
        <div className="pc-palette__search">
          <Icon name="search" />
          <input ref={input} role="combobox" aria-expanded="true" aria-controls={listId} aria-autocomplete="list"
            aria-activedescendant={active ? optId(active) : undefined} aria-label={label} placeholder={placeholder} value={q}
            onChange={e => { setQ(e.target.value); setAt(0); }} onKeyDown={onKey} />
          <Kbd>esc</Kbd>
        </div>
        <div className="pc-palette__list" id={listId} role="listbox" aria-label="Results">
          {ordered.length === 0 && <p className="pc-palette__none">{empty}</p>}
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
          <section key={g.title} aria-label={g.title /* App patch (parts-sync.ts): a named region */}>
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

/** App patch (parts-sync.ts). A tab with more than its name. */
export interface TerminalTab {
  label: React.ReactNode;
  title?: string;
  /** Default terminal. */
  icon?: IconName;
  /** Buttons after it: lock, close. */
  tools?: React.ReactNode;
}

export interface TerminalProps {
  /** Shell names, one tab each. App patch (parts-sync.ts): or a TerminalTab. */
  tabs?: Array<string | TerminalTab>;
  tab?: number;
  onTab?: (index: number) => void;
  onNew?: () => void;
  onClose?: () => void;
  /** Mono path at the right of the head. */
  cwd?: string;
  /** App patch (parts-sync.ts): optional with children. */
  lines?: TerminalLine[];
  /** App patch (parts-sync.ts). In the head after the tabs. */
  tools?: React.ReactNode;
  /** App patch (parts-sync.ts). The + button's name. Default New shell. */
  newLabel?: string;
  /** App patch (parts-sync.ts). In place of Close. */
  close?: React.ReactNode;
  /** App patch (parts-sync.ts). The shell itself (xterm), in place of the lines. */
  children?: React.ReactNode;
}

/** The terminal panel's frame: shell tabs in sans, then the lines on bg. The shell itself (xterm) goes in the body. */
export function Terminal({ tabs = ["zsh"], tab = 0, onTab, onNew, onClose, cwd, lines = [], tools, newLabel = "New shell", close, children }: TerminalProps) {
  return (
    <section className="pc-term" aria-label="Terminal">
      <header className="pc-term__head">
        <div role="tablist" aria-label="Shells" className="pc-term__tabs">
          {tabs.map((t, i) => {
            const own = typeof t === "string" ? { label: t } : t;
            const button = (
              <button key={i} type="button" role="tab" aria-selected={i === tab} className="pc-term__tab" title={own.title} onClick={() => onTab?.(i)}>
                <Icon name={own.icon ?? "terminal"} />{own.label}
              </button>
            );
            return own.tools === undefined ? button : <span key={i} className="pc-term__tabwrap" data-on={i === tab || undefined}>{button}{own.tools}</span>;
          })}
          {onNew && <Button variant="quiet" small icon="plus" aria-label={newLabel} title={newLabel} onClick={onNew} />}
        </div>
        {tools}
        {cwd && <span className="pc-meta pc-term__cwd">{cwd}</span>}
        {close ?? (onClose && <Button variant="quiet" small icon="x" aria-label="Close the terminal" onClick={onClose} />)}
      </header>
      {children !== undefined ? <div className="pc-term__screen">{children}</div> : <pre className="pc-term__body" role="log">
        {lines.map((l, i) => <div key={i} className="pc-term__line" data-kind={l.kind ?? "out"}>{l.kind === "in" && <span className="pc-term__prompt">$ </span>}{l.text}</div>)}
      </pre>}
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
      onKeyDown={e => { if (e.key === "Escape") { if (shown && !e.defaultPrevented) e.preventDefault(); hide(); } }}>
      {((el: React.ReactElement<{ "aria-describedby"?: string }>) => React.cloneElement(el, { "aria-describedby": [el.props["aria-describedby"], id].filter(Boolean).join(" ") }))(children as React.ReactElement<{ "aria-describedby"?: string }>)}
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
      <span className="pc-toast__glyph" aria-hidden="true">{tone === "bad" ? "✕" : tone === "good" ? "✓" : null}</span>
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
  /** App patch (parts-sync.ts). False: not a status or alert of its own, for a banner inside something that is said another way. */
  live?: boolean;
}

const BANNER_GLYPH = { info: "○", wait: "▲", good: "✓", bad: "✕" } as const;

/** A note across the top of a page or plate about the whole of it. Drawn with a 2px line in its tone, not a tint. */
export function Banner({ tone = "info", blocking, title, children, actions, onClose, live = true }: BannerProps) {
  return (
    <div className={cx("pc-banner", blocking && "pc-banner--blocking")} data-tone={tone} role={!live ? undefined : tone === "bad" ? "alert" : "status"}>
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
  /** What is going on, in a sans capitals label above the bar. */
  label?: React.ReactNode;
  /** The figure at the right: 62% by default, or your own words (14 of 22 files). */
  figure?: React.ReactNode;
}

/** A slim bar for progress you can measure: a soft rounded track, a solid accent fill and the figure in sans with even figures. */
export function Progress({ value, max = 100, label, figure }: ProgressProps) {
  const pct = Math.max(0, Math.min(100, (value / max) * 100));
  return (
    <div className="pc-progress">
      {(label || figure !== null) && (
        <div className="pc-progress__top">{label && <span className="pc-label">{label}</span>}<span className="pc-meta">{figure ?? Math.round(pct) + "%"}</span></div>
      )}
      <div className="pc-progress__track" role="progressbar" aria-valuemin={0} aria-valuemax={max} aria-valuenow={value}
        aria-label={typeof label === "string" ? label : undefined}>
        <span className="pc-progress__fill" style={{ transform: `scaleX(${pct / 100})` }} />
      </div>
    </div>
  );
}

const SPIN = ["◐", "◓", "◑", "◒"];

/** A small ring for work you can't measure: an accent arc that turns round it. Still when motion is reduced. */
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

/** A small sans stamp with the member's dot at the foot of crew work that says who wrote it: Scribe · Sonnet · Run 0142. Press it for the details. */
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

/** A small sans Edited tag after crew work someone changed by hand, with a way back to what the crew wrote. */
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
  /** How much, right-aligned in sans with even figures. */
  qty: React.ReactNode;
  /** Which ones, in a few words. */
  note?: React.ReactNode;
}

export interface BillOfMaterialsProps {
  rows: BomRow[];
  /** The last row, under a field rule: what it cost. */
  total?: BomRow;
  /** A quiet sans id after BILL OF MATERIALS: RUN 0142. */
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
  /** A sans capitals label: CONTEXT, WEEKLY. */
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
        <span className="pc-gauge__clip"><span className="pc-gauge__fill" style={{ transform: `translateX(${(v - 1) * 100}%)` }} /></span>
        <span className="pc-gauge__warn" style={{ left: warn * 100 + "%" }} />
        <span className="pc-gauge__track"><span className="pc-gauge__needle" style={{ transform: `translateX(${v * 100}%)` }} /></span>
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

/** A pointer to a section in running text: § 2, set in accent sans. */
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

/** A source marker in running text: its number in a small sans box on the accent tint, like a reference callout on a drawing. */
export function Cite({ n, href, title }: CiteProps) {
  return <a className="pc-cite" href={href} title={title} aria-label={`Source ${n}: ${title}`}>{n}</a>;
}

// ---------------------------------------------------------------------------
// PC-47 Disclosure and Show more
// ---------------------------------------------------------------------------

export interface DisclosureProps {
  /** The line that opens it: Tool calls, Sources, Older steps. */
  summary: React.ReactNode;
  /** Quiet sans words at the right of the line: 6 calls. */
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
          {all ? "Show less" : `Show ${rest} more${noun ? " " + noun : ""}`}<Icon name={all ? "chevronUp" : "chevron"} />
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
  /** Quiet sans words at the right: a path, a count. */
  meta?: React.ReactNode;
  /** App patch (parts-sync.ts). A picture before the label (a crew member's), in the tick's place. */
  mark?: React.ReactNode;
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
  // The row to start on when the list opens: the saved choice, in the order the list draws it, so Enter alone keeps it.
  // With freeText no row is active until the arrows pick one.
  const startAt = () => { if (freeText) return -1; const i = shown.findIndex(o => o.value === value); return i < 0 ? 0 : i; };
  const openList = () => { if (!open) { setOpen(true); setActive(startAt()); } };
  // A filter or a new options list can leave the active row past the end.
  React.useEffect(() => { if (active >= shown.length) setActive(freeText || !shown.length ? -1 : 0); }, [shown.length]);
  // Keep the active row in view in a long list.
  React.useEffect(() => {
    if (open && active >= 0) document.getElementById(id + "-" + active)?.scrollIntoView?.({ block: "nearest" });
  }, [open, active, id]);
  const pick = (o: ComboOption) => { onChange(o.value); setText(o.label); setOpen(false); };
  const putBack = () => setText(shownValue);
  const onKey = (ev: React.KeyboardEvent<HTMLInputElement>) => {
    if (ev.key === "ArrowDown" || ev.key === "ArrowUp") {
      ev.preventDefault();
      if (!open) { openList(); return; }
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
        onFocus={openList} onBlur={() => { setOpen(false); if (!freeText) putBack(); }} />
      {!freeText && <Icon name="chevron" className="pc-combo__chev" />}
      <ul className="pc-combo__list" id={id} role="listbox" hidden={!open || (freeText && !q && !shown.length)} aria-label={label}>
        {shown.length === 0 && !freeText && <li className="pc-combo__empty" role="presentation">{empty}</li>}
        {shown.map((o, i) => (
          <React.Fragment key={o.value}>
            {o.group && (i === 0 || shown[i - 1].group !== o.group) && <li className="pc-combo__group" role="presentation">{o.group}</li>}
            <li id={id + "-" + i} role="option" aria-selected={o.value === value} data-active={i === active || undefined}
              className="pc-combo__opt" onMouseDown={e => { e.preventDefault(); pick(o); }} onMouseMove={() => { if (active !== i) setActive(i); }}>
              {o.mark ?? <Icon name="check" className="pc-tick" />}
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
    if (initialFocus) (box.current?.querySelector<HTMLElement>('[role="menuitemradio"][aria-checked="true"]') /* App patch (parts-sync.ts): open on the ticked pick */ ?? box.current?.querySelector<HTMLElement>(FOCUSABLE))?.focus();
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

/** For a panel that isn't modal (a Drawer, a side Sheet): when it closes, focus goes back to what opened it, if focus was inside the panel or nowhere. */
export function useRestoreFocus(on = true) {
  React.useEffect(() => {
    if (!on) return;
    const before = document.activeElement as HTMLElement | null;
    return () => {
      const now = document.activeElement;
      if (before && document.contains(before) && (!now || now === document.body || !document.contains(now))) before.focus?.();
    };
  }, [on]);
}

/** App patch (parts-sync.ts): the page layers its modals itself (styles/dialog.css), so a part's modal isn't placed by its depth. */
export function modalZ(_depth: number, _layer: 0 | 1 = 1): number | undefined {
  return undefined;
}

// App patch (parts-sync.ts): the page has one stack, hooks/useModal.ts, which the app's own overlays
// (Settings, Orbit, Trail, Constellation, Standup) are on too, so only the top one takes Escape.
/** Puts a modal on the page's one stack: only the top one takes Escape and keeps Tab inside itself. Focus goes back where it was when it closes. Returns its depth (0 for the first). */
export function useModal(box: React.RefObject<HTMLElement | null>, onClose: () => void, active = true) {
  return usePageModal(box, { onClose, active });
}

// ---------------------------------------------------------------------------
// PC-52 Overlay: full screen
// ---------------------------------------------------------------------------

export interface OverlayProps {
  title: React.ReactNode;
  /** A quiet sans id before the title. */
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

/** A whole screen over the app for a place you go and come back from: Settings, Orbit, Trail, Constellation, Standup. Page-coloured, a ruled head with an X to close (Esc does too), and an optional nav down the left. */
export function Overlay({ title, no, onClose, actions, nav, children, contained }: OverlayProps) {
  const box = React.useRef<HTMLDivElement>(null);
  const id = React.useId();
  const depth = useModal(box, onClose);
  React.useEffect(() => { (box.current?.querySelector(".pc-overlay__body")?.querySelector<HTMLElement>(FOCUSABLE) ?? box.current)?.focus(); }, []);
  return (
    <div ref={box} className={cx("pc-overlay", contained && "pc-overlay--contained")} style={{ zIndex: modalZ(depth) }} role="dialog" aria-modal="true" aria-labelledby={id} tabIndex={-1}>
      <header className="pc-overlay__head">
        {no !== undefined && <span className="pc-no">{no}</span>}
        <h1 className="pc-overlay__title" id={id}>{title}</h1>
        <div className="pc-overlay__actions">{actions}<Button variant="quiet" icon="x" aria-label="Close" title="Close (Esc)" onClick={onClose} /></div>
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
  /** Sans facts under the title: size, kind, when. */
  meta?: React.ReactNode[];
  onClose: () => void;
  /** right (default) or left. */
  side?: "right" | "left";
  /** Width in px. Default 480. App patch (parts-sync.ts): or a CSS width. */
  width?: number | string;
  /** Buttons in the head, before Close. */
  actions?: React.ReactNode;
  tabs?: React.ReactNode;
  foot?: React.ReactNode;
  /** Fade the page and hold focus inside, like a Dialog. Default false: the page stays usable beside it. */
  modal?: boolean;
  /** App patch (parts-sync.ts). Close's name and its tooltip. */
  closeLabel?: string;
  closeTitle?: string;
  children?: React.ReactNode;
}

/** A panel in from the side for a file, a ticket or a feed item. The Drawer's frame without the crew member's ring. */
export function Sheet({ title, no, meta, onClose, side = "right", width = 480, actions, tabs, foot, modal, closeLabel, closeTitle, children }: SheetProps) {
  const box = React.useRef<HTMLElement>(null);
  const id = React.useId();
  const depth = useModal(box, onClose, !!modal);
  // A side panel that isn't modal still hands focus back to what opened it when it closes.
  useRestoreFocus(!modal);
  return (
    <>
      {modal && <div className="pc-scrim" style={{ zIndex: modalZ(depth, 0) }} onClick={onClose} />}
      <aside ref={box} className="pc-sheet" data-side={side} style={{ width, zIndex: modal ? modalZ(depth) : undefined }} role={modal ? "dialog" : "complementary"} aria-modal={modal || undefined}
        aria-labelledby={id} tabIndex={-1} onKeyDown={e => { if (!modal && e.key === "Escape") onClose(); }}>
        <header className="pc-sheet__head">
          <div className="pc-sheet__titles">
            {no !== undefined && <span className="pc-no">{no}</span>}
            <h2 className="pc-sheet__title" id={id}>{title}</h2>
            {meta && meta.length > 0 && <div className="pc-drawer__meta">{meta.map((m, i) => <span key={i}>{m}</span>)}</div>}
          </div>
          {actions}
          <Button variant="quiet" icon="x" aria-label={closeLabel ?? "Close"} title={closeTitle} onClick={onClose} />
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

/** App patch (parts-sync.ts): SelectionToolbar's row of buttons by itself, over a selection the page finds itself (at: its rect). A press on it keeps the selection. */
export function SelectionBar({ at, label = "Selection", onEscape, children }: { at?: { x: number; y: number; width: number; height: number } | null; label?: string; onEscape?: () => void; children?: React.ReactNode }) {
  return (
    <Popover open={!!at} anchor={at} placement="top" initialFocus={false} closeOnPick={false} role="toolbar" label={label}
      className="pc-seltool" onClose={why => { if (why === "escape") onEscape?.(); }}>
      <div onMouseDown={e => e.preventDefault()} className="pc-seltool__row">{children}</div>
    </Popover>
  );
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
      <SelectionBar at={sel?.at} label={label} onEscape={clear}>{sel && actions(sel.text, clear)}</SelectionBar>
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
  /** How the value reads at the right, in sans with even figures: 14 px, 0:42, 80%. Return null to hide it. */
  format?: (value: number) => React.ReactNode;
  /** Ticks under the track, with optional small sans labels. */
  marks?: Array<number | { value: number; label: React.ReactNode }>;
  disabled?: boolean;
  id?: string;
  /** Keep the formatted value for screen readers but don't draw it, when the value is shown somewhere else. */
  hideValue?: boolean;
}

/** A track filled with the accent up to its handle, its value in sans with even figures at the right. Arrow keys step, Page keys jump, Home and End go to the ends. */
export function Slider({ value, onChange, min = 0, max = 100, step = 1, label, format, marks, disabled, id, hideValue }: SliderProps) {
  const span = max - min || 1;
  const at = (v: number) => Math.max(0, Math.min(100, ((v - min) / span) * 100));
  const shown = format ? format(value) : value;
  const pos = (p: number) => `calc(${p}% + ${(7 - p * 0.14).toFixed(2)}px)`;
  return (
    <span className={cx("pc-slider", marks && "pc-slider--marks")} style={{ "--pct": at(value) + "%" } as React.CSSProperties}>
      <input type="range" className="pc-slider__input" id={id} min={min} max={max} step={step} value={value} disabled={disabled}
        aria-label={label} aria-valuetext={typeof shown === "string" ? shown : undefined} onChange={e => onChange(Number(e.target.value))} />
      {shown !== null && !hideValue && <output className="pc-slider__value">{shown}</output>}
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

/** A time in one box, as hour, minute and AM/PM parts in sans with even figures. Arrows change the focused part, digits type it, A and P set the half of the day, left and right move between parts. */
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
  /** The files that fit `accept` (and `multiple`), from the picker or a drop. */
  onFiles: (files: File[]) => void;
  /** As on an input: image/*, .zip. A drop is checked against it the same way as a pick, since the picker can still be set to all files. */
  accept?: string;
  /** The files left out because they didn't fit `accept`. The well also says which, and why, until the next pick or drop. */
  onRejected?: (files: File[]) => void;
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

/** Whether a file fits an accept string as an input reads it: extensions (.md), exact types (text/plain) and families (image/*). An empty accept takes anything. */
export function fileFits(file: File, accept?: string): boolean {
  const rules = (accept ?? "").split(",").map(r => r.trim().toLowerCase()).filter(Boolean);
  if (!rules.length) return true;
  const name = file.name.toLowerCase(), type = (file.type || "").toLowerCase();
  return rules.some(r => r.startsWith(".") ? name.endsWith(r) : r.endsWith("/*") ? type.startsWith(r.slice(0, -1)) : type === r);
}

/** A well to drop files on, with a button that opens the picker. While files hang over it the dashed edge turns into a 2px accent line. Picks and drops go through one check against `accept`. */
export function FileDrop({ onFiles, onRejected, accept, multiple = true, title = "Drop files here", hint, buttonLabel = "Choose files", compact, disabled }: FileDropProps) {
  const input = React.useRef<HTMLInputElement>(null);
  const [over, setOver] = React.useState(false);
  const [left, setLeft] = React.useState<File[]>([]);
  const take = (all: File[]) => {
    const fit = all.filter(f => fileFits(f, accept)), out = all.filter(f => !fileFits(f, accept));
    setLeft(out);
    if (out.length) onRejected?.(out);
    const use = multiple ? fit : fit.slice(0, 1);
    if (use.length) onFiles(use);
  };
  const leftWords = left.length > 0 && `Left out ${left.length === 1 ? left[0].name : `${left.length} files`}: only ${(accept ?? "").split(",").map(r => r.trim()).filter(Boolean).join(", ")} can go in. Choose another file.`;
  const depth = React.useRef(0);
  const hasFiles = (e: React.DragEvent) => Array.from(e.dataTransfer?.types ?? []).includes("Files");
  const drag = {
    onDragEnter: (e: React.DragEvent) => { if (disabled || !hasFiles(e)) return; e.preventDefault(); depth.current++; setOver(true); },
    onDragOver: (e: React.DragEvent) => { if (disabled || !hasFiles(e)) return; e.preventDefault(); e.dataTransfer.dropEffect = "copy"; },
    onDragLeave: () => { depth.current = Math.max(0, depth.current - 1); if (!depth.current) setOver(false); },
    onDrop: (e: React.DragEvent) => {
      if (disabled || !hasFiles(e)) return; e.preventDefault(); depth.current = 0; setOver(false);
      const files = Array.from(e.dataTransfer.files); if (files.length) take(files);
    },
  };
  const picker = <input ref={input} type="file" hidden accept={accept} multiple={multiple} disabled={disabled}
    onChange={e => { const f = Array.from(e.target.files ?? []); if (f.length) take(f); e.target.value = ""; }} />;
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
      {leftWords && <span className="pc-drop__left" role="alert">{leftWords}</span>}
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
  /** Quiet sans words at the right: a role, what the command does. */
  meta?: React.ReactNode;
  icon?: IconName;
  /** Shows the crew member's line mark, or their round dot. */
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

/** App patch (parts-sync.ts): RichInput's list of crew or commands, by itself, for a message box of the page's own. Each row's id is `${id}-${i}`. */
export function SuggestList({ id, kind, items, active, onPick, onActive, label }: {
  id: string; kind: "mention" | "command"; items: Suggestion[]; active: number;
  onPick: (s: Suggestion) => void; onActive?: (i: number) => void; label?: string;
}) {
  return (
    <ul className="pc-suggest" role="listbox" id={id} aria-label={label ?? (kind === "command" ? "Commands" : "Crew")}>
      {items.map((s, i) => (
        <li key={s.id} id={`${id}-${i}`} role="option" aria-selected={i === active} className="pc-suggest__opt"
          onMouseDown={e => { e.preventDefault(); onPick(s); }} onMouseEnter={() => onActive?.(i)}>
          {s.crew ? (CREW_MARKS[s.crew]
            ? <svg className="pc-suggest__mark" data-crew={s.crew} viewBox="0 0 24 24" aria-hidden="true" focusable="false">{CREW_MARKS[s.crew]}</svg>
            : <span className="pc-suggest__mark pc-suggest__mark--dot" data-crew={s.crew} />) : s.icon ? <Icon name={s.icon} /> : <span className="pc-suggest__sigil">{kind === "command" ? "/" : "@"}</span>}
          <span className="pc-suggest__label">{s.label}</span>
          {s.meta && <span className="pc-meta">{s.meta}</span>}
        </li>
      ))}
    </ul>
  );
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
    if (e.nativeEvent.isComposing) return;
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
        <SuggestList id={id} kind={q?.kind ?? "mention"} items={list} active={active} onPick={pick} onActive={setActive} />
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
  /** Quiet sans words at the right: a count, a size, a status. */
  meta?: React.ReactNode;
  children?: TreeNode[];
  /** App patch (parts-sync.ts). The row's tooltip. */
  title?: string;
  /** App patch (parts-sync.ts). A class for the row. */
  className?: string;
  /** App patch (parts-sync.ts). Listed, but it can't be opened. */
  disabled?: boolean;
  /** App patch (parts-sync.ts). Drawn under the row, above what's inside it. Its keys are its own. */
  under?: React.ReactNode;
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
      <li key={n.id} role="treeitem" data-id={n.id} aria-level={level} aria-expanded={has ? isOpen : undefined} aria-selected={n.id === selected} aria-disabled={n.disabled || undefined}
        tabIndex={n.id === current ? 0 : -1} className="pc-tree__item" onFocus={e => { if (e.target === e.currentTarget) setFocus(n.id); }}>
        <span className={cx("pc-tree__row", n.className)} title={n.title} style={{ paddingLeft: 4 + (level - 1) * 16 }}
          onClick={e => { e.stopPropagation(); setFocus(n.id); if (has) toggle(n.id); onSelect?.(n.id, n); }}>
          <span className="pc-tree__chev" data-open={isOpen || undefined}>{has && <Icon name="chevronRight" />}</span>
          <Icon name={n.icon ?? (has ? "folder" : "file")} />
          <span className="pc-tree__label">{n.label}</span>
          {n.meta !== undefined && <span className="pc-meta">{n.meta}</span>}
        </span>
        {n.under !== undefined && <div className="pc-tree__under" onKeyDown={e => e.stopPropagation()}>{n.under}</div>}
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
  /** App patch (parts-sync.ts). A tooltip on each button, when it says more than the name: the key that does the same. */
  prevTitle?: string;
  nextTitle?: string;
}

/** Previous, where you are, next. The middle reads "3 of 12" in sans with even figures, or the words you give it. */
export function Pager({ page, pages, onPage, of, label = "Pages", prevLabel = "Previous", nextLabel = "Next", prevTitle, nextTitle }: PagerProps) {
  return (
    <nav className="pc-pager" aria-label={label}>
      <Button variant="quiet" small icon="chevronLeft" aria-label={prevLabel} title={prevTitle} disabled={page <= 1} onClick={() => onPage(page - 1)} />
      <span className="pc-pager__at" aria-live="polite">{of ?? <><b>{page}</b> of {pages}</>}</span>
      <Button variant="quiet" small icon="chevronRight" aria-label={nextLabel} title={nextTitle} disabled={page >= pages} onClick={() => onPage(page + 1)} />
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
  /** Quiet sans words under the label: a time, a count. */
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
  /** The furthest step they've been to, from 0. With onStep, any step up to it can be gone back to, even one after the current. */
  reached?: number;
}

/** Numbered steps on a ruled track: done ones filled amber with a tick and the track drawn in, the current one ringed, the rest in field lines, a blocked one hatched. */
export function Stepper({ steps, current, orientation = "horizontal", label = "Progress", onStep, reached }: StepperProps) {
  return (
    <ol className="pc-stepper" data-orient={orientation} aria-label={label}>
      {steps.map((s, i) => {
        const state = s.state ?? (i < current ? "done" : i === current ? "current" : "todo");
        const mark = <span className="pc-stepper__mark" aria-hidden="true">{state === "done" ? <Icon name="check" /> : i + 1}</span>;
        const words = <span className="pc-stepper__words"><span className="pc-stepper__label">{s.label}</span>{s.meta && <span className="pc-meta">{s.meta}</span>}</span>;
        const said = state === "done" ? "done" : state === "current" ? "current" : state === "blocked" ? "blocked" : "not started";
        return (
          <li key={i} className="pc-stepper__item" data-state={state} aria-current={state === "current" ? "step" : undefined}>
            {onStep && i !== current && (state === "done" || (reached !== undefined && i <= reached))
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
  /** Quiet sans words after the time, on its line. */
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
  /** App patch (parts-sync.ts). What the part counts, on hover over its row in a StackedBar's key. */
  hint?: string;
}

const AUTO_COLOURS = ["var(--accent)", "var(--info)", "var(--good)", "var(--c-wizard)", "var(--c-scribe)", "var(--field)"];
const partColour = (p: ChartPart, i: number) => p.color ?? (p.crew ? `var(--c-${p.crew})` : p.tone ? `var(--${p.tone})` : AUTO_COLOURS[i % AUTO_COLOURS.length]);

export interface StackedBarProps {
  parts: ChartPart[];
  label: React.ReactNode;
  /** How a value reads in sans with even figures. Default: the number. */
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
        {parts.map((p, i) => p.value > 0 && <span key={p.label} title={`${p.label}: ${format(p.value)}` /* App patch (parts-sync.ts) */} style={{ flexGrow: p.value, background: partColour(p, i) }} />)}
      </div>
      {legend && (
        <ul className="pc-legend">
          {parts.map((p, i) => (
            <li key={p.label} title={p.hint}><span className="pc-legend__key" style={{ background: partColour(p, i) }} aria-hidden="true" />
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

/** A ranked list: the name, a bar filled to its share, and the number in sans with even figures. Reads well at any length, unlike a pie. */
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
  /** What the number counts, in a line under it: 63, then Runs. */
  label: React.ReactNode;
  value: React.ReactNode;
  /** Small words after the number: runs, h, %. */
  unit?: React.ReactNode;
  /** A change, in small sans under the number: +12 this week. */
  delta?: React.ReactNode;
  /** good (green), bad (red) or plain (default). The words still say which way it went. */
  tone?: "good" | "bad" | "plain";
  /** One line under it: compared with what. */
  foot?: React.ReactNode;
}

/** One big number with what it counts under it, for a stats page or a thread's head. */
export function Stat({ label, value, unit, delta, tone = "plain", foot }: StatProps) {
  return (
    <div className="pc-stat">
      <span className="pc-stat__value">{value}{unit && <span className="pc-stat__unit">{unit}</span>}</span>
      <span className="pc-stat__label">{label}</span>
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
  /** Their name: said to screen readers and shown on hover, since the ring alone says nothing. */
  label: string;
  /** 12, 16 (default), 24, 32 or 40: drawn as the nearest ring the app has (22, 22, 22, 30, 44). */
  size?: 12 | 16 | 24 | 32 | 40;
  /** A letter in the ring for a member with no drawing (anyone outside the six). */
  initial?: string;
  /** App patch (parts-sync.ts). Paths in a 24-unit box to draw in place of the default mark, as on Avatar: the pack's picture of them. */
  mark?: React.ReactNode;
  /** working (a small green dot on the ring), held (the ring in accent), off (a plain border-strong ring). */
  state?: "working" | "held" | "off";
}

const MARK_RING: Record<NonNullable<CrewMarkProps["size"]>, AvatarSize> = { 12: 22, 16: 22, 24: 22, 32: 30, 40: 44 };

/** A crew member's ring on its own, where there's no room for the name: the crew strip, a memory rail, a drawer's head. */
export function CrewMark({ crew, label, size = 16, initial, state, mark }: CrewMarkProps) {
  return (
    <Avatar crew={crew} mark={mark} label={state ? `${label}, ${state}` : label} size={MARK_RING[size] ?? 22} initial={initial ?? label}
      className="pc-mark" data-state={state} title={label} />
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
  /** Quiet sans facts: size, when. */
  meta?: React.ReactNode;
  /** App patch (parts-sync.ts). On hover over its tile in a grid: where the picture is. */
  title?: string;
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
  /** App patch (parts-sync.ts). A picture couldn't be fetched: the caller takes it out of the items. */
  onGone?: (index: number) => void;
  /** App patch (parts-sync.ts). The grid's last cell: a Button that shows the rest. */
  more?: React.ReactNode;
}

/** Thumbnails in a ruled grid, 4:3 and cropped to fill; a clip says VIDEO in a small sans tag. Press one to open it in the viewer. */
export function ImageGrid({ items, onOpen, label, min = 132, onGone, more }: ImageGridProps) {
  return (
    <ul className="pc-imagegrid" aria-label={label} style={{ gridTemplateColumns: `repeat(auto-fill, minmax(${min}px, 1fr))` }}>
      {items.map((it, i) => (
        <li key={i}>
          <button type="button" className="pc-imagegrid__tile" onClick={() => onOpen?.(i)} aria-label={"Open " + it.alt} title={it.title}>
            <img src={it.poster ?? it.src} alt="" loading="lazy" onError={onGone && (() => onGone(i))} />
            {it.kind === "video" && <span className="pc-imagegrid__badge">VIDEO</span>}
          </button>
          {it.caption && <span className="pc-imagegrid__cap">{it.caption}</span>}
        </li>
      ))}
      {more && <li>{more}</li>}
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
  /** Small sans at the right: file and line. */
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
  /** App patch (parts-sync.ts). No head: the page around it says the file. */
  bare?: boolean;
  /** App patch (parts-sync.ts). The text coloured as code (HTML), drawn under the box's clear letters. The editor then grows to its text, and the page around it scrolls. null: grows, letters plain. */
  colour?: string | null;
  /** App patch (parts-sync.ts). The caller's own Tab and Enter, in place of the part's. */
  keys?: (ev: React.KeyboardEvent<HTMLTextAreaElement>) => void;
  /** App patch (parts-sync.ts). A line to mark (from 1), brought into view. */
  mark?: number;
}

/** A file to edit in mono with line numbers: Tab indents (Shift+Tab takes it back), Enter keeps the indent, ⌘S saves, Escape lets Tab leave the box. The head says the file and where the caret is. */
export function CodeEditor({ value, onChange, filename, language, dirty, readOnly, onSave, label = "Code", tabSize = 2, rows = 10, bare, colour, keys, mark }: CodeEditorProps) {
  const marked = React.useRef<HTMLDivElement>(null);
  React.useEffect(() => { if (mark) marked.current?.scrollIntoView?.({ block: "center" }); }, [mark]);
  const ta = React.useRef<HTMLTextAreaElement>(null), gut = React.useRef<HTMLPreElement>(null);
  const [caret, setCaret] = React.useState({ ln: 1, col: 1 });
  const free = React.useRef(false);
  const count = value.split("\n").length;
  const where = () => { const el = ta.current; if (!el) return; const b = el.value.slice(0, el.selectionStart).split("\n"); setCaret({ ln: b.length, col: b[b.length - 1].length + 1 }); };
  const edit = (next: string, s: number, e: number) => { onChange?.(next); requestAnimationFrame(() => { ta.current?.setSelectionRange(s, e); where(); }); };
  const onKey = (ev: React.KeyboardEvent<HTMLTextAreaElement>) => {
    const el = ev.currentTarget, s = el.selectionStart, e = el.selectionEnd, pad = " ".repeat(tabSize);
    if ((ev.metaKey || ev.ctrlKey) && ev.key.toLowerCase() === "s") { ev.preventDefault(); onSave?.(); return; }
    if (ev.key === "Escape") { if (!readOnly && !free.current && !ev.defaultPrevented) { free.current = true; ev.preventDefault(); } return; }
    if (readOnly) return;
    if (keys) { if (!(ev.key === "Tab" && free.current)) keys(ev); return; }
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
    <section className={cx("pc-editor", colour !== undefined && "pc-editor--grow")} aria-label={label}>
      {!bare && <header className="pc-editor__head">
        {filename && <span className="pc-editor__file">{filename}{dirty && <span className="pc-editor__dirty" aria-label="unsaved">●</span>}</span>}
        {language && <span className="pc-meta">{language}</span>}
        {readOnly && <span className="pc-ro"><Icon name="lock" />Read only</span>}
        <span className="pc-meta pc-editor__pos">Ln {caret.ln}, Col {caret.col}</span>
      </header>}
      <div className="pc-editor__body" style={{ minHeight: rows * 20 + 16 }}>
        {mark ? <div ref={marked} className="pc-editor__mark" style={{ top: 10 + (mark - 1) * 20 }} aria-hidden="true" /> : null}
        <pre ref={gut} className="pc-editor__gutter" aria-hidden="true">
          {Array.from({ length: count }, (_, i) => <span key={i} data-on={i + 1 === caret.ln || undefined}>{i + 1}{"\n"}</span>)}
        </pre>
        {colour === undefined ? <textarea ref={ta} className="pc-editor__text" value={value} readOnly={readOnly} spellCheck={false} wrap="off" aria-label={label + (filename ? ", " + filename : "")}
          autoCapitalize="off" autoCorrect="off" onChange={e => onChange?.(e.target.value)} onKeyDown={onKey}
          onKeyUp={where} onClick={where} onSelect={where} onFocus={() => { free.current = false; }}
          onScroll={e => { if (gut.current) gut.current.scrollTop = e.currentTarget.scrollTop; }} /> : (
          <div className={cx("pc-editor__pane", colour === null && "pc-editor__pane--plain")}>
            {colour !== null ? <pre className="pc-editor__colour" aria-hidden="true" dangerouslySetInnerHTML={{ __html: colour }} /> : <pre className="pc-editor__colour" aria-hidden="true">{value}</pre>}
            <textarea ref={ta} className="pc-editor__text" value={value} readOnly={readOnly} spellCheck={false} wrap="off" aria-label={label + (filename ? ", " + filename : "")}
          autoCapitalize="off" autoCorrect="off" onChange={e => onChange?.(e.target.value)} onKeyDown={onKey}
          onKeyUp={where} onClick={where} onSelect={where} onFocus={() => { free.current = false; }}
          onScroll={e => { if (gut.current) gut.current.scrollTop = e.currentTarget.scrollTop; }} />
          </div>
        )}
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

/** Play and pause in the one filled button, skip back and on either side, a Slider to scrub with the times in sans with even figures, and the speed. For Read aloud and clips. */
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
        <Slider value={position} min={0} max={Math.max(1, duration)} step={1} label="Position" onChange={onSeek} format={v => `${mmss(v)} / ${mmss(duration)}`} hideValue />
      </span>
      <span className="pc-media__time" aria-hidden="true">{mmss(position)} / {mmss(duration)}</span>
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
  /** The time in sans with even figures: 0:04. */
  at: string;
  /** What happened then. */
  label?: string;
  /** A small sans flag on the frame. */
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

/** Burns the boxes into a copy of the picture and returns that copy as a file, so what's hidden is gone from the pixels and not just covered on screen. Send this file, never the original. The picture must be from the same origin or allow CORS, or the canvas can't be read. */
export async function flattenRedactions(src: string, boxes: RedactBox[], type = "image/png"): Promise<Blob> {
  const img = new Image();
  img.crossOrigin = "anonymous";
  img.src = src;
  await img.decode();
  const canvas = document.createElement("canvas");
  canvas.width = img.naturalWidth; canvas.height = img.naturalHeight;
  const g = canvas.getContext("2d");
  if (!g) throw new Error("No 2D canvas here");
  g.drawImage(img, 0, 0);
  g.fillStyle = "#000";
  for (const b of boxes) g.fillRect(Math.floor(b.x * canvas.width), Math.floor(b.y * canvas.height), Math.ceil(b.w * canvas.width) + 1, Math.ceil(b.h * canvas.height) + 1);
  return await new Promise<Blob>((ok, fail) => canvas.toBlob(b => b ? ok(b) : fail(new Error("Couldn't make the picture")), type));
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

// ---------------------------------------------------------------------------
// PC-77 Avatar
// ---------------------------------------------------------------------------

/** The six crew members' line drawings under the default Guild pack (ui/src/config/marks.tsx): paths in a 24-unit box. */
export const CREW_MARKS: Partial<Record<Crew, React.ReactNode>> = {
  quartermaster: <><circle cx="12" cy="12" r="8.8" /><path d="M15.9 8.1 L13.6 13.6 L8.1 15.9 L10.4 10.4 Z" /></>,
  scout: <g transform="translate(0.5 0)"><path d="M7 3.5 C16.5 6.5 16.5 17.5 7 20.5" /><path d="M7 3.5 V20.5" /><path d="M2.5 12 H20.5 M17.5 9 L20.5 12 L17.5 15" /></g>,
  scribe: <><path d="M20 4 C12 4.5 7 9 6 17 C13.5 16.5 19 12 20 4 Z" /><path d="M3.8 20.2 L13 11" /></>,
  artificer: <g transform="translate(-0.8 0.9) rotate(40 12 12)"><rect x="6" y="3.5" width="12" height="6" rx="1.5" /><path d="M12 9.5 V20.5" /></g>,
  warden: <><path d="M12 3 L19.5 6 V11.5 C19.5 16.2 16.4 19.4 12 21 C7.6 19.4 4.5 16.2 4.5 11.5 V6 Z" /><path d="M8.8 11.9 L11.2 14.3 L15.4 9.9" /></>,
  wizard: <g transform="translate(-0.25 0.5)"><path d="M4 20 L14.5 9.5" /><path d="M17.5 3 V8 M15 5.5 H20" /><path d="M19.5 11.5 V13.5 M18.5 12.5 H20.5" /></g>,
  outrider: <><path d="M7.6 20.8 C8.4 18 9.4 16 9 14.2 L5.4 14.4 C3.8 14.4 3 13 3.6 11.6 L5.2 9.2 C6.4 7.2 8 5.6 9.8 4.8 L11 2.6 L12.6 4.6 C16.6 5 19.2 8.6 19.2 13.6 C19.2 16.4 18.6 18.8 18 20.8 Z" /><path d="M10.2 8.6 V8.8" /></>, // App patch (parts-sync.ts): Velocity's crew member
  surveyor: <><path d="M2.8 2.4 V21.4 H21.8 Z" /><path d="M7 12 V17.2 H12.2 Z" /></>, // App patch (parts-sync.ts): the senior engineer
};

/** The ring sizes the app draws: 22 in the crew bar, 30 beside a message, 34 in a Settings or Memory rail, 44 on its own, 56 in a drawer's head. */
export type AvatarSize = 22 | 30 | 34 | 44 | 56;

export interface AvatarProps extends Omit<React.HTMLAttributes<HTMLSpanElement>, "children"> {
  crew: Crew;
  /** Their name, read out. Leave it out where the name is written beside the ring. */
  label?: string;
  /** 22, 30, 34, 44 (default) or 56. */
  size?: AvatarSize;
  /** Paths in a 24-unit box to draw in place of the default mark, as a theme pack draws them. */
  mark?: React.ReactNode;
  /** Anything else to show in the ring instead of a drawing, such as an img. */
  picture?: React.ReactNode;
  /** Shown when there is no drawing (a member you added). */
  emoji?: string;
  /** Shown when there is no drawing and no emoji. Defaults to the label's first letter. */
  initial?: string;
  /** App patch (parts-sync.ts). Drawn over the ring, inside it: a costume. */
  over?: React.ReactNode;
}

/** A crew member's picture: their line-drawn mark in their colour, inside a ring of that colour. */
export function Avatar({ crew, label, size = 44, mark, picture, emoji, initial, over, className, ...rest }: AvatarProps) {
  const drawing = mark ?? CREW_MARKS[crew];
  const letter = (initial ?? label ?? "").trim().slice(0, 1).toUpperCase();
  return (
    <span {...rest} className={cx("pc-avatar", size !== 44 && "pc-avatar--" + size, className)} data-crew={crew}
      role={label ? "img" : undefined} aria-label={label || undefined} aria-hidden={label ? undefined : true}>
      {picture != null ? <span className="pc-avatar__pic">{picture}</span>
        : drawing ? <svg className="pc-avatar__mark" viewBox="0 0 24 24" aria-hidden="true" focusable="false">{drawing}</svg>
        : emoji ? <span className="pc-avatar__emoji">{emoji}</span>
        : <span className="pc-avatar__initial">{letter}</span>}
      {over}
    </span>
  );
}

// ---------------------------------------------------------------------------
// PC-78 Crew bar
// ---------------------------------------------------------------------------

export type CrewBarStatus = "idle" | "active" | "waiting";

export interface CrewBarMember {
  id: string;
  crew: Crew;
  name: string;
  status: CrewBarStatus;
  /** What they're doing (or last did). Defaults: "Working…", "Waiting for your OK", "At camp". */
  line?: string;
  level: number;
  /** Short model name, as the app prints it: "sonnet", "opus", "Auto". */
  model: string;
  effort: string;
  /** The model was changed from the crew default: an accent dot before it. */
  custom?: boolean;
  /** Their crew badges, after the level on a card: how many, the newest one's drawing (paths in a 24-unit box), and what hovering says. */
  badges?: { count: number; mark?: React.ReactNode; label?: string };
  /** A badge of theirs hasn't been seen yet: a small accent dot on the ring. */
  fresh?: boolean;
  /** Paths in a 24-unit box for the ring, as on Avatar. */
  mark?: React.ReactNode;
  /** Anything else for the ring, such as an img, as on Avatar. */
  picture?: React.ReactNode;
  emoji?: string;
  /** App patch (parts-sync.ts). A class for the row and its ring: the colour of a member you added. */
  className?: string;
  /** App patch (parts-sync.ts). After the name: how many they have out, when it's more than one. */
  count?: React.ReactNode;
  /** App patch (parts-sync.ts). The title of the row's button, in place of the part's own. */
  title?: string;
  /** App patch (parts-sync.ts). Drawn over the ring: a costume. */
  over?: React.ReactNode;
  /** App patch (parts-sync.ts). After the level on a card: Edit, for a member you added. */
  tools?: React.ReactNode;
}

export interface CrewBarProps {
  members: CrewBarMember[];
  /** Opened up into cards (level, model, status line), or the slim strip. */
  opened?: boolean;
  onToggle?: () => void;
  /** Opens a member's page. */
  onOpen?: (id: string) => void;
  /** Opens the model picker under the card's model line. */
  onPickModel?: (id: string, anchor: HTMLElement) => void;
  /** The member whose model picker is open. */
  pickerFor?: string | null;
  onAdd?: () => void;
  /** The pack's word for the crew. */
  label?: string;
}

const CREW_SAYS = (m: CrewBarMember) => m.status === "active" ? (m.line || "Working…") : m.status === "waiting" ? (m.line || "Waiting for your OK") : (m.line || "At camp");

/** The crew across the top: a slim strip of names, or cards with level, badges, model and what each is doing, and the Crew rail that folds it. */
export function CrewBar({ members, opened = false, onToggle, onOpen, onPickModel, pickerFor, onAdd, label = "Crew" }: CrewBarProps) {
  const out = members.filter(m => m.status !== "idle").length;
  const word = label.toLowerCase();
  return (
    <div className="pc-crewbar">
      <div className="pc-crewbar__area">
        <div className={cx("pc-crewbar__half", opened && "pc-crewbar__half--opened")}>
          {opened && <div className="pc-crewbar__head"><span>{label}</span><span className="pc-crewbar__tally">{members.length}{out > 0 && ` · ${out} out`}</span></div>}
          <section className={cx("pc-crewbar__list", !opened && "pc-crewbar__list--slim")} aria-label={`The ${word}`}>
            {members.map(m => {
              const says = CREW_SAYS(m);
              const lv = `Lv ${m.level}`;
              return (
                <div key={m.id} className={cx("pc-crewbar__member", m.className)} data-crew={m.crew} data-status={m.status} data-fresh={m.fresh || undefined}>
                  <Avatar crew={m.crew} size={22} mark={m.mark} picture={m.picture} emoji={m.emoji} initial={m.name} className={m.className} over={m.over} />
                  <div className="pc-crewbar__main">
                    <div className="pc-crewbar__name">
                      <span>{m.name}</span>{m.count}
                      <span className="pc-crewbar__level">{lv}</span>
                      {m.badges && m.badges.count > 0 && (
                        <span className="pc-crewbar__badges" title={m.badges.label}>
                          {m.badges.mark && <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">{m.badges.mark}</svg>}{m.badges.count}
                        </span>
                      )}{opened && m.tools}
                    </div>
                    <button type="button" className={cx("pc-crewbar__model", m.custom && "pc-crewbar__model--custom")}
                      title={m.custom ? "Custom model (click to change)" : "Change model"} aria-label={`${m.name}'s model, ${m.model} · ${m.effort}: change it`}
                      aria-haspopup="dialog" aria-expanded={pickerFor === m.id}
                      onClick={e => onPickModel?.(m.id, e.currentTarget)}>
                      <span>{m.model} · {m.effort}</span>▾
                    </button>
                    <div className="pc-crewbar__status"><span className="pc-crewbar__dot" /><span>{says}</span></div>
                  </div>
                  <button type="button" className="pc-crewbar__open" aria-label={`Open ${m.name}'s page`}
                    title={m.title ?? (opened ? `${m.name}: ${says}\nClick to open ${m.name}'s page.` : `${m.name}: ${says}\n${m.model} · ${m.effort} · ${lv}\nClick to open ${m.name}'s page.`)}
                    onClick={() => onOpen?.(m.id)} />
                </div>
              );
            })}
            {opened && onAdd && <button type="button" className="pc-crewbar__addcard" aria-label={`Add a ${word} member`} title={`Add a ${word} member`} onClick={onAdd}>+</button>}
          </section>
          {!opened && onAdd && <button type="button" className="pc-crewbar__add" aria-label={`Add a ${word} member`} title={`Add a ${word} member`} onClick={onAdd}>+</button>}
        </div>
      </div>
      <button type="button" className="pc-crewbar__rail" aria-expanded={opened}
        aria-label={opened ? `Show less about the ${word}` : `Show more about the ${word}`}
        title={opened ? `Fold the ${word} down to a slim strip` : `Open the ${word} up into cards: level, model, and what each is doing`} onClick={onToggle}>
        <span>{label}</span><Icon name="chevron" />
      </button>
    </div>
  );
}

// ---------------------------------------------------------------------------
// PC-79 Settings frame
// ---------------------------------------------------------------------------

export interface SettingsNavItem {
  id: string;
  label: string;
  icon: IconName;
  /** A count at the right of the item. */
  count?: React.ReactNode;
}

export interface SettingsGroup {
  title: string;
  items: SettingsNavItem[];
}

/** The app's Settings sections, in its groups and order (ui/src/settings/sections.ts). */
export const SETTINGS_GROUPS: SettingsGroup[] = [
  { title: "Camp", items: [{ id: "general", label: "General", icon: "gear" }, { id: "models", label: "Models", icon: "cpu" }, { id: "crew", label: "Crew", icon: "users" }, { id: "automatic", label: "Automatic work", icon: "spark" }, { id: "connectors", label: "Connectors", icon: "plug" }, { id: "folders", label: "Folders", icon: "folder" }] },
  { title: "Look & sound", items: [{ id: "appearance", label: "Appearance", icon: "theme" }, { id: "notifications", label: "Notifications", icon: "bell" }, { id: "voice", label: "Voice", icon: "speaker" }] },
  { title: "Safety", items: [{ id: "approvals", label: "Approvals", icon: "shield" }, { id: "limits", label: "Limits & budget", icon: "gauge" }] },
  { title: "Access", items: [{ id: "devices", label: "Devices & uploads", icon: "link" }, { id: "phone", label: "Phone", icon: "phone" }, { id: "terminal", label: "Terminal", icon: "terminal" }] },
  { title: "Knowledge", items: [{ id: "memory", label: "Memory", icon: "bookmark" }, { id: "skills", label: "Skills", icon: "bolt" }] },
];

export interface SettingsFrameProps {
  /** The sections down the left. Defaults to the app's own. */
  groups?: SettingsGroup[];
  /** The id of the section that's open. */
  section: string;
  onSection?: (id: string) => void;
  /** Escape, a press on the dimmed backdrop, or the close button. */
  onClose?: () => void;
  /** The crumb after "Settings ›". Defaults to the section's label. */
  title?: React.ReactNode;
  /** Draw it in place (filling its parent) instead of fixed over the page, for a card or a picture of a screen. */
  inline?: boolean;
  /** Which groups in the left menu start open: only the one holding the open section (default), or all of them. Each group's heading opens and closes it. */
  defaultOpen?: "current" | "all";
  /** The section's rows. */
  children?: React.ReactNode;
  /** App patch (parts-sync.ts). In the head, before the close button. */
  tools?: React.ReactNode;
}

/** The Settings modal: a dimmed backdrop, a 14px panel with the sections down the left, a crumb head and the open section's rows. */
export function SettingsFrame({ groups = SETTINGS_GROUPS, section, onSection, onClose, title, inline, defaultOpen = "current", children, tools }: SettingsFrameProps) {
  const pressedOutside = React.useRef(false);
  const groupOf = (id: string) => groups.find(g => g.items.some(i => i.id === id))?.title;
  const [open, setOpen] = React.useState<Set<string>>(() => new Set(defaultOpen === "all" ? groups.map(g => g.title) : [groupOf(section) ?? ""]));
  React.useEffect(() => { const g = groupOf(section); if (g) setOpen(o => o.has(g) ? o : new Set(o).add(g)); }, [section]);
  const toggle = (t: string) => setOpen(o => { const n = new Set(o); n.has(t) ? n.delete(t) : n.add(t); return n; });
  const uid = React.useId();
  const crumb = title ?? groups.flatMap(g => g.items).find(i => i.id === section)?.label ?? "";
  // As a modal, Settings joins the one modal stack: focus goes in, Tab stays in, Escape closes it (or the Confirm on top first) and focus goes back to what opened it. Inline, it is a plain part of the page.
  const panel = React.useRef<HTMLDivElement>(null);
  const depth = useModal(panel, () => onClose?.(), !inline);
  return (
    <div className={cx("pc-settings-backdrop", inline && "pc-settings-backdrop--inline")} style={{ zIndex: inline ? undefined : modalZ(depth) }}
      onMouseDown={e => { pressedOutside.current = e.target === e.currentTarget; }}
      onClick={e => { if (pressedOutside.current && e.target === e.currentTarget) onClose?.(); pressedOutside.current = false; }}>
      <div ref={panel} className="pc-settings" role={inline ? "region" : "dialog"} aria-modal={inline ? undefined : true} aria-label="Settings" tabIndex={-1}>
        <nav className="pc-settings__nav" aria-label="Settings sections">
          <div className="pc-settings__nav-head">Settings</div>
          <select className="pc-settings__select" aria-label="Settings section" value={section} onChange={e => onSection?.(e.target.value)}>
            {groups.map(g => <optgroup key={g.title} label={g.title}>{g.items.map(i => <option key={i.id} value={i.id}>{i.label}</option>)}</optgroup>)}
          </select>
          {groups.map((g, gi) => {
            const isOpen = open.has(g.title);
            const here = g.items.some(i => i.id === section);
            return (
              <div key={g.title} className="pc-settings__group" data-open={isOpen || undefined}>
                <button type="button" className="pc-settings__group-title" aria-expanded={isOpen} aria-controls={`${uid}-g${gi}`} onClick={() => toggle(g.title)}>
                  <span>{g.title}</span>{!isOpen && here && <span className="pc-settings__here" aria-hidden="true" />}<Icon name="chevron" />
                </button>
                <div className="pc-settings__items" id={`${uid}-g${gi}`} hidden={!isOpen}>
                  {g.items.map(i => (
                    <button key={i.id} type="button" className="pc-settings__item" aria-current={section === i.id ? "page" : undefined} onClick={() => onSection?.(i.id)}>
                      <Icon name={i.icon} />{i.label}{i.count != null && <span className="pc-settings__count">{i.count}</span>}
                    </button>
                  ))}
                </div>
              </div>
            );
          })}
        </nav>
        <div className="pc-settings__main">
          <header className="pc-settings__head">
            <div className="pc-settings__crumbs">Settings <span>›</span> <b>{crumb}</b></div>
            {tools && <div className="pc-settings__tools">{tools}</div> /* App patch (parts-sync.ts) */}
            <button type="button" className="pc-settings__close" data-autofocus /* App patch (parts-sync.ts) */ aria-label="Close settings" onClick={onClose}><Icon name="x" /></button>
          </header>
          <div className="pc-settings__body">{children}</div>
        </div>
      </div>
    </div>
  );
}

/** A setting's explanation: two lines, and More for the rest when there is a rest (ui/src/settings/Row.tsx). */
function SettingHelp({ children }: { children: React.ReactNode }) {
  const [open, setOpen] = React.useState(false);
  const [long, setLong] = React.useState(false);
  const text = React.useRef<HTMLParagraphElement>(null);
  React.useLayoutEffect(() => {
    const el = text.current;
    if (el && !open) setLong(el.scrollHeight > el.clientHeight + 1);
  }, [children, open]);
  return (
    <>
      <p ref={text} className={open ? undefined : "pc-setrow__short"}>{children}</p>
      {(long || open) && <button type="button" className="pc-setrow__more" aria-expanded={open} onClick={() => setOpen(v => !v)}>{open ? "Less" : "More"}<Icon name={open ? "chevronUp" : "chevron"} /></button>}
    </>
  );
}

export interface SettingRowProps {
  /** The setting's name. */
  label: React.ReactNode;
  /** What it does: two lines show, More opens the rest. */
  help?: React.ReactNode;
  /** A box to write in, a list or a card: the control fills its side of the row. */
  wide?: boolean;
  className?: string;
  /** The control: a select, an input, a switch, a small form. It sits in a group named by the setting, so a switch reads "Sounds, On" and not just "On". Still give a lone switch or select its own label where you can. */
  children?: React.ReactNode;
}

/** A setting between hairlines: its name and what it does on the left, its control on the right, both from the top. */
export function SettingRow({ label, help, wide, className, children }: SettingRowProps) {
  const nameId = React.useId();
  return (
    <div className={cx("pc-setrow", wide && "pc-setrow--wide", className)}>
      <div className="pc-setrow__label"><b id={nameId}>{label}</b>{help && <SettingHelp>{help}</SettingHelp>}</div>
      {children && <div className="pc-setrow__control" role="group" aria-labelledby={nameId}>{children}</div>}
    </div>
  );
}

/** A subheading inside a Settings section, in display 700 15px (the app's .set-sub). */
export function SettingsSub({ children }: { children: React.ReactNode }) {
  return <h4 className="pc-setsub">{children}</h4>;
}

/** A quiet paragraph inside a Settings section (the app's .set-note). */
export function SettingsNote({ children }: { children: React.ReactNode }) {
  return <p className="pc-setnote">{children}</p>;
}

/** The buttons under a group of rows, with a status line after them (the app's .set-actions). */
export function SettingsActions({ children }: { children: React.ReactNode }) {
  return <div className="pc-setactions">{children}</div>;
}

// ---------------------------------------------------------------------------
// PC-104 Provider tiles (Settings › Models)
// ---------------------------------------------------------------------------

export interface ProviderTileItem {
  id: string;
  /** The plan or key: Claude Max, ChatGPT plan, Anthropic, OpenAI. */
  name: string;
  /** A word or two in a Pill under the name: Runs the crew, Signed in, 12 models, Add key, Locked. */
  status: string;
  /** Connected or signed in: the pill turns good. */
  ok?: boolean;
  /** App patch (parts-sync.ts). The pill's tone when ok's good or plain doesn't say it: live for one to look at, bad for one that failed. */
  tone?: PillProps["tone"];
  /** This one runs the crew: a 2px text-coloured edge. */
  crew?: boolean;
  /** What opens under the group when the tile is pressed. */
  panel?: React.ReactNode;
}

export interface ProviderTilesProps {
  /** The group's heading: Plans or API keys. */
  label: string;
  tiles: ProviderTileItem[];
  /** The id of the tile whose panel is open, or "" for none. Share one value across the page's groups so only one panel is ever open. */
  open: string;
  onOpen: (id: string) => void;
  /** A muted line under the group: how it's billed, where keys are kept. */
  note?: React.ReactNode;
}

/** Settings › Models: plans or API keys as a grid of tiles; pressing one opens its panel under the group, one at a time. */
export function ProviderTiles({ label, tiles, open, onOpen, note }: ProviderTilesProps) {
  const uid = React.useId();
  const shown = tiles.find(t => t.id === open);
  const refs = React.useRef<Record<string, HTMLButtonElement | null>>({});
  const close = () => { const id = open; onOpen(""); refs.current[id]?.focus(); };
  return (
    <div className="pc-provgroup" role="group" aria-label={label}>
      <h4 className="pc-setsub">{label}</h4>
      <div className="pc-provtiles">
        {tiles.map(t => (
          <button key={t.id} ref={el => { refs.current[t.id] = el; }} type="button" className={cx("pc-provtile", t.crew && "pc-provtile--crew", t.id === open && "pc-provtile--open")}
            aria-expanded={t.id === open} aria-controls={t.id === open ? uid + "-panel" : undefined} onClick={() => onOpen(t.id === open ? "" : t.id)}>
            <span className="pc-provtile__name">{t.name}</span>
            <Pill tone={t.tone ?? (t.ok ? "done" : "plain")}>{t.status}</Pill>
          </button>
        ))}
      </div>
      {shown && (
        <div className="pc-provpanel" id={uid + "-panel"} role="region" aria-label={shown.name}>
          <button type="button" className="pc-provpanel__close" aria-label={"Close " + shown.name} onClick={close}><Icon name="x" /></button>
          {shown.panel}
        </div>
      )}
      {note && <p className="pc-setnote pc-provgroup__note">{note}</p>}
    </div>
  );
}

export interface ProviderCardProps {
  name: React.ReactNode;
  /** The pill at the right of the name: Connected · 12 models, Not connected. */
  status?: React.ReactNode;
  ok?: boolean;
  /** App patch (parts-sync.ts). The pill's tone when ok's good or plain doesn't say it, as on its tile. */
  tone?: PillProps["tone"];
  /** What happens to the work sent there, in one muted line. */
  note?: React.ReactNode;
  /** The approval box, the key form or the Disconnect button. */
  children?: React.ReactNode;
}

/** One plan's or key's account inside a tile's panel: name, status pill, a muted note, then its controls. */
export function ProviderCard({ name, status, ok, tone, note, children }: ProviderCardProps) {
  return (
    <section className="pc-provcard">
      <div className="pc-provcard__head"><h4>{name}</h4>{status && <Pill tone={tone ?? (ok ? "done" : "plain")}>{status}</Pill>}</div>
      {note && <p className="pc-setnote">{note}</p>}
      {children}
    </section>
  );
}

/** A small set of figures side by side: Tasks run, Finished, Cost each. */
export function Figures({ items, label }: { items: { label: string; value: React.ReactNode }[]; label?: string }) {
  return (
    <dl className="pc-figures" aria-label={label}>
      {items.map((f, i) => <div key={i}><dt>{f.label}</dt><dd>{f.value}</dd></div>)}
    </dl>
  );
}

export interface SettingsListRowProps {
  title: React.ReactNode;
  note?: React.ReactNode;
  /** The control at the right: a picker, buttons. */
  control?: React.ReactNode;
  /** Fold the row: the title and note make its summary and children open under it. */
  fold?: boolean;
  /** Under the row, full width: a note that shows for one choice, or what the fold holds. */
  children?: React.ReactNode;
}

/** A bordered list of short rows, each a bold title and a muted note with its control at the right, as the Models page's camp rows. */
export function SettingsList({ children }: { children: React.ReactNode }) {
  return <div className="pc-setlist">{children}</div>;
}

export function SettingsListRow({ title, note, control, fold, children }: SettingsListRowProps) {
  if (fold) return (
    <details className="pc-setlist__row pc-setlist__row--fold">
      <summary><b>{title}</b>{note && <span className="pc-setnote">{note}</span>}</summary>
      {children}
    </details>
  );
  return (
    <div className="pc-setlist__row">
      <div><b>{title}</b>{note && <p className="pc-setnote">{note}</p>}</div>
      {control && <div className="pc-setlist__control">{control}</div>}
      {children && <div className="pc-setlist__wide">{children}</div>}
    </div>
  );
}

// ---------------------------------------------------------------------------
// PC-105 Wizard: a task in steps, such as starting a ticket
// ---------------------------------------------------------------------------

export interface WizardProps {
  title: React.ReactNode;
  /** A muted line beside the title: the ticket's summary once one is picked. */
  sub?: React.ReactNode;
  /** The steps' names: Ticket, Details, Where, Who, Start. */
  steps: string[];
  /** The step shown, from 0. */
  step: number;
  /** The furthest step reached, from 0: any step up to it can be gone back to. Default: step. */
  reached?: number;
  onStep: (index: number) => void;
  onClose: () => void;
  /** The last step's button, and Enter on it. */
  onFinish: () => void;
  /** The last step's button. Default "Start". */
  finishLabel?: React.ReactNode;
  /** Whether this step is filled in enough to go on. Default true. */
  canNext?: boolean;
  /** While the last step runs: every button but Close waits, and Close waits too. */
  busy?: boolean;
  /** A line in bad over the foot. */
  error?: React.ReactNode;
  children: React.ReactNode;
}

/** A Dialog in its wide kind with a Stepper under the head: Back on the left, then Cancel and "Next: Details" in the foot. Enter goes to the next step; on the last one it does onFinish. Each step's body is yours. */
export function Wizard({ title, sub, steps, step, reached = step, onStep, onClose, onFinish, finishLabel = "Start", canNext = true, busy, error, children }: WizardProps) {
  const last = step === steps.length - 1;
  const submit = () => { if (busy) return; if (last) onFinish(); else if (canNext) onStep(step + 1); };
  const close = () => { if (!busy) onClose(); };
  return (
    <Dialog wide title={title} sub={sub} onClose={close} onSubmit={submit} closeOnScrim={false}
      top={<div className="pc-wizard__steps"><Stepper steps={steps.map(label => ({ label }))} current={step} reached={reached} onStep={busy ? undefined : onStep} label="Steps" /></div>}
      foot={<>
        {error && <p className="pc-wizard__error" role="alert">{error}</p>}
        {step > 0 && <Button className="pc-wizard__back" disabled={busy} onClick={() => onStep(step - 1)}>Back</Button>}
        <Button variant="quiet" disabled={busy} onClick={close}>Cancel</Button>
        <Button variant="primary" type="submit" disabled={busy || !canNext} onClick={(e: React.MouseEvent) => { e.preventDefault(); submit(); }}>{last ? finishLabel : `Next: ${steps[step + 1]}`}</Button>
      </>}>
      {children}
    </Dialog>
  );
}

export interface PickRow {
  id: string;
  /** A key in mono: OP-3, APP-123. */
  code?: React.ReactNode;
  title: React.ReactNode;
  /** Quiet words under the title: To do · High. */
  meta?: React.ReactNode;
}

export interface PickGroup {
  /** The group's heading: Yours, Jira, Linear. */
  label?: React.ReactNode;
  rows: PickRow[];
  /** Said when it has no rows. */
  empty?: React.ReactNode;
  /** Still asking: bones in place of the rows, with these words read out. */
  loading?: string;
}

export interface PickListProps {
  /** The list's name, read out. */
  label: string;
  groups: PickGroup[];
  /** The picked row's id. */
  value?: string;
  onPick: (id: string) => void;
  /** With onQuery, a search row on top. */
  query?: string;
  onQuery?: (q: string) => void;
  placeholder?: string;
  /** What the search box is called, read out. */
  searchLabel?: string;
}

/** A search row over grouped rows to pick one from, each a key, a title and a quiet line. The picked row has a 2px accent edge. Down from the search moves into the list, and Up and Down move along it. */
export function PickList({ label, groups, value, onPick, query, onQuery, placeholder, searchLabel = "Search" }: PickListProps) {
  const list = React.useRef<HTMLDivElement>(null);
  const rows = () => [...(list.current?.querySelectorAll<HTMLElement>(".pc-picklist__row") ?? [])];
  const move = (e: React.KeyboardEvent, from: number) => {
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    const all = rows(); if (!all.length) return;
    e.preventDefault();
    const n = from + (e.key === "ArrowDown" ? 1 : -1);
    if (n < 0) (list.current?.parentElement?.querySelector<HTMLElement>(".pc-picklist__search input"))?.focus();
    else all[Math.min(n, all.length - 1)].focus();
  };
  let i = -1;
  return (
    <div className="pc-picklist">
      {onQuery && (
        <label className="pc-picklist__search">
          <Icon name="search" />
          <input aria-label={searchLabel} placeholder={placeholder} value={query ?? ""} autoComplete="off" spellCheck={false}
            onChange={e => onQuery(e.target.value)} onKeyDown={e => move(e, -1)} />
        </label>
      )}
      <div ref={list} className="pc-picklist__list" role="listbox" aria-label={label}>
        {groups.map((g, gi) => (
          <div key={gi} role="group" aria-label={typeof g.label === "string" ? g.label : undefined}>
            {g.label && <div className="pc-picklist__label" aria-hidden="true">{g.label}</div>}
            {g.loading ? <Skeleton label={g.loading}><Bone w="85%" /><Bone w="70%" /><Bone w="78%" /></Skeleton>
              : !g.rows.length ? g.empty && <p className="pc-picklist__empty">{g.empty}</p>
              : g.rows.map(r => {
                const at = ++i;
                return (
                  <button key={r.id} type="button" role="option" aria-selected={r.id === value} className={cx("pc-picklist__row", r.id === value && "pc-picklist__row--on")}
                    onClick={() => onPick(r.id)} onKeyDown={e => move(e, at)}>
                    {r.code && <span className="pc-picklist__code">{r.code}</span>}
                    <span className="pc-picklist__title">{r.title}</span>
                    {r.meta && <span className="pc-picklist__meta">{r.meta}</span>}
                  </button>
                );
              })}
          </div>
        ))}
      </div>
    </div>
  );
}

export interface CriteriaItem { text: string; on: boolean }

export interface CriteriaListProps {
  items: CriteriaItem[];
  onChange: (items: CriteriaItem[]) => void;
  /** In an empty row. */
  placeholder?: string;
  /** The button that adds a row. Default "Add one". */
  addLabel?: string;
}

/** A list of lines to tick and reword, such as what "done" means for a ticket: a check and a field on each row, and a button to add one. A row left unticked is kept but not used. */
export function CriteriaList({ items, onChange, placeholder = "What has to be true when it's done", addLabel = "Add one" }: CriteriaListProps) {
  const set = (i: number, c: Partial<CriteriaItem>) => onChange(items.map((x, j) => (j === i ? { ...x, ...c } : x)));
  return (
    <div className="pc-criteria">
      <ul className="pc-criteria__list">
        {items.map((c, i) => (
          <li key={i} className={cx(!c.on && "pc-criteria__off")}>
            <input type="checkbox" className="pc-check" checked={c.on} aria-label={`Include: ${c.text || "this one"}`} onChange={e => set(i, { on: e.target.checked })} />
            <Input aria-label={`Criterion ${i + 1}`} value={c.text} placeholder={placeholder} onChange={e => set(i, { text: e.target.value })} />
          </li>
        ))}
      </ul>
      <Button variant="quiet" small icon="plus" onClick={() => onChange([...items, { text: "", on: true }])}>{addLabel}</Button>
    </div>
  );
}

export interface WorkCardProps {
  icon: IconName;
  /** The project's or folder's name. */
  name: React.ReactNode;
  /** What it's on, beside the name: a branch in code, "not used". */
  now?: React.ReactNode;
  /** The now line is a change from how it stands (a new branch): it's underlined in accent. */
  changed?: boolean;
  /** A small tag after the name: read-only. */
  tag?: React.ReactNode;
  /** With onUse, a switch: whether it's used at all. Off, the card's edge is dashed. */
  on?: boolean;
  onUse?: (on: boolean) => void;
  /** With onFold, the head is a button that opens and closes the card, as the project card does to show its list. */
  open?: boolean;
  onFold?: () => void;
  /** A line under the head: why there's nothing to choose. */
  note?: React.ReactNode;
  /** A stronger edge, for the card the others hang from. */
  lead?: boolean;
  /** Usually WorkPick rows in a radiogroup. */
  children?: React.ReactNode;
  /** App patch (parts-sync.ts). A tooltip on the head: what the card is, and what pressing it does. */
  title?: string;
  /** App patch (parts-sync.ts). A tooltip on the switch: what turning it off leaves out. */
  useTitle?: string;
}

/** Where the work happens, as a card: an icon, the name and what it's on; a switch to use it or not; and under it the choices, such as your checkout or a new worktree. */
export function WorkCard({ icon, name, now, changed, tag, on = true, onUse, open, onFold, note, lead, children, title, useTitle }: WorkCardProps) {
  const label = typeof name === "string" ? name : undefined;
  const inner = <><Icon name={icon} /><span className="pc-workcard__name">{name}</span>{now && <span className={cx("pc-workcard__now", changed && "pc-workcard__now--changed")}>{now}</span>}</>;
  return (
    <section className={cx("pc-workcard", !on && "pc-workcard--off", lead && "pc-workcard--lead")} role="group" aria-label={label}>
      <div className="pc-workcard__head">
        {onFold
          ? <button type="button" className="pc-workcard__fold" aria-expanded={!!open} title={title} onClick={onFold}>{inner}<Icon name={open ? "chevronUp" : "chevron"} /></button>
          : <div className="pc-workcard__fold" title={title}>{inner}</div>}
        {tag && <small className="pc-workcard__tag">{tag}</small>}
        {onUse && <Toggle kind="switch" className="pc-workcard__use" checked={on} role="switch" title={useTitle} onChange={e => onUse(e.target.checked)} label={<span className="pc-sr">Use {label ?? "this"}</span>} />}
      </div>
      {note && <p className="pc-workcard__note">{note}</p>}
      {children}
    </section>
  );
}

/** A group of WorkPick rows: one choice of how, or which. */
export function WorkChoices({ label, children }: { label: string; children: React.ReactNode }) {
  return <div className="pc-workchoices" role="radiogroup" aria-label={label}>{children}</div>;
}

/** One choice in a WorkCard: a radio dot and its name, with an optional field after it (the new branch's name). */
export function WorkPick({ on, name, title, onPick, after }: { on: boolean; name: React.ReactNode; title?: string; onPick: () => void; after?: React.ReactNode }) {
  return (
    <div className={cx("pc-workpick", after != null && "pc-workpick--with")}>
      <button type="button" role="radio" aria-checked={on} className="pc-workpick__btn" title={title} onClick={onPick}>
        <span className="pc-workpick__dot" aria-hidden="true" /><span>{name}</span>
      </button>
      {after}
    </div>
  );
}

// ---------------------------------------------------------------------------
// PC-106 Project dialog parts: folders, pinned references and the crew's models, as the app's
// ProjectDialog asks for them
// ---------------------------------------------------------------------------

export interface FolderRow {
  /** The folder's short name: the link's name, or the folder's own. */
  name: string;
  /** The full path on disk, shown under the name in mono. */
  path?: string;
  access: "read" | "write";
  /** A quiet word after the access tag: linked when you save. */
  note?: React.ReactNode;
  /** The link is gone from the camp: the row says so and its name goes quiet. */
  missing?: boolean;
}

export interface FolderListProps {
  folders: FolderRow[];
  /** With it, each row has an X that takes it out. */
  onRemove?: (index: number) => void;
  label?: string;
  /** What shows when there are no folders. */
  empty?: React.ReactNode;
}

/** The folders a project is about: one row each, the name, the access as a tag, the path under it, and an X. */
export function FolderList({ folders, onRemove, label = "Folders", empty = "No folders yet." }: FolderListProps) {
  if (!folders.length) return <p className="pc-folders__empty">{empty}</p>;
  return (
    <ul className="pc-folders" aria-label={label}>
      {folders.map((f, i) => (
        <li key={f.path ?? f.name} className={cx("pc-folders__row", f.missing && "pc-folders__row--missing")}>
          <Icon name="folder" />
          <span className="pc-folders__main">
            <span className="pc-folders__top">
              <span className="pc-folders__name">{f.name}</span>
              <span className="pc-tag">{f.missing ? "not linked any more" : f.access === "write" ? "can edit" : "read-only"}</span>
              {f.note && <span className="pc-folders__note">{f.note}</span>}
            </span>
            {f.path && <code className="pc-folders__path" title={f.path}>{f.path}</code>}
          </span>
          {onRemove && <IconButton icon="x" label={`Remove ${f.name}`} onClick={() => onRemove(i)} />}
        </li>
      ))}
    </ul>
  );
}

export interface FolderAddProps {
  path: string;
  onPath: (path: string) => void;
  access: "read" | "write";
  onAccess: (access: "read" | "write") => void;
  /** Add the typed path. Enter in the path does the same, without sending the dialog's form. */
  onAdd: () => void;
  /** Open the system's folder picker. */
  onChoose?: () => void;
  choosing?: boolean;
  onCancel?: () => void;
  /** App patch (parts-sync.ts). The pack's words: { crew: "staff" }. */
  words?: PackWords;
}

/** Linking a new folder: pick it or type its path, say whether the crew can edit it, Add. Drawn as a dashed box under the list. */
export function FolderAdd({ path, onPath, access, onAccess, onAdd, onChoose, choosing, onCancel, words }: FolderAddProps) {
  const pw = packWords(words);
  return (
    <div className="pc-folderadd" role="group" aria-label="Link a folder">
      <div className="pc-folderadd__row">
        {onChoose && <Button small icon="folder" disabled={choosing} onClick={onChoose}>{choosing ? "Choosing…" : "Choose…"}</Button>}
        <Input className="pc-folderadd__path" aria-label="Folder path" value={path} placeholder="/Users/you/Projects/site" spellCheck={false} autoComplete="off"
          onChange={e => onPath(e.target.value)} onKeyDown={e => { if (e.key === "Enter") { e.preventDefault(); if (path.trim()) onAdd(); } }} />
        <Button small disabled={!path.trim()} onClick={onAdd}>Add</Button>
      </div>
      <div className="pc-folderadd__row">
        <Segmented label={`What the ${pw.crew} can do in it`} value={access} onChange={onAccess}
          options={[{ value: "write", label: "Can edit" }, { value: "read", label: "Read-only" }]} />
        {onCancel && <Button variant="quiet" small onClick={onCancel}>Cancel</Button>}
      </div>
    </div>
  );
}

export interface RefListProps {
  items: string[];
  onChange: (items: string[]) => void;
  label?: string;
  placeholder?: string;
  /** App patch (parts-sync.ts). Told what's in the box as it changes: typed, and not pinned yet. */
  onDraft?: (text: string) => void;
}

const isWebRef = (s: string) => /^https?:\/\//i.test(s);

/** Pinned references: files the crew is shown and web addresses they can fetch, one row each, with a box to pin another. Pasting several lines pins each. */
export function RefList({ items, onChange, label = "Pinned references", placeholder = "links/app/docs/architecture.md or https://…", onDraft }: RefListProps) {
  const [draft, setOwnDraft] = React.useState("");
  const setDraft = (text: string) => { setOwnDraft(text); onDraft?.(text); };
  const add = (text = draft) => {
    const fresh = text.split("\n").map(s => s.trim()).filter(s => s && !items.includes(s));
    if (fresh.length) onChange([...items, ...Array.from(new Set(fresh))]);
    setDraft("");
  };
  return (
    <div className="pc-refs">
      {items.length > 0 && (
        <ul className="pc-refs__list" aria-label={label}>
          {items.map((r, i) => (
            <li key={r}>
              <Icon name={isWebRef(r) ? "globe" : "file"} />
              <code title={r}>{r}</code>
              <span className="pc-refs__kind">{isWebRef(r) ? "to fetch" : "shown"}</span>
              <IconButton icon="x" label={`Unpin ${r}`} onClick={() => onChange(items.filter((_, j) => j !== i))} />
            </li>
          ))}
        </ul>
      )}
      <div className="pc-wizard__row">
        <Input aria-label="Pin a file or web address" value={draft} placeholder={placeholder} spellCheck={false} autoComplete="off"
          onChange={e => setDraft(e.target.value)}
          onKeyDown={e => { if (e.key === "Enter") { e.preventDefault(); add(); } }}
          onPaste={e => { const t = e.clipboardData.getData("text"); if (t.includes("\n")) { e.preventDefault(); add(draft + t); } }} />
        <Button small icon="pin" disabled={!draft.trim()} onClick={() => add()}>Pin</Button>
      </div>
    </div>
  );
}

export interface ModelRowProps {
  crew: Crew;
  name: React.ReactNode;
  /** The model and effort selects. */
  children: React.ReactNode;
  /** App patch (parts-sync.ts). Their ring, in place of the Guild's mark: an Avatar at 22px. */
  avatar?: React.ReactNode;
}

/** One crew member's model in a project: their ring and name, then the selects. Rows line up in a column. */
export function ModelRow({ crew, name, children, avatar }: ModelRowProps) {
  return (
    <div className="pc-modelrow" role="group" aria-label={typeof name === "string" ? name : undefined}>
      <span className="pc-modelrow__who">{avatar ?? <Avatar crew={crew} size={22} />}{name}</span>
      {children}
    </div>
  );
}

// ---------------------------------------------------------------------------
// PC-107 Form rows from the app's own dialogs: crew members, tickets, theme packs, commits
// ---------------------------------------------------------------------------

/** The seven colours a crew member of your own can take, as the app has them (CREW_COLORS). */
export const OWN_CREW_SWATCHES: Swatch[] = [
  { value: "teal", label: "Teal", color: "#3c8f9f" }, { value: "rose", label: "Rose", color: "#c2577a" },
  { value: "blue", label: "Blue", color: "#4a7fd6" }, { value: "gold", label: "Gold", color: "#b8902a" },
  { value: "green", label: "Green", color: "#4f9a6a" }, { value: "violet", label: "Violet", color: "#8a6fd6" },
  { value: "slate", label: "Slate", color: "#7d8794" },
];

/** A box for one emoji: square, centred, a little larger than the words around it. */
export const EmojiInput = React.forwardRef<HTMLInputElement, React.InputHTMLAttributes<HTMLInputElement>>(
  function EmojiInput({ className, maxLength = 8, ...rest }, ref) {
    return <input {...rest} ref={ref} maxLength={maxLength} className={cx("pc-input pc-emojiinput", className)} />;
  });

/** A handle box: an @ that isn't typed, then the handle in mono. Locked, it reads as plain text in a box. */
export const HandleInput = React.forwardRef<HTMLInputElement, React.InputHTMLAttributes<HTMLInputElement>>(
  function HandleInput({ className, ...rest }, ref) {
    return (
      <span className={cx("pc-handle", rest.disabled && "pc-handle--locked", className)}>
        <span className="pc-handle__at" aria-hidden="true">@</span>
        <input {...rest} ref={ref} spellCheck={false} autoCapitalize="off" autoComplete="off" className="pc-handle__box" />
      </span>
    );
  });

export interface CheckItem {
  id: string;
  label: React.ReactNode;
  /** A quiet line under it: what it costs, what it asks first. */
  detail?: React.ReactNode;
  checked: boolean;
  /** In place of the box: a select or a switch that sets it more finely. */
  control?: React.ReactNode;
  disabled?: boolean;
}

export interface CheckListProps {
  label: string;
  items: CheckItem[];
  onChange: (id: string, checked: boolean) => void;
  /** Under the list, set in: a warning that goes with what's ticked. */
  children?: React.ReactNode;
}

/** A list of things to switch on, one row each: the box, the words, and a quiet line under them. A row can carry a select in place of the box. */
export function CheckList({ label, items, onChange, children }: CheckListProps) {
  return (
    <div className="pc-checklist" role="group" aria-label={label}>
      {items.map(it => it.control ? (
        <div key={it.id} className="pc-checklist__row pc-checklist__row--ctl">
          <span className="pc-checklist__words"><span className="pc-checklist__label">{it.label}</span>{it.detail && <span className="pc-checklist__detail">{it.detail}</span>}</span>
          {it.control}
        </div>
      ) : (
        <label key={it.id} className="pc-checklist__row">
          <input type="checkbox" className="pc-check" checked={it.checked} disabled={it.disabled} onChange={e => onChange(it.id, e.target.checked)} />
          <span className="pc-checklist__words"><span className="pc-checklist__label">{it.label}</span>{it.detail && <span className="pc-checklist__detail">{it.detail}</span>}</span>
        </label>
      ))}
      {children}
    </div>
  );
}

export interface NameGridRow {
  id: string;
  /** What it renames, on the left: Quartermaster, camp. */
  label: React.ReactNode;
  value: string;
  placeholder?: string;
  /** With it, an emoji box before the name. */
  emoji?: string;
  emojiPlaceholder?: string;
  maxLength?: number;
}

export interface NameGridProps {
  label: string;
  rows: NameGridRow[];
  onChange: (id: string, patch: { value?: string; emoji?: string }) => void;
  /** Two columns of rows where there's room: for short words. */
  columns?: 1 | 2;
}

/** Names for things, one row each: what it renames on the left, then an emoji and the new name. The old name shows as the box's placeholder. */
export function NameGrid({ label, rows, onChange, columns = 1 }: NameGridProps) {
  return (
    <div className={cx("pc-namegrid", columns === 2 && "pc-namegrid--2")} role="group" aria-label={label}>
      {rows.map(r => (
        <div key={r.id} className={cx("pc-namegrid__row", r.emoji !== undefined && "pc-namegrid__row--emoji")}>
          <span className="pc-namegrid__label">{r.label}</span>
          {r.emoji !== undefined && <EmojiInput aria-label={`Icon for ${typeof r.label === "string" ? r.label : r.id}`} value={r.emoji} placeholder={r.emojiPlaceholder} onChange={e => onChange(r.id, { emoji: e.target.value })} />}
          <Input aria-label={`Name for ${typeof r.label === "string" ? r.label : r.id}`} value={r.value} placeholder={r.placeholder} maxLength={r.maxLength ?? 24} onChange={e => onChange(r.id, { value: e.target.value })} />
        </div>
      ))}
    </div>
  );
}

export interface DraftTicket {
  title: string;
  criteria: string[];
  description?: React.ReactNode;
  keep: boolean;
}

export interface DraftListProps {
  drafts: DraftTicket[];
  onChange: (index: number, patch: Partial<DraftTicket>) => void;
}

/** Tickets drafted from a note or a plan, to keep or drop: a box, the title to reword, and a line that opens what done means. Dropped rows go quiet. */
export function DraftList({ drafts, onChange }: DraftListProps) {
  const [open, setOpen] = React.useState<number | null>(null);
  return (
    <ul className="pc-drafts">
      {drafts.map((d, i) => {
        const id = `pc-draft-${i}`;
        return (
          <li key={i} className={cx("pc-drafts__row", !d.keep && "pc-drafts__row--off")}>
            <input type="checkbox" className="pc-check" aria-label={`File “${d.title || "this one"}”`} checked={d.keep} onChange={e => onChange(i, { keep: e.target.checked })} />
            <div className="pc-drafts__main">
              <Input aria-label={`Title of ticket ${i + 1}`} value={d.title} maxLength={200} onChange={e => onChange(i, { title: e.target.value })} />
              <button type="button" className="pc-drafts__more" aria-expanded={open === i} aria-controls={id} onClick={() => setOpen(open === i ? null : i)}>
                <Icon name={open === i ? "chevron" : "chevronRight"} />
                {d.criteria.length ? `${d.criteria.length} ${d.criteria.length === 1 ? "criterion" : "criteria"}` : "No criteria"}{d.description ? " and a description" : ""}
              </button>
              {open === i && (
                <div className="pc-drafts__body" id={id}>
                  {d.criteria.length > 0 && <ul className="pc-crit">{d.criteria.map((c, j) => <li key={j}>{c}</li>)}</ul>}
                  {d.description && <div className="pc-drafts__desc">{d.description}</div>}
                </div>
              )}
            </div>
          </li>
        );
      })}
    </ul>
  );
}

/** A caution that goes with what's ticked above it: an amber edge and the shield, in plain words. */
export function WarnNote({ children }: { children: React.ReactNode }) {
  return <div className="pc-warnnote" role="note"><Icon name="shield" /><span>{children}</span></div>;
}

export interface ScribeNoteProps {
  /** writing: the Scribe is at it. waiting: it's queued. used: its draft is in the box. ready: it's done but you've edited, so it waits for Use. failed: why, and the first draft stands. */
  state: "writing" | "waiting" | "used" | "ready" | "failed";
  /** For ready: put the Scribe's draft in. */
  onUse?: () => void;
  /** For failed: why. */
  why?: React.ReactNode;
  /** App patch (parts-sync.ts). What the pack calls the Scribe: "Comms Officer". */
  who?: string;
  /** App patch (parts-sync.ts). The Scribe's drawing as the pack draws it, in place of the catalog's. */
  mark?: React.ReactNode;
}

/** A quiet line under a box the Scribe writes into (a commit message, a pull request): what it's doing, and Use when it's done but you've edited. */
export function ScribeNote({ state, onUse, why, who = "Scribe", mark }: ScribeNoteProps) {
  const words = state === "writing" ? `The ${who} is writing this from the diff and your skills. It changes when it's done, unless you've edited it.`
    : state === "waiting" ? `The ${who} is waiting its turn to write this. It changes when it's done, unless you've edited it.`
    : state === "used" ? `Written by the ${who} from the diff. Read it over.`
    : state === "ready" ? `The ${who}'s draft is ready. You've edited this one, so it wasn't swapped in.`
    : <>{why ?? `The ${who} couldn't write this just now.`} The first draft stands.</>;
  return (
    <p className={cx("pc-scribenote", (state === "writing" || state === "waiting") && "pc-scribenote--busy")} role="status">
      <Avatar crew="scribe" size={22} mark={mark} />
      <span>{words}{state === "ready" && onUse && <> <LinkButton inherit icon={false} onClick={onUse}>{`Use the ${who}'s draft`}</LinkButton></>}</span>
    </p>
  );
}

// ---------------------------------------------------------------------------
// PC-80 Dock: the foot of a conversation, floating over the thread
// ---------------------------------------------------------------------------

export interface DockProps {
  /** What waits over the message box, top to bottom: CutOff, WaitingList, a StatusLine, a GoalBar, a FindingsDock. */
  children?: React.ReactNode;
  /** The message box (a Composer, with a StatusStack over it). Drawn with the page colour fading in behind its lower half. */
  composer?: React.ReactNode;
  /** App patch (parts-sync.ts). The box is put away, and what's in it stays mounted. */
  boxHidden?: boolean;
  className?: string;
}

/** The pieces at the foot of a conversation, floating over the thread so it scrolls on underneath. Put it last in a `pc-dock-pane` whose thread has `pc-dock-feed`: it keeps the pane's --dock-h at its own height, so the thread's last lines can be scrolled clear of it. */
export function Dock({ children, composer, boxHidden, className }: DockProps) {
  const box = React.useRef<HTMLDivElement>(null);
  React.useLayoutEffect(() => {
    const el = box.current, pane = el?.parentElement;
    if (!el || !pane) return;
    const measure = () => {
      const feed = pane.querySelector<HTMLElement>(".pc-dock-feed");
      const atEnd = !!feed && feed.scrollHeight - feed.scrollTop - feed.clientHeight < 160;
      pane.style.setProperty("--dock-h", `${el.offsetHeight}px`);
      if (feed && atEnd) feed.scrollTop = feed.scrollHeight;
    };
    measure();
    const watch = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(measure);
    watch?.observe(el);
    return () => { watch?.disconnect(); pane.style.removeProperty("--dock-h"); };
  }, []);
  return (
    <div className={cx("pc-dock", className)} ref={box}>
      {children}
      {composer && <div className="pc-dock__box" hidden={boxHidden}>{composer}</div>}
    </div>
  );
}

// ---------------------------------------------------------------------------
// PC-81 Goal bar
// ---------------------------------------------------------------------------

/** How a conversation's goal stands. */
export type GoalStatus = "active" | "done" | "blocked" | "stopped";

export interface GoalBarProps {
  /** The goal, as it was set with /goal. */
  goal: React.ReactNode;
  status?: GoalStatus;
  /** The round the crew is on, and the most it may take. */
  rounds?: number;
  maxRounds?: number;
  /** The camp is paused, so the next round is held. */
  paused?: boolean;
  /** What the judge last said, on a second line. */
  reason?: React.ReactNode;
  /** Words in place of the standing worked out from status and rounds. */
  standing?: React.ReactNode;
  /** Shown once the goal has ended: take it up again, rounds counted from the start. */
  onResume?: () => void;
  onClear?: () => void;
  busy?: boolean;
}

function goalStanding(status: GoalStatus, rounds: number, maxRounds: number, paused?: boolean): string {
  if (status === "done") return "Reached";
  if (status === "blocked") return "Needs you";
  if (status === "stopped") return "Stopped";
  if (paused) return `Held while paused · round ${rounds} of ${maxRounds}`;
  return rounds ? `Round ${rounds} of ${maxRounds}` : `Working · up to ${maxRounds} more ${maxRounds === 1 ? "round" : "rounds"}`;
}

/** The goal's own mark, two rings of a target with an arrow out of the centre, drawn like the app's icons (24 grid, 1.8 stroke) in place of the app's emoji. */
function GoalMark() {
  return (
    <svg className="pc-icon pc-goal__mark" viewBox="0 0 24 24" aria-hidden="true">
      <path d="M19.6 10.2A7.8 7.8 0 1 1 13.8 4.4M15.6 11.4A3.6 3.6 0 1 1 12.6 8.4M12 12l7-7M16 5h3v3" />
    </svg>
  );
}

/** The goal set on a conversation, over the message box: what it is, the round the crew is on, what the judge last said, and Resume or Clear. Green edge when reached, red when blocked or stopped. */
export function GoalBar({ goal, status = "active", rounds = 0, maxRounds = 0, paused, reason, standing, onResume, onClear, busy }: GoalBarProps) {
  const active = status === "active";
  return (
    <div className="pc-goal" data-status={status} role="status" aria-label="This conversation's goal">
      <div className="pc-goal__line">
        <span className="pc-goal__what"><b><GoalMark />Goal</b> {goal}</span>
        <span className="pc-goal__standing">{standing ?? goalStanding(status, rounds, maxRounds, paused)}</span>
        {active && maxRounds > 0 && <progress className="pc-goal__rounds" max={maxRounds} value={rounds} aria-label={`Round ${rounds} of ${maxRounds}`} />}
        {!active && onResume && <Button small disabled={busy} title="Take it up again, with the rounds counted from the start" onClick={onResume}>Resume</Button>}
        {onClear && <Button small disabled={busy} title={active ? "Stop working towards it: a run that's going finishes, and nothing follows" : "Take the goal off this conversation"} onClick={onClear}>Clear</Button>}
      </div>
      {reason && <div className="pc-goal__reason">{reason}</div>}
    </div>
  );
}

// ---------------------------------------------------------------------------
// PC-82 Status stack
// ---------------------------------------------------------------------------

export interface StackQuest {
  /** Draws the crew member's line mark in their colour. */
  crew?: Crew;
  /** An emoji or mark to show instead, for a member with no drawing. */
  emoji?: React.ReactNode;
  who: React.ReactNode;
  /** What they last said, or what they were sent with. */
  line: React.ReactNode;
  /** The quest waits on the person. */
  waiting?: boolean;
}

export interface StackQueued {
  /** What the queued message says. */
  text: string;
  /** Why it's held instead of going: the work it waited on didn't finish cleanly. */
  held?: React.ReactNode;
  /** A queued request with no text of its own (a ticket, a job) can't be edited or steered. */
  fixed?: boolean;
  /** App patch (parts-sync.ts). Its own id: the row (and an open editor) stays with its message as the queue moves. */
  id?: string;
  /** App patch (parts-sync.ts). Something is being done with it now: its buttons wait. */
  busy?: boolean;
  /** App patch (parts-sync.ts). Why the last press didn't work, under the row. */
  error?: React.ReactNode;
}

export interface StatusStackProps {
  /** The working run's plan. */
  steps?: Array<{ text: React.ReactNode; state: StepState }>;
  /** Quests out on the run. */
  quests?: StackQuest[];
  /** Messages queued behind the run, in the order they go. */
  queued?: StackQueued[];
  /** A run is working, so a queued message can be steered in now. */
  live?: boolean;
  /** App patch (parts-sync.ts): answering false (or a promise of it) says the change wasn't kept, and the editor stays open. */
  onEdit?: (index: number, text: string) => void | boolean | Promise<void | boolean>;
  /** App patch (parts-sync.ts). The editor was left without saving. */
  onCancel?: (index: number) => void;
  /** App patch (parts-sync.ts). The pack's words: { crew: "staff", expedition: "assignment", quest: "story", quests: "stories" }. */
  words?: PackWords;
  onSteer?: (index: number) => void;
  onRemove?: (index: number) => void;
  /** Send a held message without waiting any longer. */
  onRelease?: (index: number) => void;
  /** Folded to its one header line at first. */
  defaultFolded?: boolean;
  onFold?: (folded: boolean) => void;
}

function StackQueuedRow({ q, n, live, onEdit, onSteer, onRemove, onRelease, onCancel, pw }: {
  q: StackQueued; n: number; live?: boolean; onEdit?: (t: string) => void | boolean | Promise<void | boolean>; onSteer?: () => void; onRemove?: () => void; onRelease?: () => void;
  onCancel?: () => void; pw: ReturnType<typeof packWords>;
}) {
  const [editing, setEditing] = React.useState<string | null>(null);
  // App patch (parts-sync.ts): a save that answers false wasn't kept, so the editor stays open; a busy row waits.
  const save = async () => { if (editing === null || !editing.trim() || q.busy) return; if ((await onEdit?.(editing)) !== false) setEditing(null); };
  const cancel = () => { setEditing(null); onCancel?.(); };
  const onKey = (ev: React.KeyboardEvent) => {
    if (ev.key === "Escape") { ev.preventDefault(); ev.stopPropagation(); cancel(); }
    if (ev.key === "Enter" && (ev.metaKey || ev.ctrlKey)) { ev.preventDefault(); void save(); }
  };
  return (
    <li className={cx("pc-status-stack__queued", q.held != null && "pc-status-stack__queued--held")}>
      <span className="pc-status-stack__n" aria-hidden="true">{n}</span>
      {editing !== null ? (
        <span className="pc-status-stack__edit">
          <textarea autoFocus aria-label="Change the queued message" value={editing} rows={Math.min(6, Math.max(2, editing.split("\n").length))}
            onChange={ev => setEditing(ev.target.value)} onKeyDown={onKey} />
          <span className="pc-status-stack__actions">
            <Button small variant="primary" disabled={q.busy || !editing.trim()} onClick={() => void save()} title="Keep the change (⌘Enter)">Save</Button>
            <Button small disabled={q.busy} onClick={cancel} title="Leave it as it was (Esc)">Cancel</Button>
          </span>
        </span>
      ) : (
        <>
          <span className="pc-status-stack__said">
            <span>{q.text}</span>
            {q.held != null && <small>{q.held}</small>}
          </span>
          <span className="pc-status-stack__actions">
            {q.held != null && onRelease && <Button small disabled={q.busy} onClick={onRelease} title="Send it without waiting any longer">Send it anyway</Button>}
            {!q.fixed && onEdit && <Button small disabled={q.busy} onClick={() => setEditing(q.text)} title="Change what it says before it goes">Edit</Button>}
            {live && !q.fixed && onSteer && <Button small disabled={q.busy} onClick={onSteer} title={`Say it to the ${pw.crew} now: they read it on their next step, without waiting for the ${pw.expedition} to finish`}>Steer now</Button>}
            {onRemove && <Button small disabled={q.busy} onClick={onRemove} title="Take it off the queue: it won't be sent" aria-label={`Take off queued message ${n}`}>Remove</Button>}
          </span>
        </>
      )}
      {q.error != null && q.error !== "" && <div className="pc-form-error" role="alert">{q.error}</div>}
    </li>
  );
}

/** A plan step's state as a 14px line drawing, the same marks the log's rows use: an empty ring to do, a ring with a dot out, a tick done, a cross failed, a dash cut short. */
function StepGlyph({ state }: { state: StepState }) {
  const path = state === "done" ? ROW_PATH.done : state === "failed" ? ROW_PATH.failed : state === "stopped" ? ROW_PATH.stopped : undefined;
  return (
    <svg width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {(state === "todo" || state === "out") && <circle cx="7" cy="7" r="4.5" />}
      {state === "out" && <circle cx="7" cy="7" r="1.5" fill="currentColor" />}
      {path && <path d={path} />}
    </svg>
  );
}

/** What's going on in a conversation, in one card over the message box: the working run's plan, the quests out on it and the messages queued behind it. Folds to its header line. Nothing when there's nothing to show. */
export function StatusStack({ steps = [], quests = [], queued = [], live, onEdit, onSteer, onRemove, onRelease, onCancel, defaultFolded = false, onFold, words }: StatusStackProps) {
  const pw = packWords(words);
  const [folded, setFolded] = React.useState(defaultFolded);
  const id = React.useId();
  if (!steps.length && !quests.length && !queued.length) return null;
  const done = steps.filter(s => s.state === "done").length;
  const summary = [
    steps.length ? `Plan: ${done} of ${steps.length} done` : "",
    quests.length ? `${quests.length} ${quests.length === 1 ? pw.quest : pw.quests} out` : "",
    queued.length ? `${queued.length} queued` : "",
  ].filter(Boolean).join(" · ");
  const fold = (f: boolean) => { setFolded(f); onFold?.(f); };
  return (
    <section className="pc-status-stack" aria-label="What's going on here">
      <button type="button" className="pc-status-stack__head" aria-expanded={!folded} aria-controls={id} onClick={() => fold(!folded)}
        title={folded ? "Show what's going on" : "Fold it to this line"}>
        <Icon name="layers" /><span>{summary}</span><Icon name={folded ? "chevronUp" : "chevron"} />
      </button>
      {!folded && (
        <div className="pc-status-stack__body" id={id}>
          {steps.length > 0 && (
            <ol className="pc-status-stack__plan" aria-label="Plan">
              {steps.map((s, i) => (
                <li key={i} className="pc-status-stack__step" data-state={s.state} title={STEP_SAYS[s.state]}>
                  <span className="pc-status-stack__mark" role="img" aria-label={STEP_SAYS[s.state]}><StepGlyph state={s.state} /></span><span>{s.text}</span>
                </li>
              ))}
            </ol>
          )}
          {quests.length > 0 && (
            <ul className="pc-status-stack__quests" aria-label={`${pw.quests[0].toUpperCase()}${pw.quests.slice(1)} out`}>
              {quests.map((q, i) => (
                <li key={i}>{q.crew && CREW_MARKS[q.crew]
                  ? <svg className="pc-status-stack__crew" data-crew={q.crew} viewBox="0 0 24 24" aria-hidden="true" focusable="false">{CREW_MARKS[q.crew]}</svg>
                  : q.emoji != null && <span aria-hidden="true">{q.emoji}</span>}<b>{q.who}</b><span className="pc-status-stack__line">{q.line}</span>{q.waiting && <small>waiting on you</small>}</li>
              ))}
            </ul>
          )}
          {queued.length > 0 && (
            <ul className="pc-status-stack__queue" aria-label="Queued">
              {queued.map((q, i) => (
                <StackQueuedRow key={q.id ?? i} q={q} n={i + 1} live={live} pw={pw} onCancel={onCancel && (() => onCancel(i))}
                  onEdit={onEdit && (t => onEdit(i, t))} onSteer={onSteer && (() => onSteer(i))}
                  onRemove={onRemove && (() => onRemove(i))} onRelease={onRelease && (() => onRelease(i))} />
              ))}
            </ul>
          )}
        </div>
      )}
    </section>
  );
}

// ---------------------------------------------------------------------------
// PC-83 Findings dock
// ---------------------------------------------------------------------------

/** How much a review finding matters. */
export type FindingSeverity = "blocker" | "should" | "nit";

export interface Finding {
  id: string;
  severity: FindingSeverity;
  title: React.ReactNode;
  /** The finding's detail, on hover. */
  detail?: string;
  /** What's become of it ("sent", "with Artificer", "fixed", "stopped"), or nothing while it waits on the person. */
  taken?: React.ReactNode;
  fixed?: boolean;
}

export interface FindingsGroup {
  id: string;
  /** Who reviewed. */
  who: React.ReactNode;
  emoji?: React.ReactNode;
  findings: Finding[];
}

export interface FindingsDockProps {
  /** One group per review, in the order the reviews came. */
  groups: FindingsGroup[];
  /** Who a fix request goes to. Default "the crew". */
  to?: string;
  onSend?: (ids: string[]) => void;
  onDismiss?: (ids: string[]) => void;
  /** Shows Post on PR: the work is in a repository. */
  onPost?: (ids: string[]) => void;
  onClear?: (ids: string[]) => void;
  /** A line after the buttons, say what the last press came to. */
  hint?: React.ReactNode;
  defaultFolded?: boolean;
  /** App patch (parts-sync.ts). */
  onFold?: (folded: boolean) => void;
  /** App patch (parts-sync.ts). The ticked findings are on their way: Send waits. */
  sending?: boolean;
  /** App patch (parts-sync.ts). A box was ticked or unticked. */
  onTick?: (id: string, ticked: boolean) => void;
  /** App patch (parts-sync.ts). The pack's words, for who a request goes to when `to` is left out: { crew: "staff" }. */
  words?: PackWords;
}

const FINDING_LABEL: Record<FindingSeverity, string> = { blocker: "Must fix", should: "Should fix", nit: "Small" };
const FINDING_ORDER: Record<FindingSeverity, number> = { blocker: 0, should: 1, nit: 2 };

/** Every review finding the person hasn't dealt with, kept over the message box: grouped by review, must fix first. Tick the ones to fix and send them, untick the ones to drop and dismiss them. Folds to its header line. */
export function FindingsDock({ groups, to: toWhom, onSend, onDismiss, onPost, onClear, hint, defaultFolded = false, onFold, sending, onTick, words }: FindingsDockProps) {
  const to = toWhom ?? `the ${packWords(words).crew}`;
  const [folded, setFolded] = React.useState(defaultFolded);
  const [ticks, setTicks] = React.useState<Record<string, boolean>>({});
  const [said, setSaid] = React.useState<React.ReactNode>(null);
  const id = React.useId();
  const sorted = groups.map(g => ({ ...g, findings: [...g.findings].sort((a, b) => FINDING_ORDER[a.severity] - FINDING_ORDER[b.severity]) })).filter(g => g.findings.length);
  if (!sorted.length) return null;
  const rows = sorted.flatMap(g => g.findings);
  const ticked = (f: Finding) => ticks[f.id] ?? f.severity !== "nit";
  const open = rows.filter(f => f.taken == null);
  const chosen = open.filter(ticked);
  const unticked = open.filter(f => !ticked(f));
  const blockers = open.filter(f => f.severity === "blocker").length;
  const shoulds = open.filter(f => f.severity === "should").length;
  const fixed = rows.filter(f => f.fixed);
  const going = rows.filter(f => f.taken != null && !f.fixed && f.taken !== "stopped").length;
  const title = open.length ? `${open.length} open ${open.length === 1 ? "finding" : "findings"}`
    : going ? `${going} being fixed` : fixed.length ? `${fixed.length} fixed` : `${rows.length} stopped`;
  const send = () => { if (!chosen.length) return setSaid("Tick the findings you want fixed first."); onSend?.(chosen.map(f => f.id)); setSaid(null); };
  const dismiss = () => { if (!unticked.length) return setSaid("Untick the findings you disagree with, then dismiss them."); onDismiss?.(unticked.map(f => f.id)); setSaid(null); };
  const post = () => { if (!chosen.length) return setSaid("Tick the findings to post first."); onPost?.(chosen.map(f => f.id)); setSaid(null); };
  const line = said ?? hint;
  return (
    <section className="pc-findings" aria-label="Open review findings">
      <button type="button" className="pc-findings__head" aria-expanded={!folded} aria-controls={id} onClick={() => { setFolded(!folded); onFold?.(!folded); }} title={folded ? "Show the findings" : "Fold them to this line"}>
        <Icon name="checklist" />
        <b>{title}</b>
        {blockers > 0 && <Pill tone="bad">{blockers} must fix</Pill>}
        {shoulds > 0 && <Pill tone="live">{shoulds} should fix</Pill>}
        {going > 0 && open.length > 0 && <Pill>{going} being fixed</Pill>}
        {fixed.length > 0 && (open.length > 0 || going > 0) && <Pill tone="done">{fixed.length} fixed</Pill>}
        <span className="pc-findings__from">{sorted.length === 1 ? sorted[0].who : `${sorted.length} reviews`}</span>
        <Icon name={folded ? "chevronUp" : "chevron"} />
      </button>
      {!folded && (
        <div className="pc-findings__body" id={id}>
          {sorted.map(g => (
            <div key={g.id} className="pc-findings__group" role="group" aria-label={typeof g.who === "string" ? `${g.who}'s review` : "A review's findings"}>
              {sorted.length > 1 && <div className="pc-findings__who">{g.emoji != null && <span aria-hidden="true">{g.emoji}</span>} {g.who}</div>}
              <ul>
                {g.findings.map(f => (
                  <li key={f.id}>
                    <label className={cx("pc-findings__row", f.taken != null && "pc-findings__row--sent", f.fixed && "pc-findings__row--fixed")} title={f.detail}>
                      <input type="checkbox" className="pc-check" checked={!!f.fixed || (f.taken == null && ticked(f))} disabled={f.taken != null}
                        aria-label={typeof f.title === "string" ? `${f.fixed ? "Fixed" : "Include"}: ${f.title}` : undefined}
                        onChange={ev => { setSaid(null); setTicks(t => ({ ...t, [f.id]: ev.target.checked })); onTick?.(f.id, ev.target.checked); }} />
                      <Pill tone={f.severity === "blocker" ? "bad" : f.severity === "should" ? "live" : "plain"}>{FINDING_LABEL[f.severity]}</Pill>
                      <span className="pc-findings__title">{f.title}</span>
                      {f.taken != null && <Pill tone={f.fixed ? "done" : "plain"}>{f.taken}</Pill>}
                    </label>
                  </li>
                ))}
              </ul>
            </div>
          ))}
          {(open.length > 0 || fixed.length > 0) && (
            <div className="pc-findings__foot">
              {open.length > 0 && <>
                <Button small variant="primary" onClick={send} disabled={sending} title="Send the ticked findings to be fixed: to whoever is working now, else as a reply">
                  {chosen.length ? `Send ${chosen.length} to ${to}` : `Send to ${to}`}
                </Button>
                <Button small onClick={dismiss} title="Take the unticked findings off this list. They stay in the review in the conversation.">
                  {unticked.length ? `Dismiss ${unticked.length} unticked` : "Dismiss"}
                </Button>
                {onPost && <Button small onClick={post} title="Put a request in the message box to post the ticked findings on the pull request as you">Post on PR</Button>}
              </>}
              {fixed.length > 0 && onClear && <Button small onClick={() => onClear(fixed.map(f => f.id))} title="Take the fixed findings off this list. They stay in the review in the conversation.">Clear {fixed.length} fixed</Button>}
              {line != null && <span className="pc-findings__hint" role="status">{line}</span>}
            </div>
          )}
        </div>
      )}
    </section>
  );
}

// ---------------------------------------------------------------------------
// PC-84 Waiting row
// ---------------------------------------------------------------------------

export interface WaitingRowProps {
  /** The request, in a few words. With onOpen it's a link to it. */
  title: React.ReactNode;
  /** What it waits on, or why it's held. */
  note: React.ReactNode;
  /** It was held: the work it waited on didn't finish cleanly. A 2px red edge. */
  held?: boolean;
  onOpen?: () => void;
  /** Small Buttons: Start now (primary) and Take it off, or Open the inbox. */
  actions?: React.ReactNode;
  /** App patch (parts-sync.ts): the line icon in place of the clock, for a row that isn't waiting: a suggestion. */
  icon?: IconName;
}

/** A request that hasn't started, waiting for other work to finish: a clock, the request, what it waits on, and what to do about it. */
export function WaitingRow({ title, note, held, onOpen, actions, icon = "clock" }: WaitingRowProps) {
  return (
    <div className={cx("pc-waiting", held && "pc-waiting--held")}>
      <Icon name={icon} />
      <span className="pc-waiting__what">
        {onOpen ? <LinkButton inherit title="Open it" onClick={onOpen}>{title}</LinkButton> : <span>{title}</span>}
        <small>{note}</small>
      </span>
      {actions}
    </div>
  );
}

/** The column of WaitingRows over the message box, set in from the pane's edges. */
export function WaitingList({ children, label = "Waiting to start" }: { children: React.ReactNode; label?: string }) {
  return <div className="pc-waiting-list" role="group" aria-label={label}>{children}</div>;
}

// ---------------------------------------------------------------------------
// PC-85 Cut off
// ---------------------------------------------------------------------------

export interface CutOffItem {
  id: string;
  /** The run's task; "Expedition cut off" when it has none. */
  task?: React.ReactNode;
  /** Cut off again within minutes of being picked up, so it's left for the person: drawn held. */
  again?: boolean;
}

export interface CutOffProps {
  items: CutOffItem[];
  /** Carry on from what it had done. */
  onPickUp: (id: string) => void;
  /** Leave it as it is: Resume stays in its conversation. */
  onLeave: (id: string) => void;
  /** The id of the run whose buttons are busy. */
  busy?: string;
  /** A line under the rows when the last press failed. */
  error?: React.ReactNode;
  /** App patch (parts-sync.ts). The pack's words: { expedition: "assignment", camp: "newsroom" }. */
  words?: PackWords;
}

/** Runs a restart cut off that wait on the person, one row each over the message box: pick it up from what it had done, or leave it. */
export function CutOff({ items, onPickUp, onLeave, busy, error, words }: CutOffProps) {
  const pw = packWords(words);
  if (!items.length) return null;
  return (
    <WaitingList label="Cut off by a restart">
      {items.map(c => (
        <WaitingRow key={c.id} held={c.again} title={c.task ?? `${pw.expedition[0].toUpperCase()}${pw.expedition.slice(1)} cut off`}
          note={c.again
            ? `Cut off again within minutes of being picked up, so it's left for you. Pick it up when whatever keeps restarting the ${pw.camp} is sorted out.`
            : `The ${pw.camp} was restarted while this was running. It can carry on from what it had done.`}
          actions={<>
            <Button small variant="primary" disabled={busy === c.id} title="Carry on from what it had done, without redoing finished work" onClick={() => onPickUp(c.id)}>Pick it up</Button>
            <Button small disabled={busy === c.id} title="Leave it as it is: Resume stays in its conversation" onClick={() => onLeave(c.id)}>Leave it</Button>
          </>} />
      ))}
      {error && <div className="pc-form-error" role="alert">{error}</div>}
    </WaitingList>
  );
}

// ---------------------------------------------------------------------------
// PC-86 Next step
// ---------------------------------------------------------------------------

/** Where a conversation's branch stands. */
export type WorkStage = "working" | "failed" | "changes" | "committed" | "unpushed" | "feedback" | "open" | "merged" | "closed" | "clean";

const WORK_STEPS = ["Work", "Commit", "Pull request", "Review", "Merged"] as const;
const WORK_AT: Record<WorkStage, number> = { working: 0, failed: 0, clean: 0, changes: 1, committed: 2, unpushed: 3, open: 3, feedback: 3, closed: 3, merged: 4 };

export interface NextStepAction {
  label: React.ReactNode;
  onClick: () => void;
  /** What it does, on hover. */
  hint?: string;
}

export interface NextStepProps {
  stage: WorkStage;
  /** Where it stands, in one sentence: "3 uncommitted files." */
  says: React.ReactNode;
  /** The repository, named when the work spans several. */
  repo?: React.ReactNode;
  branch?: string;
  /** The pull request's address: an Open it link. */
  prUrl?: string;
  /** The one main button: Commit…, Pull request…, Push, Bring in feedback, Resume or Remove the worktree. */
  next?: NextStepAction;
  /** The other steps, behind More. */
  more?: NextStepAction[];
  /** How many more repositories have their own stage, and the way to them. */
  others?: { count: number; onShow: () => void };
  /** One repository's row in Files: no stages and no branch. */
  compact?: boolean;
  busy?: boolean;
  /** App patch (parts-sync.ts). The strip's name. Default "Where this work stands". */
  label?: string;
  /** App patch (parts-sync.ts). False: no stages, for work with no branch of its own. Default true. */
  stages?: boolean;
  /** App patch (parts-sync.ts). The folder the branch is checked out in, on hover over it. */
  path?: string;
}

/** The strip under a conversation's title: the stages its branch goes through, where it is now, and the one thing to do next, with the rest behind More. */
export function NextStep({ stage, says, repo, branch, prUrl, next, more = [], others, compact, busy, label, stages = true, path }: NextStepProps) {
  const [open, setOpen] = React.useState(false);
  const wrap = React.useRef<HTMLSpanElement>(null);
  React.useEffect(() => {
    if (!open) return;
    const away = (ev: MouseEvent) => { if (!wrap.current?.contains(ev.target as Node)) setOpen(false); };
    const esc = (ev: KeyboardEvent) => { if (ev.key === "Escape") setOpen(false); };
    document.addEventListener("mousedown", away);
    document.addEventListener("keydown", esc);
    return () => { document.removeEventListener("mousedown", away); document.removeEventListener("keydown", esc); };
  }, [open]);
  const at = WORK_AT[stage];
  return (
    <div className={cx("pc-next", compact && "pc-next--compact")} data-stage={stage} role="group" aria-label={label ?? "Where this work stands"}>
      {!compact && stages && (
        <ol className="pc-next__steps" aria-label="Stages">
          {WORK_STEPS.map((s, i) => <li key={s} className={cx(i < at && "pc-next__done", i === at && "pc-next__now")} aria-current={i === at ? "step" : undefined}>{s}</li>)}
        </ol>
      )}
      <span className="pc-next__says">
        {repo && !compact && <strong className="pc-next__repo">{repo}</strong>}
        <span role="status">{says}</span>
        {branch && !compact && <code title={path}><Icon name="branch" /> {branch}</code>}
        {prUrl && <a href={prUrl} target="_blank" rel="noopener noreferrer" title="Open the pull request"><Icon name="link" />{compact ? "" : "Open it"}</a>}
        {others && others.count > 0 && (
          <LinkButton inherit title="Each repository's own stage and next step are on its row in Files" onClick={others.onShow}>
            +{others.count} more {others.count === 1 ? "repo" : "repos"}
          </LinkButton>
        )}
      </span>
      <span className="pc-next__actions">
        {next && <Button small variant="primary" disabled={busy} title={next.hint} onClick={next.onClick}>{busy ? "Working…" : next.label}</Button>}
        {more.length > 0 && (
          <span className="pc-next__more" ref={wrap}>
            <Button small aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(o => !o)}>More</Button>
            {open && (
              <span className="pc-next__menu" role="menu" aria-label="Other steps">
                {more.map((a, i) => (
                  <button key={i} type="button" role="menuitem" className="pc-next__item" title={a.hint} onClick={() => { setOpen(false); a.onClick(); }}><span>{a.label}</span></button>
                ))}
              </span>
            )}
          </span>
        )}
      </span>
    </div>
  );
}

// ---------------------------------------------------------------------------
// PC-87 Ask card: an approval
// ---------------------------------------------------------------------------

/** What an approval is for. */
export type AskKind = "plan" | "shell" | "tool" | "browser" | "job" | "question" | "post" | "describe";

const ASK_NOTE: Record<AskKind, string> = {
  plan: "Nothing starts until you approve.",
  shell: "This runs on your machine.",
  job: "It runs on schedule while HQ is open.",
  tool: "", // App patch (parts-sync.ts): AskCard says it, with the pack's word for the camp
  browser: "This is a site on the web, not one on your machine. You can watch it in the browser, and take over there.",
  question: "The Quartermaster is waiting for your answer before planning.",
  describe: "This replaces the pull request's description on GitHub, under your name, with exactly what's written here. Nothing else about the pull request changes.",
  post: "This goes on GitHub under your name, exactly as written here, where everyone on the pull request can read it. It is a comment only: it doesn't approve or block.",
};
const ASK_YES: Partial<Record<AskKind, string>> = { plan: "Approve and start", shell: "Run command", job: "Schedule it", tool: "Allow", browser: "Allow on this site", describe: "Update as me", post: "Post as me" };

/** The answers an AskCard sends through onAnswer, the app's string protocol: "" approve and start (or, on a question, skip), "later" approve and start later, "y" allow, "n" decline, "always" allow this exact command, "like:<pattern>" allow commands like it, or the person's own words. */
export type AskAnswer = string;

/** The same answers as onAnswer, with the action kept apart from the words. Prefer onDecide in new code; use askAnswerOf at the boundary to the app's string protocol. */
export type AskDecision =
  | { action: "approve" }
  | { action: "approveLater" }
  | { action: "decline" }
  | { action: "alwaysThis" }
  | { action: "alwaysLike"; pattern: string }
  | { action: "requestChanges"; text: string }
  | { action: "answer"; text: string }
  | { action: "skip" };

/** Turns a decision into the app's string protocol for onAnswer. Approve is "" on a plan and "y" on everything else. */
export function askAnswerOf(d: AskDecision, kind: AskKind = "plan"): AskAnswer {
  switch (d.action) {
    case "approve": return kind === "plan" ? "" : "y";
    case "skip": return "";
    case "approveLater": return "later";
    case "decline": return "n";
    case "alwaysThis": return "always";
    case "alwaysLike": return "like:" + d.pattern;
    case "requestChanges": case "answer": return d.text;
  }
}

/** Words that the string protocol reads as an answer of their own, so they can't be sent as a request for changes. */
const ASK_RESERVED = /^(y|n|yes|no|later|always|like:.*|(y|later)\+replace)$/i; // App patch (parts-sync.ts): and the two that replace a waiting plan

export interface AskCardProps {
  kind: AskKind;
  /** What is asked, in one line: "Run a command in links/the-outpost". */
  title: React.ReactNode;
  /** The plan, command, call or text exactly as it would run or post. A plan's numbered lines are drawn as rows. */
  body: string;
  /** "In plain words": label and value pairs a small model wrote about a command or call. */
  plain?: Array<[string, React.ReactNode]>;
  /** The line under the body. Default: the kind's own note. */
  note?: React.ReactNode;
  /** The approve button's words, where the kind's own don't say what a yes does: "Create as me" on a new ticket. Default: the kind's own ("Post as me"). */
  approveLabel?: string;
  /** A pattern for "Always allow commands like this", where one fits. */
  like?: string;
  /** Answered: the card goes quiet and says how it ended. */
  outcome?: React.ReactNode;
  /** A plan approved to start later: it still waits on the person, with Start plan. */
  held?: boolean;
  /** The answer in the app's string protocol. Called with onDecide when both are given. */
  onAnswer?: (answer: AskAnswer) => void;
  /** The answer as an action and its words. */
  onDecide?: (decision: AskDecision) => void;
  onStart?: () => void;
  /** Shows Turn into tickets under a plan. */
  onTickets?: () => void;
  sending?: boolean;
  /** App patch (parts-sync.ts). The pack's words: { camp: "ship" }. */
  words?: PackWords;
  /** App patch (parts-sync.ts). The card's id, so a notification or a link can scroll to it. */
  id?: string;
  /** App patch (parts-sync.ts). Asked in place of the buttons before the answer goes: a sentence, and its own Buttons. */
  question?: { text: React.ReactNode; actions: React.ReactNode };
  /** App patch (parts-sync.ts). The plan is drawn elsewhere (the log under the card): its wording folds behind "The plan as it was written". */
  written?: boolean;
  /** App patch (parts-sync.ts). An answered command as a record: one line (how it ended, and the command's first line) that opens to the whole card. */
  folded?: boolean;
}

function planRowsOf(body: string): { before: string; rows: Array<{ n: string; text: string; more: string[] }>; after: string } | null {
  const before: string[] = [], after: string[] = [], rows: Array<{ n: string; text: string; more: string[] }> = [];
  let gap = false;
  for (const line of body.split("\n")) {
    const numbered = line.match(/^\s*(\d+)[.)]\s+(.*\S)\s*$/);
    if (numbered) { rows.push({ n: numbered[1], text: numbered[2], more: [] }); gap = false; after.length = 0; continue; }
    if (!line.trim()) { gap = true; continue; }
    if (!rows.length) before.push(line.trim());
    else if (after.length || (gap && !/^\s/.test(line))) after.push(line.trim());
    else rows[rows.length - 1].more.push(line.trim());
  }
  return rows.length ? { before: before.join("\n"), rows, after: after.join("\n") } : null;
}

function AskPlanRows({ body }: { body: string }) {
  const plan = planRowsOf(body);
  if (!plan) return <div className="pc-ask__body">{body}</div>;
  return (
    <div className="pc-ask__plan">
      {plan.before && <p className="pc-ask__plan-note">{plan.before}</p>}
      <ol>
        {plan.rows.map((r, i) => (
          <li key={i} className="pc-ask__plan-row">
            <span className="pc-ask__plan-n" aria-hidden="true">{r.n}</span>
            <span className="pc-ask__plan-text">{r.text}{r.more.length > 0 && <span className="pc-ask__plan-more">{r.more.join("\n")}</span>}</span>
          </li>
        ))}
      </ol>
      {plan.after && <p className="pc-ask__plan-note">{plan.after}</p>}
    </div>
  );
}

/** App patch (parts-sync.ts). The command or call an approval is for. A long one shows its first 300px (--ask-clip), with a button under it that says how long it is and shows the rest, or puts it away again. */
function AskCommand({ body, noun }: { body: string; noun: string }) {
  const [all, setAll] = React.useState(false);
  const [long, setLong] = React.useState(false);
  const wrap = React.useRef<HTMLDivElement>(null);
  const box = React.useRef<HTMLDivElement>(null);
  const id = React.useId();
  // Measured, not counted: one line can wrap to twenty. Again when its width changes, or a fold it's in opens. Shown whole, it stays long, so it can be put away.
  React.useLayoutEffect(() => {
    const el = box.current;
    if (!el || all) return;
    const measure = () => setLong(el.scrollHeight > el.clientHeight + 1);
    measure();
    const watch = typeof ResizeObserver === "function" ? new ResizeObserver(measure) : null;
    watch?.observe(el);
    return () => watch?.disconnect();
  }, [body, all]);
  // Put away from its far end, its start would be left above the window: it comes back into view.
  const flip = () => { setAll(!all); if (all) requestAnimationFrame(() => wrap.current?.scrollIntoView?.({ block: "nearest" })); };
  const lines = body.trimEnd().split("\n").length;
  return (
    <div className="pc-ask__cmd" ref={wrap} data-clipped={(long && !all) || undefined}>
      <div className={cx("pc-ask__body pc-ask__body--cmd", !all && "pc-ask__body--clip")} id={id} ref={box}>{body}</div>
      {long && (
        <button type="button" className="pc-more__btn" aria-expanded={all} aria-controls={id} onClick={flip}>
          {all ? "Show less" : `Show the whole ${noun}${lines > 1 ? ` (${lines} lines)` : ""}`}<Icon name={all ? "chevronUp" : "chevron"} />
        </button>
      )}
    </div>
  );
}

/** An approval card: a plan, a shell command, a connector call, a question, or a review, a pull request description or a ticket to put up as the person. A 2px accent edge on the accent tint, lifted, until it's answered; then a quiet record. */
export function AskCard({ kind, title, body, plain, note, approveLabel, like, outcome, held, onAnswer, onDecide, onStart, onTickets, sending, words, id, question, written, folded }: AskCardProps) {
  const pw = packWords(words);
  const [draft, setDraft] = React.useState("");
  const [pattern, setPattern] = React.useState<string | null>(null);
  const [problem, setProblem] = React.useState<string | null>(null);
  const resolved = outcome != null;
  const typed = draft.trim();
  const hintId = React.useId();
  const decide = (d: AskDecision) => { onDecide?.(d); onAnswer?.(askAnswerOf(d, kind)); };
  // One check for Enter and the button: blank words send nothing, and a word the app reads as an answer of its own gets a correction instead of vanishing.
  const sendChanges = () => {
    if (!typed) { setProblem("Say what to change first."); return; }
    if (ASK_RESERVED.test(typed)) { setProblem("“" + typed + "” reads as an answer of its own. Use the buttons to approve or decline, or say what to change in a few words."); return; }
    setProblem(null); decide({ action: "requestChanges", text: typed });
  };
  const sendAnswer = () => { if (!typed) { setProblem("Type an answer, or skip to let them decide."); return; } setProblem(null); decide({ action: "answer", text: typed }); };
  const savePattern = () => { const p = (pattern ?? "").trim().replace(/\s+/g, " "); if (p) decide({ action: "alwaysLike", pattern: p }); };
  const cmd = kind === "shell" || kind === "tool";
  const input = (placeholder: string, label: string, onEnter: () => void) => (
    <input className="pc-ask__input" placeholder={placeholder} aria-label={label} value={draft} disabled={sending}
      aria-invalid={problem ? true : undefined} aria-describedby={problem ? hintId : undefined}
      onChange={ev => { setDraft(ev.target.value); setProblem(null); }} onKeyDown={ev => { if (ev.key === "Enter") { ev.preventDefault(); onEnter(); } }} />
  );
  const problemLine = problem && <span className="pc-ask__problem" id={hintId} role="alert">{problem}</span>;
  // App patch (parts-sync.ts): an answered command is a record, and a run can have dozens.
  if (resolved && folded) {
    return (
      <div className="pc-ask pc-ask--resolved pc-ask--folded" id={id} data-kind={kind}>
        <Disclosure summary={<><span className="pc-ask__outcome">{outcome}</span><code>{body.split("\n").find(l => l.trim()) ?? ""}</code></>}>
          <div className="pc-ask__title">{title}</div>
          {plain && (
            <div className="pc-ask__plain" role="note" aria-label="In plain words">
              <div className="pc-ask__plain-head">In plain words</div>
              <dl>{plain.map(([k, v], i) => <div key={i}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>
            </div>
          )}
          {cmd ? <AskCommand body={body} noun={kind === "tool" ? "call" : "command"} /> : <div className="pc-ask__body">{body}</div>}
        </Disclosure>
      </div>
    );
  }
  return (
    <div className={cx("pc-ask", resolved && "pc-ask--resolved", resolved && held && "pc-ask--held")} id={id} data-kind={kind}>
      {kind === "plan" && onTickets && body.trim() ? (
        <div className="pc-ask__head">
          <div className="pc-ask__title">{title}</div>
          <LinkButton className="pc-ask__tickets" title="Split this plan into tickets, one per piece of work: you choose which to file" onClick={onTickets}>Turn into tickets</LinkButton>
        </div>
      ) : <div className="pc-ask__title">{title}</div>}
      {plain && (
        <div className="pc-ask__plain" role="note" aria-label="In plain words">
          <div className="pc-ask__plain-head">In plain words</div>
          <dl>{plain.map(([k, v], i) => <div key={i}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>
          <div className="pc-ask__plain-foot">A summary by the small model, and it can be wrong. What runs is exactly the {kind === "tool" ? "call" : "command"} below.</div>
        </div>
      )}
      {written ? <Disclosure summary="The plan as it was written"><div className="pc-ask__body">{body}</div></Disclosure>
        : kind === "plan" ? <AskPlanRows body={body} />
        : cmd ? <AskCommand body={body} noun={kind === "tool" ? "call" : "command"} /> : <div className="pc-ask__body">{body}</div>}
      {resolved ? (
        <>
          <div className="pc-ask__outcome">{outcome}</div>
          {held && onStart && (
            <div className="pc-ask__start">
              <Button variant="primary" disabled={sending} onClick={onStart}>{sending ? "Starting…" : "Start plan"}</Button>
              <span className="pc-ask__note">It carries on this conversation. Nobody has left {pw.camp} yet.</span>
            </div>
          )}
        </>
      ) : (
        <>
          <div className="pc-ask__note">{note ?? (kind === "tool" ? `This connector tool makes changes outside the ${pw.camp}.` : ASK_NOTE[kind])}</div>
          <div className="pc-ask__row">
            {question ? (
              <><span className="pc-ask__question">{question.text}</span>{question.actions}</>
            ) : kind === "plan" ? (
              <>
                <Button variant="primary" disabled={sending} onClick={() => decide({ action: "approve" })}>Approve and start</Button>
                <Button disabled={sending} onClick={() => decide({ action: "approveLater" })} title="Approve it now, and start it yourself from this card whenever you're ready">Approve, start later</Button>
                <span className="pc-ask__change">
                  {input("Or describe changes…", "Changes to the plan", sendChanges)}
                  <Button disabled={sending || !typed} onClick={sendChanges}>Request changes</Button>
                </span>
                {problemLine}
              </>
            ) : kind === "question" ? (
              <>
                {input("Type your answer…", "Your answer", sendAnswer)}
                <Button variant="primary" disabled={sending || !typed} onClick={sendAnswer}>Answer</Button>
                <Button disabled={sending} onClick={() => decide({ action: "skip" })}>Skip (let them decide)</Button>
                {problemLine}
              </>
            ) : kind === "post" || kind === "describe" ? (
              <>
                <Button variant="primary" disabled={sending} onClick={() => decide({ action: "approve" })}>{approveLabel ?? ASK_YES[kind]}</Button>
                <Button variant="danger" disabled={sending} onClick={() => decide({ action: "decline" })}>{kind === "post" ? "Don't post" : "Don't update"}</Button>
                <span className="pc-ask__change">
                  {input("Or say what to change…", kind === "post" ? "Changes to the review" : "Changes to the description", sendChanges)}
                  <Button disabled={sending || !typed} onClick={sendChanges}>Request changes</Button>
                </span>
                {problemLine}
              </>
            ) : kind === "shell" && pattern !== null ? (
              <>
                <span className="pc-ask__question">
                  Commands that match this run without asking from now on. <code>*</code> stands for anything. Change it if it allows more than you mean; nothing is saved until you press the button.
                </span>
                <input className="pc-ask__input pc-ask__input--pattern" aria-label="Pattern to always allow" value={pattern} disabled={sending} spellCheck={false} autoFocus
                  onChange={ev => setPattern(ev.target.value)} onKeyDown={ev => { if (ev.key === "Enter") savePattern(); }} />
                <Button variant="primary" disabled={sending || !pattern.trim()} onClick={savePattern}>Run, and always allow these</Button>
                <Button disabled={sending} onClick={() => setPattern(null)}>Back</Button>
              </>
            ) : (
              <>
                <Button variant="primary" disabled={sending} onClick={() => decide({ action: "approve" })}>{approveLabel ?? ASK_YES[kind] ?? "Allow"}</Button>
                {kind === "shell" && like && (
                  <Button disabled={sending} onClick={() => setPattern(like)} title="Shows a pattern for commands like this one, which you can change before it's saved">Always allow commands like this</Button>
                )}
                {kind === "shell" && (
                  <Button disabled={sending} onClick={() => decide({ action: "alwaysThis" })} title="Run it, and stop asking about this exact command (saved in camp/settings.json)">Always allow this exact command</Button>
                )}
                <Button variant="danger" disabled={sending} onClick={() => decide({ action: "decline" })}>Decline</Button>
              </>
            )}
          </div>
        </>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// PC-88 Process chips
// ---------------------------------------------------------------------------

export interface Proc {
  id: string;
  command: string;
  port?: number;
  /** running: starting; ready: serving; exited: ended. */
  state: "running" | "ready" | "exited";
  /** How it ended, once it has: "exit 0", "stopped". */
  end?: string;
}

export interface ProcChipsProps {
  procs: Proc[];
  onOutput?: (id: string) => void;
  onStop?: (id: string) => void;
  /** Ids being stopped now. */
  stopping?: string[];
}

const PROC_SAYS = { running: "starting", ready: "serving", exited: "ended" } as const;

/** A crew member's background processes, as chips under the quest that started them: the command, the port it serves on, Output and Stop. A 2px edge underneath says how it stands. */
export function ProcChips({ procs, onOutput, onStop, stopping = [] }: ProcChipsProps) {
  if (!procs.length) return null;
  return (
    <div className="pc-procs" role="group" aria-label="Background processes">
      {procs.map(p => {
        const on = p.state !== "exited";
        const busy = stopping.includes(p.id);
        return (
          <span key={p.id} className="pc-proc" data-state={p.state} title={`${p.id}: ${p.command}\n\n${on ? `In the background, ${PROC_SAYS[p.state]}` : p.end ?? "Ended"}`}>
            <code>{p.command}</code>
            {p.port !== undefined && <span className="pc-proc__port">:{p.port}</span>}
            {!on && <span className="pc-proc__ended">{p.end ?? "ended"}</span>}
            {onOutput && <LinkButton inherit onClick={() => onOutput(p.id)} aria-label={`Output of ${p.id}`}>Output</LinkButton>}
            {on && onStop && <LinkButton inherit disabled={busy} onClick={() => onStop(p.id)} aria-label={`Stop ${p.id}`}>{busy ? "Stopping…" : "Stop"}</LinkButton>}
          </span>
        );
      })}
    </div>
  );
}

// ---------------------------------------------------------------------------
// PC-89 Plan list and quest rows
// ---------------------------------------------------------------------------

/** How a row of the log stands. */
export type QuestRowState = "queued" | "working" | "waiting" | "done" | "failed" | "stopped" | "past";

const ROW_PATH: Partial<Record<QuestRowState, string>> = {
  done: "M2.5 7.5 5.5 10.5 11.5 3.5",
  waiting: "M7 4.5V7l1.6 1.2",
  failed: "M3.5 3.5l7 7M10.5 3.5l-7 7",
  stopped: "M3.5 7h7",
};

function RowMark({ state }: { state: QuestRowState }) {
  const ring = state === "working" || state === "waiting";
  const path = ROW_PATH[state];
  return (
    <span className="pc-qrow__mark" aria-hidden="true">
      {(ring || path) && (
        <svg width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round">
          {ring && <circle cx="7" cy="7" r="4.5" />}
          {state === "working" && <circle cx="7" cy="7" r="1.5" fill="currentColor" />}
          {path && <path d={path} />}
        </svg>
      )}
    </span>
  );
}

/** Seconds as the log writes them: 42s, 3m 07s, 1h 05m. */
function took(seconds: number): string {
  const s = Math.max(0, Math.round(seconds));
  return s < 60 ? `${s}s` : s < 3600 ? `${Math.floor(s / 60)}m ${String(s % 60).padStart(2, "0")}s` : `${Math.floor(s / 3600)}h ${String(Math.floor((s % 3600) / 60)).padStart(2, "0")}m`;
}

export interface QuestRowProps {
  state: QuestRowState;
  /** The step's number under a plan, or the time the quest set out ("9:54 PM"). */
  time?: React.ReactNode;
  /** Who went, in their crew colour. */
  who?: React.ReactNode;
  crew?: Crew;
  /** The step in the plan's words, or what the quest was sent for. */
  what: React.ReactNode;
  /** Small chips after the words: Step 3, Helper, 1 process running. */
  tags?: React.ReactNode;
  /** How it stands in words. Done is said for screen readers only: the tick shows it. */
  says?: React.ReactNode;
  /** How long it took, in seconds. */
  seconds?: number;
  /** One line under the closed row while it works: what it last said and the call it's on. */
  doing?: React.ReactNode;
  /** What the quest was sent with, at the top of the open row. */
  brief?: React.ReactNode;
  /** ProcChips, shown when the row is open. */
  procs?: React.ReactNode;
  /** Everything the quest did: Messages, ToolLines, Notices and its own QuestRows. With none, the row doesn't open. */
  children?: React.ReactNode;
  defaultOpen?: boolean;
  /** App patch (parts-sync.ts). Whether it's open, when the caller keeps that itself: with onToggle the row is a button that calls it. */
  open?: boolean;
  onToggle?: () => void;
  /** App patch (parts-sync.ts). The row's own tooltip, in place of "Show what this step did". */
  title?: string;
  /** App patch (parts-sync.ts). The row's id, so a link elsewhere can scroll to it. */
  id?: string;
  /** App patch (parts-sync.ts). A control of the row's own beside it, outside the button: a failed step's retry. */
  aside?: React.ReactNode;
  /** App patch (parts-sync.ts). The caller's own lines under the row, open or not: what it's doing now, the page it's on. */
  under?: React.ReactNode;
  /** App patch (parts-sync.ts). The run's total, at the foot of the log: quieter, with no line under it. */
  total?: boolean;
  /** App patch (parts-sync.ts). The app's colour class for someone added to the crew (c-x-teal): it sets --c, and the name is drawn in it. */
  crewClass?: string;
}

/** One quest as a row of the log: number or time, who, what, how it stands, how long, and a mark. It opens to everything the quest did, so quests nest inside quests. A quest waiting on the person is always open. */
export function QuestRow({ state, time, who, crew, what, tags, says, seconds, doing, brief, procs, children, defaultOpen = false, open: held, onToggle, title, id, aside, under, total, crewClass }: QuestRowProps) {
  const [mine, setMine] = React.useState(defaultOpen);
  // App patch (parts-sync.ts): the caller may keep whether it's open.
  const opens = onToggle != null || children != null;
  const open = onToggle ? !!held : opens && (state === "waiting" || mine);
  const cells = (
    <>
      <span className="pc-qrow__time">{time}</span>
      <span className={cx("pc-qrow__who", crewClass)} data-crew={crew}>{who}</span>
      <span className="pc-qrow__what">{what}{tags}</span>
      <span className="pc-qrow__status">{state === "done" && says == null ? <span className="pc-sr">done</span> : says}</span>
      <span className="pc-qrow__took">{seconds === undefined ? "" : took(seconds)}</span>
      <RowMark state={state} />
    </>
  );
  return (
    <div className={cx("pc-qrow", open && "pc-qrow--open", total && "pc-qrow--total")} id={id}>
      {(() => {
        const row = opens
          ? <button type="button" className="pc-qrow__row" data-state={state} aria-expanded={open} title={title ?? (open ? "Hide what this step did" : "Show what this step did")} onClick={onToggle ?? (() => setMine(!open))}>{cells}</button>
          : <div className="pc-qrow__row" data-state={state} title={title}>{cells}</div>;
        return aside ? <div className="pc-qrow__line">{row}{aside}</div> : row;
      })()}
      {!open && doing != null && state === "working" && (
        <div className="pc-qrow__doing"><span className="pc-qrow__time" aria-hidden="true" /><span className="pc-qrow__who" aria-hidden="true" /><span className="pc-qrow__said">{doing}</span></div>
      )}
      {open && (() => {
        const kids: React.ReactNode[] = [];
        if (procs != null) kids.push(procs);
        if (brief != null) kids.push(<p className="pc-qrow__brief">{brief}</p>);
        React.Children.forEach(children, c => { if (c != null && c !== false) kids.push(c); });
        const said = (k: React.ReactNode) => React.isValidElement(k) && k.type === Message;
        let last = -1; kids.forEach((k, i) => { if (said(k)) last = i; });
        return (
          <div className="pc-qrow__body" data-rail={last >= 0 || undefined}>
            {kids.map((k, i) => (
              <div key={i} className={cx("pc-qrow__item", i <= last && "pc-qrow__item--rail", i === last && "pc-qrow__item--end", said(k) && "pc-qrow__item--said")}>{k}</div>
            ))}
          </div>
        );
      })()}
      {under}
    </div>
  );
}

/** A small chip on a quest's row: the plan step it's on, Helper, or its processes. */
export function QuestTag({ children, going, bad, title }: { children: React.ReactNode; going?: boolean; /** App patch (parts-sync.ts). */ bad?: boolean; title?: string }) {
  return <span className={cx("pc-qrow__tag", going && "pc-qrow__tag--going", bad && "pc-qrow__tag--bad")} title={title}>{children}</span>;
}

export interface PlanListProps {
  /** Where each step stands, in the plan's order: counted in the head and drawn as its bar. App patch (parts-sync.ts): left out for a log with no plan, whose head is its name alone. */
  states?: StepState[];
  /** list: the head over the QuestRows (children). trail: a card holding `trail`. */
  view?: "list" | "trail";
  onView?: (view: "list" | "trail") => void;
  /** Open the trail map over the whole page. */
  onFull?: () => void;
  /** The trail drawing, for the trail view. */
  trail?: React.ReactNode;
  /** The head's capital label. Default "Log". */
  cap?: React.ReactNode;
  /** The plan's rows: QuestRows for the quests sent, plain QuestRows for the steps nobody is on yet. */
  children?: React.ReactNode;
  /** App patch (parts-sync.ts). The list's name, as a group: "Log". */
  label?: string;
  /** App patch (parts-sync.ts). How wide the rows' who column is: "9ch". */
  whoWidth?: string;
  /** App patch (parts-sync.ts). false: rows with no head over them (a later stretch of a run's rows). */
  head?: boolean;
  /** App patch (parts-sync.ts). Under the trail, in its card: the quests sent on no step. */
  under?: React.ReactNode;
}

/** The plan approved, while the run goes: a head that counts the steps and draws them as a bar, List or Trail and Full screen, then a row per step. As a trail it's a card. */
export function PlanList({ states: given, view = "list", onView, onFull, trail, cap = "Log", children, label, whoWidth, head = true, under }: PlanListProps) {
  // App patch (parts-sync.ts): a log with no plan, and the list's own name and who column.
  const states = given ?? [];
  const frame = { role: label ? "group" : undefined, "aria-label": label, style: whoWidth ? { "--lg-who": whoWidth } as React.CSSProperties : undefined };
  const count = (st: StepState) => states.filter(x => x === st).length;
  const stands = [`${count("done")} of ${states.length} done`, count("out") && `${count("out")} working`, count("todo") && `${count("todo")} queued`,
    count("failed") && `${count("failed")} didn't finish`, count("stopped") && `${count("stopped")} cut short`].filter(Boolean).join(" · ");
  const views = (
    <>
      {onView && (
        <span className="pc-plan-views" role="group" aria-label="How the plan is shown">
          <button type="button" className="pc-plan-view" aria-pressed={view === "list"} title="The steps as a list" onClick={() => onView("list")}>List</button>
          <button type="button" className="pc-plan-view" aria-pressed={view === "trail"} title="The steps as a trail: what waits for what" onClick={() => onView("trail")}>Trail</button>
        </span>
      )}
      {onFull && <button type="button" className="pc-plan-view pc-plan-full" aria-label="Open the trail map, full screen" title="The trail map, over the whole page" onClick={onFull}><Icon name="focus" /><span>Full screen</span></button>}
    </>
  );
  if (view === "trail" && given) {
    const card = (
      <div className="pc-plan-card" role="group" aria-label="The plan, step by step">
        <div className="pc-plan-card__head"><b>Plan</b><span>{stands}</span>{views}</div>
        <div className="pc-plan-card__trail" role="group" aria-label="The plan as a trail" tabIndex={0}>{trail}</div>
        {under}
      </div>
    );
    // App patch (parts-sync.ts): the plan's rows still follow its card.
    return children == null && !label ? card : <div className="pc-plan pc-plan--trail" {...frame}>{card}{children}</div>;
  }
  const n = states.length;
  return (
    <div className="pc-plan" {...frame}>
      {head && <div className="pc-plan__head" role={given ? "group" : undefined} aria-label={given ? "The plan, step by step" : undefined}>
        <span className="pc-plan__cap">{cap}</span>
        {given && <span className="pc-plan__meta">{stands}</span>}
        {n > 0 && <span className="pc-plan__bar" aria-hidden="true"><i className="pc-plan__bar-done" style={{ width: `${(count("done") / n) * 100}%` }} /><i className="pc-plan__bar-out" style={{ width: `${(count("out") / n) * 100}%` }} /></span>}
        {given && views}
      </div>}
      {children}
    </div>
  );
}

// ---------------------------------------------------------------------------
// PC-90 Send button
// ---------------------------------------------------------------------------

export interface SendButtonProps {
  /** A run is working: the button is a red filled Stop, with Queue or Steer beside it. */
  running?: boolean;
  onSend?: () => void;
  onStop?: () => void;
  /** Sending now: Send shows busy. */
  sending?: boolean;
  stopping?: boolean;
  /** While a run works, what ⌘↵ / Ctrl↵ does with a new message: queue it, or steer the run now. */
  steer?: boolean;
  onSteer?: (steer: boolean) => void;
  /** The round Stop under a run's corner, for a run whose Stop isn't in the message box. */
  round?: boolean;
  disabled?: boolean;
  /** The pack's words for the titles and the menu: { crew: "staff", expedition: "assignment", quest: "story" }. */
  words?: PackWords;
}

/** Send at the right end of the message box. While a run works the same button is a red filled Stop, and its chevron opens Queue or Steer. With `round`, the small outlined round Stop that sits under a run's corner instead. */
export function SendButton({ running, onSend, onStop, sending, stopping, steer = false, onSteer, round, disabled, words }: SendButtonProps) {
  const pw = packWords(words);
  const stopTitle = `Stop this ${pw.expedition} and every ${pw.quest} in it`;
  const [open, setOpen] = React.useState(false);
  const wrap = React.useRef<HTMLSpanElement>(null);
  const id = React.useId();
  if (round) {
    return (
      <button type="button" className="pc-stop-round" aria-label={stopping ? "Stopping…" : "Stop"} title={stopping ? "Stopping…" : stopTitle}
        disabled={stopping || disabled} onClick={onStop}>
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7.500 7.500h9v9h-9z" /></svg>
      </button>
    );
  }
  if (!running) {
    return <button type="submit" className="pc-btn pc-btn--primary pc-send__solo" disabled={sending || disabled} aria-busy={sending || undefined} onClick={onSend}>Send</button>;
  }
  const options = [
    { label: "Queue", now: false, hint: `Sends once the ${pw.expedition} has finished` },
    { label: "Steer", now: true, hint: `The ${pw.crew} reads it on their next step` },
  ];
  return (
    <span className="pc-send pc-send--stop" ref={wrap}>
      <button type="button" className="pc-btn pc-btn--primary pc-send__main" disabled={stopping || disabled} onClick={onStop} title={stopTitle}>{stopping ? "Stopping…" : "Stop"}</button>
      <button type="button" className="pc-btn pc-btn--primary pc-send__more" aria-label="Queue or steer" aria-haspopup="menu" aria-expanded={open} aria-controls={open ? id : undefined} disabled={disabled}
        title={steer ? `⌘↵ / Ctrl↵ steers: say it to the ${pw.crew} now` : "⌘↵ / Ctrl↵ queues: it sends once they are done"} onClick={() => setOpen(o => !o)}><Icon name="chevron" /></button>
      <Popover open={open} onClose={() => setOpen(false)} anchor={wrap} placement="top-end" id={id}>
        <Menu label={`What ⌘↵ / Ctrl↵ does while the ${pw.crew} works`} className="pc-send__menu">
          {options.map(o => (
            <button key={o.label} type="button" role="menuitemradio" aria-checked={steer === o.now} className="pc-menu__item pc-send__item" onClick={() => onSteer?.(o.now)}>
              <span className="pc-send__pick"><b>{o.label}</b><small>{o.hint}</small></span>
              <Icon name="check" className="pc-send__tick" />
            </button>
          ))}
        </Menu>
      </Popover>
    </span>
  );
}

// ---------------------------------------------------------------------------
// PC-91 Message
// ---------------------------------------------------------------------------

export interface MessageProps {
  crew?: Crew;
  /** The crew member's name, in their colour. */
  who: React.ReactNode;
  /** What sits in the 30px ring: an emoji or the member's mark. Leave out for the first letter of `who` when it's a string. */
  mark?: React.ReactNode;
  /** A picture to draw in place of the ring (an Avatar at size 30). */
  avatar?: React.ReactNode;
  /** Beside the name: a small badge. */
  aside?: React.ReactNode;
  /** The text is still arriving: a caret after it. */
  streaming?: boolean;
  /** What they said: Prose, or plain text. */
  children: React.ReactNode;
  /** App patch (parts-sync.ts). The app's colour class for someone added to the crew (c-x-teal): it sets --c. */
  crewClass?: string;
}

/** What a crew member said in a run: a 30px ringed avatar, the name in their colour, then the words. */
export function Message({ crew = "other", who, mark, avatar, aside, streaming, children, crewClass }: MessageProps) {
  const drawing = mark == null ? CREW_MARKS[crew] : undefined;
  const initial = mark ?? (typeof who === "string" ? who.replace(/^the\s+/i, "").charAt(0) : null);
  return (
    <div className={cx("pc-msg", crewClass)} data-crew={crew}>
      {avatar ?? <div className="pc-msg__avatar" aria-hidden="true">{drawing ? <svg className="pc-msg__mark" viewBox="0 0 24 24" focusable="false">{drawing}</svg> : initial}</div>}
      <div className="pc-msg__main">
        <div className="pc-msg__who">{who}{aside}</div>
        <div className={cx("pc-msg__body", streaming && "pc-msg__body--streaming")}>{children}</div>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// PC-92 Bubble
// ---------------------------------------------------------------------------

export interface BubbleProps {
  /** you: the person, on the right in the accent tint. agent: a crew member, on the left, edged in their colour. brief: what the member was sent with, quieter. */
  from: "you" | "agent" | "brief";
  crew?: Crew;
  /** A line under the bubble: when, the model. */
  meta?: React.ReactNode;
  children: React.ReactNode;
}

/** A chat bubble, as in a crew member's drawer: 4px corners (radius-xs), with the corner nearest the speaker square. */
export function Bubble({ from, crew = "other", meta, children }: BubbleProps) {
  return (
    <div className={cx("pc-bubble", "pc-bubble--" + from)} data-crew={from === "agent" ? crew : undefined}>
      {children}
      {meta && <div className="pc-bubble__meta">{meta}</div>}
    </div>
  );
}

// ---------------------------------------------------------------------------
// PC-93 Tool line
// ---------------------------------------------------------------------------

export interface ToolLineProps {
  /** The tool's name: Read, Bash, Edit. */
  tool: string;
  /** What it was called with, cut to one line. The whole of it on hover. */
  input?: string;
  crew?: Crew;
}

/** One tool call in a run: the tool's name in mono and what it was called with, set in from the avatars. */
export function ToolLine({ tool, input, crew }: ToolLineProps) {
  return <div className="pc-toolline" data-crew={crew}><b>{tool}</b>{input && <code title={input}>{input}</code>}</div>;
}

// ---------------------------------------------------------------------------
// PC-94 Notice
// ---------------------------------------------------------------------------

export interface NoticeProps {
  /** notice: an italic aside in the run. route: which model Auto picked, plain, with the model bold. sys: the camp's own word, plain. */
  kind?: "notice" | "route" | "sys";
  /** The line icon before the words. route defaults to cpu (the app's model icon), sys to server; a plain notice has none. "none" leaves it out. */
  icon?: IconName | "none";
  /** App patch (parts-sync.ts). More about it, on hover: why Auto picked the model. */
  title?: string;
  children: React.ReactNode;
}

/** A quiet line in a run, set in from the avatars and left aligned: an italic note, the model Auto picked with the model icon, or the camp's own word with the camp icon. */
export function Notice({ kind = "notice", icon, title, children }: NoticeProps) {
  const mark = icon === "none" ? undefined : icon ?? (kind === "route" ? "cpu" : kind === "sys" ? "server" : undefined);
  return (
    <div className={cx("pc-notice", kind === "route" && "pc-notice--route", kind === "sys" && "pc-notice--sys")} title={title}>
      {mark && <Icon name={mark} className="pc-notice__icon" />}<span>{children}</span>
    </div>
  );
}

// ---------------------------------------------------------------------------
// PC-95 Icon button
// ---------------------------------------------------------------------------

export interface IconButtonProps extends Omit<React.ButtonHTMLAttributes<HTMLButtonElement>, "children"> {
  icon: IconName;
  /** Its name, for screen readers and on hover. */
  label: string;
  /** Pressed or open: the icon in accent, with no ground behind it. */
  on?: boolean;
  /** A count in a round accent badge on its corner. 0 or none hides it. */
  badge?: number | string;
  /** A short figure after the icon, as on a run's changed-files button. */
  children?: React.ReactNode;
}

/** A 30px button that is only an icon: muted, no edge, the surface-2 well on hover, an accent icon when on, and an optional count badge. */
export const IconButton = React.forwardRef<HTMLButtonElement, IconButtonProps>(function IconButton(
  { icon, label, on, badge, className, children, type = "button", title, ...rest }, ref) {
  return (
    <button {...rest} ref={ref} type={type} aria-label={label} title={title ?? label}
      className={cx("pc-iconbtn", on && "pc-iconbtn--on", children != null && "pc-iconbtn--wide", className)}>
      <Icon name={icon} />{children != null && <span>{children}</span>}
      {badge !== undefined && badge !== 0 && badge !== "" && <span className="pc-iconbtn__badge" aria-hidden="true">{badge}</span>}
    </button>
  );
});

// ---------------------------------------------------------------------------
// PC-96 Chip: the top bar's
// ---------------------------------------------------------------------------

export interface ChipProps {
  /** plain (muted), busy (the crew is out, tinted), needs (filled accent, lifted), news (edged), credit (accent edge), paused or offline (red on its tint). */
  tone?: "plain" | "busy" | "needs" | "news" | "credit" | "paused" | "offline";
  icon?: IconName;
  /** A dot before the words: idle, live or warn. */
  dot?: "idle" | "live" | "warn";
  /** Opens a menu: a chevron after the words. */
  menu?: boolean;
  onClick?: () => void;
  title?: string;
  children: React.ReactNode;
}

/** A short state in the top bar: what's running, what needs the person, paused, on credit, offline. A button when it does something, a status otherwise. */
export function Chip({ tone = "plain", icon, dot, menu, onClick, title, children }: ChipProps) {
  const inner = <>{dot && <Dot tone={dot} />}{icon && <Icon name={icon} />}<span>{children}</span>{menu && <Icon name="chevron" />}</>;
  const cls = cx("pc-topchip", tone !== "plain" && "pc-topchip--" + tone, menu && "pc-topchip--menu");
  return onClick
    ? <button type="button" className={cls} title={title} aria-haspopup={menu ? "menu" : undefined} onClick={onClick}>{inner}</button>
    : <span className={cls} title={title} role="status">{inner}</span>;
}

// ---------------------------------------------------------------------------
// PC-97 Pill
// ---------------------------------------------------------------------------

export interface PillProps {
  /** plain (surface-2, muted), live (accent tint), done (green tint) or bad (red tint). */
  tone?: "plain" | "live" | "done" | "bad";
  /** App patch (parts-sync.ts). What the word means, on hover. */
  title?: string;
  children: React.ReactNode;
}

/** A round tinted word that says how something stands: must fix, serving, done, failed. */
export function Pill({ tone = "plain", title, children }: PillProps) {
  return <span className={cx("pc-pill", tone !== "plain" && "pc-pill--" + tone)} title={title}>{children}</span>;
}

// ---------------------------------------------------------------------------
// PC-98 Dot
// ---------------------------------------------------------------------------

export interface DotProps {
  /** idle (faint, the default), busy (accent: under way), live (green) or warn (red). */
  tone?: "idle" | "busy" | "live" | "warn";
  /** App patch (parts-sync.ts). Any CSS colour or token, for a state the tones don't cover. */
  color?: string;
}

/** A 7px round mark before a state's words: faint when idle, accent while busy, green when live, red on a warning. Decorative: the words say it. */
export function Dot({ tone = "idle", color }: DotProps) {
  return <span className={cx("pc-dot", tone !== "idle" && "pc-dot--" + tone)} style={color ? { background: color } : undefined} aria-hidden="true" />;
}

// ---------------------------------------------------------------------------
// PC-99 Choices
// ---------------------------------------------------------------------------

export interface ChoiceOption<T extends string> {
  id: T;
  label: React.ReactNode;
  /** One line on what it means. */
  help: React.ReactNode;
  /** Why it can't be picked: shown in place of the help, and the card greys. */
  disabled?: string;
}

export interface ChoicesProps<T extends string> {
  /** What the group sets, for screen readers; also the radios' name. */
  name: string;
  value: T;
  options: ChoiceOption<T>[];
  onChange: (value: T) => void;
}

/** Radio cards for a setting: each a 10px card with its name and a line of help. The picked one takes the accent edge and tint. */
export function Choices<T extends string>({ name, value, options, onChange }: ChoicesProps<T>) {
  return (
    <div className="pc-choices" role="radiogroup" aria-label={name}>
      {options.map(o => (
        <label key={o.id} className={cx("pc-choice", value === o.id && "pc-choice--on", o.disabled && "pc-choice--off")} title={o.disabled}>
          <input type="radio" name={name} checked={value === o.id} disabled={!!o.disabled} onChange={() => onChange(o.id)} />
          <span><b>{o.label}</b><span>{o.disabled ?? o.help}</span></span>
        </label>
      ))}
    </div>
  );
}

// ---------------------------------------------------------------------------
// PC-100 Link button
// ---------------------------------------------------------------------------

export interface LinkButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  /** Take the size of the words around it instead of 12px. */
  inherit?: boolean;
  /** Kept for older code. Links are no longer underlined: the link icon marks them. */
  underline?: boolean;
  /** The link icon before the words, in the link's colour. On unless set to false. */
  icon?: boolean;
}

/** A button that reads as a link: no box and no underline, a link icon and accent words, 12px. For a small step inside a line of text. */
export const LinkButton = React.forwardRef<HTMLButtonElement, LinkButtonProps>(function LinkButton(
  { inherit, underline, icon = true, className, type = "button", children, ...rest }, ref) {
  return <button {...rest} ref={ref} type={type} className={cx("pc-link", inherit && "pc-link--inherit", underline && "pc-link--underline", className)}>{icon && <Icon name="link" className="pc-link__icon" />}{children}</button>;
});

// ---------------------------------------------------------------------------
// PC-101 Kept note
// ---------------------------------------------------------------------------

export interface KeptNoteProps {
  /** When it was last read: a date, a time in ms, or words. */
  at: Date | number | string;
  /** Why it couldn't be read again: on hover and in the line. */
  error: string;
}

/** A quiet line under something shown from an earlier read because the camp couldn't read it again just now. Nothing when there's no error. */
export function KeptNote({ at, error }: KeptNoteProps) {
  if (!error || !at) return null;
  const when = typeof at === "string" ? at
    : new Date(at).toLocaleString([], { year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "2-digit" });
  return <div className="pc-kept" role="status" title={error}>As of {when}, couldn't refresh. {error}</div>;
}

// ---------------------------------------------------------------------------
// PC-102 Night card
// ---------------------------------------------------------------------------

export interface NightLine {
  /** The line's words. Leave out when the line is a fold. */
  text?: React.ReactNode;
  /** Quiet words after it, as names in brackets. */
  meta?: React.ReactNode;
  /** A link-styled step after the line: Look them over. */
  action?: { label: React.ReactNode; onClick: () => void };
  /** A fold in place of the plain line: its summary, its quiet list and a closing line. */
  fold?: { summary: React.ReactNode; items: Array<{ text: React.ReactNode; meta?: React.ReactNode }>; foot?: React.ReactNode };
}

export interface NightCardProps {
  /** Default "While you were away". */
  title?: React.ReactNode;
  /** Quiet words at the right: "Night shift, 6:12 AM". */
  meta?: React.ReactNode;
  lines: NightLine[];
  /** The quiet line beside Dismiss: what the shift did and didn't do. */
  foot?: React.ReactNode;
  onDismiss?: () => void;
  busy?: boolean;
}

/** What the night shift left for the morning, on Today: a card of lines, folds for what it archived or found old, and Dismiss. */
export function NightCard({ title = "While you were away", meta, lines, foot, onDismiss, busy }: NightCardProps) {
  return (
    <section className="pc-night" aria-label="While you were away">
      <div className="pc-night__top"><span className="pc-night__who"><Icon name="clock" /> {title}</span>{meta && <span className="pc-night__meta">{meta}</span>}</div>
      <ul className="pc-night__lines">
        {lines.map((l, i) => (
          <li key={i}>
            {l.fold ? (
              <details className="pc-night__old">
                <summary>{l.fold.summary}</summary>
                <ul>{l.fold.items.map((it, j) => <li key={j}><span>{it.text}</span>{it.meta && <span className="pc-night__meta">{it.meta}</span>}</li>)}</ul>
                {l.fold.foot && <p className="pc-night__meta">{l.fold.foot}</p>}
              </details>
            ) : (
              <span>{l.text}{l.meta && <> <span className="pc-night__meta">{l.meta}</span></>}</span>
            )}
            {l.action && <LinkButton onClick={l.action.onClick}>{l.action.label}</LinkButton>}
          </li>
        ))}
      </ul>
      {(onDismiss || foot) && (
        <div className="pc-night__actions">
          {onDismiss && <Button small disabled={busy} onClick={onDismiss}>{busy ? "Dismissing…" : "Dismiss"}</Button>}
          {foot && <span className="pc-night__meta">{foot}</span>}
        </div>
      )}
    </section>
  );
}

// ---------------------------------------------------------------------------
// PC-103 Context meter
// ---------------------------------------------------------------------------

export interface ContextMeterProps {
  /** How full this conversation's next turn will be, 0 to 1: the inner ring. Leave out or null when the window isn't known. */
  context?: number | null;
  /** The plan's tightest limit used, or the latest run's spend against its budget, 0 to 1: the outer ring. */
  limit?: number | null;
  /** Words beside the rings for a figure with no fraction: Context 48K. */
  figure?: React.ReactNode;
  /** What the button says to a screen reader: Context 62%; Weekly 41%, resets 3:40 PM. */
  label?: string;
  /** The popover's lines, one per figure, shown on hover or press. */
  lines?: Array<{ text: React.ReactNode; level?: "warn" | "full" }>;
  /** Shows Open Usage at the popover's foot. */
  onOpenUsage?: () => void;
  /** Where a ring turns amber. Default 0.8. */
  warn?: number;
  /** Where a ring turns red. Default 0.95. */
  full?: number;
}

/** The app's meter at the message box's edge, a ring in a ring: the plan limit (or the budget) outside, the context inside, each in its level's colour, and the fuller one's percent in the middle. Hover or press it for a line per figure. */
export function ContextMeter({ context, limit, figure, label, lines, onOpenUsage, warn = 0.8, full = 0.95 }: ContextMeterProps) {
  const [hover, setHover] = React.useState(false);
  const [pinned, setPinned] = React.useState(false);
  const level = (f: number) => (f >= full ? "full" : f >= warn ? "warn" : "");
  const whole = (f: number) => Math.min(100, Math.round(Math.max(0, f) * 100));
  const rings = [
    limit != null ? { key: "limit", r: 12.5, f: limit } : null,
    context != null ? { key: "context", r: 9, f: context } : null,
  ].filter(Boolean) as Array<{ key: string; r: number; f: number }>;
  const lead = rings.length ? rings.reduce((a, b) => (b.f > a.f ? b : a)) : null;
  const n = lead ? whole(lead.f) : 0;
  const open = (hover || pinned) && !!(lines?.length || onOpenUsage);
  const said = label ?? [context != null && `Context ${whole(context)}%`, limit != null && `Limit ${whole(limit)}%`].filter(Boolean).join("; ");
  return (
    <span className="pc-meter" onMouseEnter={() => setHover(true)} onMouseLeave={() => setHover(false)}
      onBlur={ev => { if (!ev.currentTarget.contains(ev.relatedTarget as Node | null)) setPinned(false); }}
      onKeyDown={ev => { if (ev.key === "Escape" && open) { ev.stopPropagation(); setPinned(false); setHover(false); } }}>
      <button type="button" className="pc-meter__btn" aria-label={`Context and limits: ${said}`} aria-expanded={open} onClick={() => setPinned(p => !p)}>
        {lead && (
          <svg className="pc-meter__ring" viewBox="0 0 28 28" aria-hidden="true">
            {rings.map(g => (
              <g key={g.key} className={cx("pc-meter__arc", g.key === "context" && "pc-meter__arc--inner")} data-level={level(g.f) || "ok"}>
                <circle className="pc-meter__track" cx="14" cy="14" r={g.r} />
                {whole(g.f) > 0 && <circle className="pc-meter__used" cx="14" cy="14" r={g.r} pathLength={100} strokeDasharray={`${whole(g.f)} 100`} transform="rotate(-90 14 14)" />}
              </g>
            ))}
            <text className="pc-meter__num" data-level={level(lead.f) || "ok"} x="14" y="14" dy="0.36em" textAnchor="middle" fontSize={n >= 100 ? 7 : 9.5}>{n}</text>
          </svg>
        )}
        {figure && <span className="pc-meter__fig">{figure}</span>}
      </button>
      {open && (
        <div className="pc-meter__tip" role="group" aria-label="Context and limits">
          {lines?.map((l, i) => <p key={i} className="pc-meter__line" data-level={l.level}>{l.text}</p>)}
          {onOpenUsage && <LinkButton onClick={() => { setPinned(false); setHover(false); onOpenUsage(); }}>Open Usage</LinkButton>}
        </div>
      )}
    </span>
  );
}

// ---------------------------------------------------------------------------
// PC-108 Ticket card
// ---------------------------------------------------------------------------

export interface TicketCardProps {
  /** The ticket's key (MP-554), first on the card; a tracker's mark may go before it. */
  no: React.ReactNode;
  /** The summary, on a line of its own under the key. Pass a LinkButton to open the ticket from anywhere on the card. */
  title: React.ReactNode;
  /** Where the tracker has it, in the tracker's own word (In Progress, Code Review). */
  state?: React.ReactNode;
  /** The Dot before the state: todo (faint, the default), doing (accent) or done (green). */
  tone?: "todo" | "doing" | "done";
  /** More about where it stands, after the state and a middle dot each: priority, how long it's been quiet. Empty ones are left out. */
  facts?: React.ReactNode[];
  /** The ticket in its tracker: a link icon at the top right that opens it in a new tab. */
  href?: string;
  /** What the link says to a screen reader and on hover. */
  hrefLabel?: string;
  /** Small buttons at the top right, before the link (delete, say): quiet until the card is hovered or focused is the consumer's to style. */
  tools?: React.ReactNode;
  /** The foot's words: where the ticket stands here, or who has it. */
  foot?: React.ReactNode;
  /** The card's one next step, a small Button at the foot's right. */
  action?: React.ReactNode;
  className?: string;
  /** Anything more, between the state line and the foot: labels, an epic, each in a .pc-plate__body. */
  children?: React.ReactNode;
}

const TICKET_DOT: Record<NonNullable<TicketCardProps["tone"]>, DotProps["tone"]> = { todo: "idle", doing: "busy", done: "live" };

/** A ticket as a plate read top down: its key and link, the title on its own line, a Dot and the tracker's state with its facts, then a ruled foot with where it stands here and its one next step. */
export function TicketCard({ no, title, state, tone = "todo", facts = [], href, hrefLabel = "Open the ticket", tools, foot, action, className, children }: TicketCardProps) {
  const line = [state, ...facts].filter(f => f !== undefined && f !== null && f !== false && f !== "");
  return (
    <section className={cx("pc-plate pc-ticket", className)}>
      <header className="pc-ticket__top">
        <span className="pc-no pc-ticket__no">{no}</span>
        {(tools || href) && (
          <span className="pc-ticket__end">
            {tools}
            {href && <a className="pc-ticket__link" href={href} target="_blank" rel="noopener noreferrer" title={hrefLabel} aria-label={hrefLabel}><Icon name="link" /></a>}
          </span>
        )}
      </header>
      <h3 className="pc-ticket__title">{title}</h3>
      {line.length > 0 && (
        <p className="pc-ticket__state">
          {state !== undefined && state !== null && state !== "" && <Dot tone={TICKET_DOT[tone]} />}
          <span>{line.map((f, i) => <React.Fragment key={i}>{i > 0 && " · "}{f}</React.Fragment>)}</span>
        </p>
      )}
      {children}
      {(foot || action) && (
        <footer className="pc-ticket__foot">
          <span className="pc-meta">{foot}</span>
          {action}
        </footer>
      )}
    </section>
  );
}

// ---------------------------------------------------------------------------
// PC-109 Crew badge
// ---------------------------------------------------------------------------

/** The drawings of the crew's ten badges, by badge id (src/shared/crewbadges.ts): paths in a 24-unit box, drawn like the crew's marks. */
export const CREW_BADGE_MARKS: Record<string, React.ReactNode> = {
  first: <><path d="M7 21 V3.5" /><path d="M7 4.5 H18 L15.2 8.2 L18 12 H7" /></>,
  veteran: <><path d="M5 8.5 L12 4.5 L19 8.5" /><path d="M5 14 L12 10 L19 14" /><path d="M5 19.5 L12 15.5 L19 19.5" /></>,
  roll: <><path d="M12.4 3 C12.8 6.6 17.5 8.8 17.5 14 A5.5 5.5 0 0 1 6.5 14 C6.5 11.6 7.7 10.2 8.9 8.6 C9.6 10 10.4 10.6 11.2 10.6 C11.2 8 11.4 5.2 12.4 3 Z" /><path d="M12 20.5 A2.6 2.6 0 0 1 9.4 17.9 C9.4 16.4 11 15.8 12 14 C13 15.8 14.6 16.4 14.6 17.9 A2.6 2.6 0 0 1 12 20.5 Z" /></>,
  secondwind: <><path d="M19.5 12 A7.5 7.5 0 1 1 16.6 6.1" /><path d="M17.4 2.6 V6.6 H13.4" /></>,
  longmarch: <><path d="M6.5 3.5 H17.5 M6.5 20.5 H17.5" /><path d="M8 3.5 C8 8.5 12 10 12 12 C12 14 8 15.5 8 20.5" /><path d="M16 3.5 C16 8.5 12 10 12 12 C12 14 16 15.5 16 20.5" /></>,
  nightwatch: <><path d="M19 14.2 A7.6 7.6 0 1 1 9.8 5 A6 6 0 0 0 19 14.2 Z" /><path d="M17.2 3.6 V7.4 M15.3 5.5 H19.1" /></>,
  travelled: <><path d="M12 21 C8.2 16.8 6 13.8 6 10.5 A6 6 0 0 1 18 10.5 C18 13.8 15.8 16.8 12 21 Z" /><circle cx="12" cy="10.4" r="2.2" /></>,
  bythebook: <><path d="M12 6.8 C10 5.2 7 4.7 3.8 5.2 V18.4 C7 17.9 10 18.4 12 20 C14 18.4 17 17.9 20.2 18.4 V5.2 C17 4.7 14 5.2 12 6.8 Z" /><path d="M12 6.8 V20" /></>,
  favourite: <><path d="M12 20 C6.2 15.6 3.5 12.6 3.5 9.2 A4.3 4.3 0 0 1 12 7.4 A4.3 4.3 0 0 1 20.5 9.2 C20.5 12.6 17.8 15.6 12 20 Z" /></>,
  company: <><circle cx="12" cy="6" r="2.6" /><circle cx="6" cy="12.5" r="2.6" /><circle cx="18" cy="12.5" r="2.6" /><circle cx="12" cy="19" r="2.6" /></>,
};

/** A step as it's written after a badge's name: "II". Nothing for a badge with one step, or one not earned yet. */
export const crewBadgeStep = (step: number, steps: number): string => (steps > 1 && step > 0 ? ["I", "II", "III"][step - 1] ?? String(step) : "");

export interface CrewBadgeProps {
  /** Its name with its step, read out and shown on hover: "Veteran II". */
  label: string;
  /** Paths in a 24-unit box: the badge's drawing. */
  mark: React.ReactNode;
  /** The step earned so far. 0: not earned yet, drawn as a dashed outline. Default 1. */
  step?: number;
  /** How many steps the badge has, 1 to 3: more than one shows a pip for each under the medallion. Default 1. */
  steps?: number;
  /** 16 beside a level (no pips), 28 on a shelf (default), 40 on its own. */
  size?: 16 | 28 | 40;
}

/** A crew badge: a line drawing in a round medallion, with a pip for each step earned. Earned once, kept for good. */
export function CrewBadge({ label, mark, step = 1, steps = 1, size = 28 }: CrewBadgeProps) {
  return (
    <span className={cx("pc-crewbadge", size !== 28 && "pc-crewbadge--" + size, step < 1 && "pc-crewbadge--unearned")} role="img" aria-label={label} title={label}>
      <span className="pc-crewbadge__medal"><svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">{mark}</svg></span>
      {steps > 1 && size !== 16 && (
        <span className="pc-crewbadge__pips" aria-hidden="true">
          {Array.from({ length: steps }, (_, i) => <i key={i} data-on={i < step || undefined} />)}
        </span>
      )}
    </span>
  );
}

// ---------------------------------------------------------------------------
// PC-110 Crew badge shelf
// ---------------------------------------------------------------------------

export interface CrewBadgeShelfItem {
  id: string;
  /** Its name, as the theme pack has it: "Veteran". The step is written after it. */
  name: string;
  /** Paths in a 24-unit box. */
  mark: React.ReactNode;
  /** The step earned so far (0: not yet), and how many the badge has. */
  step: number;
  steps: number;
  /** Under the name: when it was earned ("Since 2 Nov"), or how far along the next step is ("32 of 100"). */
  note?: React.ReactNode;
  /** How it's earned, in a sentence: shown on hover and read out after the name. */
  how?: string;
  /** Earned and not yet seen: an accent dot after the name. */
  fresh?: boolean;
}

export interface CrewBadgeShelfProps {
  items: CrewBadgeShelfItem[];
  /** What the list is, read out: "The Scout's badges". */
  label: string;
}

/** A crew member's badges laid out to read: each medallion with its name, its step, and when it was earned or how far along it is. */
export function CrewBadgeShelf({ items, label }: CrewBadgeShelfProps) {
  return (
    <ul className="pc-crewbadges" aria-label={label}>
      {items.map(b => {
        const stepIs = crewBadgeStep(b.step, b.steps);
        return (
          <li key={b.id} className={cx("pc-crewbadges__item", b.step < 1 && "pc-crewbadges__item--unearned")} title={b.how}>
            <CrewBadge label={stepIs ? `${b.name} ${stepIs}` : b.name} mark={b.mark} step={b.step} steps={b.steps} />
            <span className="pc-crewbadges__text">
              <span className="pc-crewbadges__name"><span>{b.name}</span>{stepIs && <span className="pc-crewbadges__step">{stepIs}</span>}{b.fresh && <span className="pc-crewbadges__fresh" role="img" aria-label="New" />}</span>
              {b.note != null && <span className="pc-crewbadges__note">{b.note}</span>}
              {b.how && <span className="pc-sr">{b.how}</span>}
            </span>
          </li>
        );
      })}
    </ul>
  );
}
