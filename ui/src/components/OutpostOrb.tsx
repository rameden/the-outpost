// The Outpost orb, shown on the sign-in page (the logo itself is OutpostLogo). A lit core inside two turning dials, with rings rippling outward.
// It's drawn in CSS (.outpost-orb in styles/layout.css), so it needs no inline styles: its size is the
// stylesheet's (--orb), and `state` only says how lively it is. "idle" is the calm one; the
// others turn faster and glow brighter, for when the camp is at work.
//
// With a `label` it's an image by that name; without one it's decoration beside the written name.

export type OutpostOrbState = "idle" | "listening" | "thinking" | "speaking";

export function OutpostOrb({ className, state = "idle", label }: { className?: string; state?: OutpostOrbState; label?: string }) {
  return (
    <span className={className ? `outpost-orb ${className}` : "outpost-orb"} data-state={state} {...(label ? { role: "img", "aria-label": label } : { "aria-hidden": true })}>
      <span className="orb-glow" />
      <span className="orb-ripple" />
      <span className="orb-ripple late" />
      <span className="orb-ripple busy" />
      <span className="orb-dial"><i /><i /><i /></span>
      <span className="orb-dial inner" />
      <span className="orb-core"><i /></span>
      <span className="orb-light" />
    </span>
  );
}
