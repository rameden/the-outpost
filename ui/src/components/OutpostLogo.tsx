// The logo: the logo kit's mark, then "Outpost" with this outpost's name under it ("Tosche Station", or what
// it's been renamed to in Settings, General). The mark is the kit's small one, made for sizes like
// the header's, where the full mark's lines would be thinner than a pixel. Its ink is the colour of
// the text around it and its centre is the kit's amber (--wordmark and --logo-dot in styles/layout.css).
// The smaller amber dot sitting in a gap in the outer ring is an outpost.
// machine: given when this outpost runs on another machine than the one the page is open on (the
// NUC, seen from the Mac): the outpost dot sends a signal (two arcs off it) and the label says where.

import { outpostName } from "../config/outpost.ts";

export function OutpostLogo({ className, name = outpostName(), machine }: { className?: string; name?: string; machine?: string }) {
  return (
    <span className={className ? `outpost-logo ${className}` : "outpost-logo"} role="img" aria-label={machine ? `Outpost ${name}, on ${machine}` : `Outpost ${name}`}>
      <OutpostMark signal={!!machine} />
      <span className="outpost-words" aria-hidden="true">
        <span className="outpost-title">Outpost</span>
        <span className="outpost-sub">{name}</span>
      </span>
    </span>
  );
}

// The mark alone, at the size of a word: what marks an Outpost ticket beside Jira's (TicketsPage.tsx).
// signal: the two arcs off the outpost dot, for an outpost on another machine. They're centred on
// the dot and reach a little past the mark's box (the stylesheet lets them: .outpost-mark.off-world).
export function OutpostMark({ className, title, signal }: { className?: string; title?: string; signal?: boolean }) {
  const classes = ["outpost-mark", signal && "off-world", className].filter(Boolean).join(" ");
  return (
    <svg className={classes} xmlns="http://www.w3.org/2000/svg" viewBox="10 10 180 180" role={title ? "img" : undefined} aria-label={title} aria-hidden={title ? undefined : true}>
      {title && <title>{title}</title>}
      <path fill="currentColor" d="M100 10 A90 90 0 0 0 100 190 L100 157 A57 57 0 0 1 100 43 Z M100 53 A47 47 0 0 0 100 147 L100 130 A30 30 0 0 1 100 70 Z" />
      <g fill="none" stroke="currentColor" strokeWidth="12">
        <path d="M100 48 A52 52 0 0 1 100 152" />
        <path d="M100 14 A86 86 0 0 1 146.21 27.47 M172.53 53.79 A86 86 0 0 1 100 186" />
      </g>
      <circle className="logo-dot" cx="100" cy="100" r="22" />
      <circle className="logo-dot" cx="160.81" cy="39.19" r="13" />
      {signal && <path className="logo-signal" d="M169.02 16.64 A24 24 0 0 1 184.45 35.02 M174.49 1.60 A40 40 0 0 1 200.20 32.24" />}
    </svg>
  );
}

// Velocity's mark (docs/brand/velocity-mark-small-on-light.svg and -on-dark.svg): Outpost's half rings
// with two speed lines off them, in the colour of the text around it, and the kit's amber half-dots as
// .logo-dot. Its button in the top bar draws it at 18px (velocity/Velocity.tsx).
export function VelocityMark({ className, title }: { className?: string; title?: string }) {
  return (
    <svg className={className ? `velocity-mark ${className}` : "velocity-mark"} xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 200" role={title ? "img" : undefined} aria-label={title} aria-hidden={title ? undefined : true} focusable="false">
      {title && <title>{title}</title>}
      <path fill="currentColor" d="M100 10 A90 90 0 0 0 100 190 L100 157 A57 57 0 0 1 100 43 Z M100 53 A47 47 0 0 0 100 147 L100 130 A30 30 0 0 1 100 70 Z" />
      <g fill="none" stroke="currentColor" strokeWidth="14" strokeLinecap="round">
        <path d="M123 38 V162" />
        <path d="M148 74 V126" />
      </g>
      <path className="logo-dot" d="M100 80 A20 20 0 0 0 100 120 Z M166 80 A20 20 0 0 1 166 120 Z" />
    </svg>
  );
}
