// Have `el` glide to where it now is from (dx, dy) back, in its own px; or, if an earlier glide of
// it is still going, from wherever that had got it to.
const gliding = new WeakMap<HTMLElement, Animation>();
export function glideFrom(el: HTMLElement, dx: number, dy: number) {
  if (typeof el.animate !== "function") return;
  const going = gliding.get(el);
  if (going?.playState === "running") {
    const m = new DOMMatrixReadOnly(getComputedStyle(el).transform);
    dx += m.m41; dy += m.m42;
    going.cancel();
  }
  gliding.set(el, el.animate([{ transform: `translate(${dx}px, ${dy}px)` }, { transform: "none" }], { duration: 320, easing: "cubic-bezier(.22, 1, .36, 1)" }));
}
