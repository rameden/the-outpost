// The run, stepped through: chapter 1 of the Tour, bundled into it by scripts/site-build.ts. The
// built page has the steps as a list, each with its heading, its line and its picture, and reads
// whole that way. This script shows one step at a time (tour.css lays the headings out in a row
// over the open step's line and picture):
//   each step's heading becomes a button that shows its picture (aria-expanded says which is open);
//   Back and Next under the list step through them, and Next on the last starts again;
//   with the keyboard in the list, the arrow keys step too, and Home and End go to the ends;
//   the count under the list ("2 of 5") is said to a screen reader as it changes.
// Nothing is fetched and nothing is written but that count. A picture that isn't showing isn't
// drawn, so the browser loads it when its step is come to.

for (const run of document.querySelectorAll<HTMLElement>("[data-run]")) {
  const steps = [...run.querySelectorAll<HTMLElement>(".steps > li")];
  const back = run.querySelector<HTMLButtonElement>("[data-back]"), next = run.querySelector<HTMLButtonElement>("[data-next]"), count = run.querySelector<HTMLElement>("[data-at]");
  if (steps.length < 2 || !back || !next) continue;
  let at = 0;
  const picks = steps.map((li, i) => {
    const heading = li.querySelector("h3")!, shown = li.querySelector<HTMLElement>("figure, .todo-shot");
    const pick = document.createElement("button");
    pick.type = "button";
    const n = document.createElement("span"), words = document.createElement("span");
    n.className = "n"; n.textContent = String(i + 1);
    words.className = "t"; words.append(...heading.childNodes); // the heading's own words, with the spans a pack renames
    pick.append(n, words);
    heading.append(pick);
    if (shown) { shown.id ||= `${run.closest("section")?.id ?? "run"}-step-${i + 1}`; pick.setAttribute("aria-controls", shown.id); }
    // Anywhere on a step's words picks it; the button is what the keyboard and a screen reader have.
    li.querySelector(".say")?.addEventListener("click", () => show(i));
    return pick;
  });

  function show(i: number, focus = false) {
    at = (i + steps.length) % steps.length;
    steps.forEach((li, n) => {
      if (n === at) li.setAttribute("aria-current", "step"); else li.removeAttribute("aria-current");
      picks[n].setAttribute("aria-expanded", String(n === at));
    });
    back!.disabled = at === 0;
    next!.textContent = at === steps.length - 1 ? "Again" : "Next";
    if (count) count.textContent = `${at + 1} of ${steps.length}`;
    if (focus) picks[at].focus();
  }

  back.addEventListener("click", () => show(Math.max(0, at - 1)));
  next.addEventListener("click", () => show(at + 1));
  run.addEventListener("keydown", (e) => {
    if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
    const to = e.key === "ArrowDown" || e.key === "ArrowRight" ? Math.min(steps.length - 1, at + 1) : e.key === "ArrowUp" || e.key === "ArrowLeft" ? Math.max(0, at - 1) : e.key === "Home" ? 0 : e.key === "End" ? steps.length - 1 : -1;
    if (to < 0) return;
    e.preventDefault();
    // From a heading the keyboard goes with the step; from Back or Next it stays on the button.
    show(to, picks.includes(document.activeElement as HTMLButtonElement));
  });
  run.classList.add("live");
  show(0);
}
