// Velocity's parts (app patches in scripts/parts-sync.ts): the bar in each of its states, the read-back's
// three answers, and the ring round a control.
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { ReadBack, VelocityBar, ringControl, type VelocityState } from "./parts.tsx";

afterEach(() => { cleanup(); vi.useRealTimers(); vi.restoreAllMocks(); document.body.innerHTML = ""; });

const KEY = "Ctrl+Alt+Space";
const bar = () => screen.getByRole("region", { name: "Velocity: Outrider" });
const field = () => screen.queryByRole("textbox", { name: "Type what you want the Outrider to do" }) as HTMLInputElement | null;
const heard = () => screen.queryByRole("group", { name: "What was heard" });

test("idle: the field, the key in a Kbd, the Talk button, and the crew member's ring", () => {
  const onTalk = vi.fn();
  render(<VelocityBar state="idle" keys={KEY} onTalk={onTalk} onAsk={() => {}} />);
  expect(bar().getAttribute("data-state")).toBe("idle");
  expect(field()).toBeTruthy();
  expect(heard()).toBeNull();
  expect(bar().querySelector(".pc-kbd")?.textContent).toBe(KEY);
  expect(bar().querySelector(".pc-vbar__hint")?.textContent).toBe(`Hold ${KEY} and say what you want, or type it.`);
  expect(screen.getByRole("img", { name: "Outrider" }).getAttribute("data-crew")).toBe("outrider");
  const talk = screen.getByRole("button", { name: "Talk to the Outrider" });
  expect(talk.className).toContain("pc-talk"); // dictation's Talk button, not a second one
  expect(talk.getAttribute("aria-pressed")).toBe("false");
  fireEvent.click(talk);
  expect(onTalk).toHaveBeenCalledTimes(1);
  expect(document.activeElement).toBe(document.body); // it never takes the keyboard by itself
});

test("a typed ask goes on Enter or the Ask button, trimmed, and the field empties", () => {
  const onAsk = vi.fn();
  render(<VelocityBar state="idle" onAsk={onAsk} />);
  const ask = screen.getByRole("button", { name: "Ask" }) as HTMLButtonElement;
  expect(ask.disabled).toBe(true);
  fireEvent.change(field()!, { target: { value: "  open orbit " } });
  fireEvent.keyDown(field()!, { key: "Enter" });
  expect(onAsk).toHaveBeenLastCalledWith("open orbit");
  expect(field()!.value).toBe("");
  fireEvent.keyDown(field()!, { key: "Enter" }); // nothing typed: nothing asked
  fireEvent.change(field()!, { target: { value: "show the terminal" } });
  fireEvent.click(ask);
  expect(onAsk).toHaveBeenLastCalledWith("show the terminal");
  expect(onAsk).toHaveBeenCalledTimes(2);
});

test("the caller may keep what's typed", () => {
  const onText = vi.fn(), onAsk = vi.fn();
  render(<VelocityBar state="idle" text="open orbit" onText={onText} onAsk={onAsk} />);
  fireEvent.change(field()!, { target: { value: "open orbit now" } });
  expect(onText).toHaveBeenCalledWith("open orbit now");
  fireEvent.keyDown(field()!, { key: "Enter" });
  expect(onAsk).toHaveBeenCalledWith("open orbit");
  expect(field()!.value).toBe("open orbit");
});

test("a refused microphone: the Talk button is off and says why, and the bar says to type", () => {
  const onTalk = vi.fn();
  render(<VelocityBar state="idle" keys={KEY} noMic="The microphone was refused." onTalk={onTalk} onAsk={() => {}} />);
  const talk = screen.getByRole("button", { name: "Talk to the Outrider" });
  expect(talk.getAttribute("aria-disabled")).toBe("true");
  expect(talk.getAttribute("title")).toBe("The microphone was refused.");
  expect(bar().querySelector(".pc-vbar__hint")?.textContent).toBe("The microphone was refused. Type what you want instead.");
  expect(field()!.disabled).toBe(false);
});

test("listening: the words so far in the field's place, the level, and how it ends", () => {
  const onStop = vi.fn();
  const { rerender } = render(<VelocityBar state="listening" keys={KEY} heard="" levels={[0, 0.5, 1]} onTalk={() => {}} onAsk={() => {}} onStop={onStop} />);
  expect(field()).toBeNull();
  expect(heard()!.textContent).toBe("Say what you want…");
  expect(screen.getByRole("status").textContent).toBe("Listening");
  const level = screen.getByRole("meter", { name: "Microphone level" });
  expect(level.getAttribute("aria-valuenow")).toBe("100");
  expect(screen.getByRole("status").contains(level)).toBe(false); // it moves many times a second
  expect(screen.getByRole("status").contains(heard())).toBe(false);
  expect(screen.getByRole("button", { name: "Talk to the Outrider" }).getAttribute("aria-pressed")).toBe("true");
  expect(bar().querySelector(".pc-vbar__hint")?.textContent).toBe(`Let go of ${KEY} when you're done.`);
  // Words arrive as you speak: the same box takes them.
  const box = heard();
  rerender(<VelocityBar state="listening" keys={KEY} heard="open the pull" levels={[0, 0.5, 1]} onTalk={() => {}} onAsk={() => {}} onStop={onStop} />);
  rerender(<VelocityBar state="listening" keys={KEY} heard="open the pull request view" levels={[0, 0.5, 1]} onTalk={() => {}} onAsk={() => {}} onStop={onStop} />);
  expect(heard()).toBe(box);
  expect(box!.textContent).toBe("open the pull request view");
  fireEvent.click(screen.getByRole("button", { name: /Cancel/ }));
  expect(onStop).toHaveBeenCalledTimes(1);
});

test("a tapped key and a listen the button began say their own way to end", () => {
  const { rerender } = render(<VelocityBar state="listening" keys={KEY} tap onTalk={() => {}} />);
  expect(bar().querySelector(".pc-vbar__hint")?.textContent).toBe(`Press ${KEY} again when you're done.`);
  rerender(<VelocityBar state="listening" keys={KEY} hint="Press the mic again when you're done." onTalk={() => {}} />);
  expect(bar().querySelector(".pc-vbar__hint")?.textContent).toBe("Press the mic again when you're done.");
});

test("working: said from the moment of letting go, with what was heard and a Stop", () => {
  const onStop = vi.fn();
  render(<VelocityBar state="working" keys={KEY} heard="review the open pull request" onTalk={() => {}} onAsk={() => {}} onStop={onStop} />);
  expect(screen.getByRole("status").textContent).toContain("Working");
  expect(heard()!.textContent).toBe("review the open pull request");
  expect(field()).toBeNull();
  expect(screen.getByRole("img", { name: "Outrider, working" })).toBeTruthy();
  expect(screen.getByRole("button", { name: "Talk to the Outrider" }).getAttribute("aria-busy")).toBe("true");
  fireEvent.click(screen.getByRole("button", { name: /Stop/ }));
  expect(onStop).toHaveBeenCalledTimes(1);
});

test("needs your yes: the bar holds a read-back, and offers no Stop of its own", () => {
  render(
    <VelocityBar state="confirm" heard="ask the quartermaster to review the pull request" onTalk={() => {}} onAsk={() => {}} onStop={() => {}}>
      <ReadBack to="the Quartermaster" words="Review the open pull request." onSend={() => {}} onCancel={() => {}} />
    </VelocityBar>,
  );
  expect(screen.getByRole("status").textContent).toBe("Needs your yes");
  expect(screen.getByRole("img", { name: "Outrider, held" })).toBeTruthy();
  expect(bar().contains(screen.getByRole("group", { name: "Send this to the Quartermaster:" }))).toBe(true);
  expect(screen.queryByRole("button", { name: /Stop/ })).toBeNull();
  expect(document.activeElement).toBe(document.body);
});

test("done: its line, what it heard, and the field back for the next ask", () => {
  render(<VelocityBar state="done" heard="open orbit" reply="Opened Orbit." onTalk={() => {}} onAsk={() => {}} />);
  const said = screen.getByRole("status");
  expect(said.querySelector(".pc-stamp--done")?.textContent).toBe("Done");
  expect(said.querySelector(".pc-vbar__reply")?.textContent).toBe("Opened Orbit.");
  expect(said.querySelector("q")?.textContent).toBe("open orbit");
  expect(field()).toBeTruthy();
});

test("an error is an alert, with its line and a way on", () => {
  render(<VelocityBar state="error" heard="open the hair view" reply="There's no view called hair." actions={<button type="button">Try again</button>} onAsk={() => {}} />);
  const said = screen.getByRole("alert");
  expect(said.querySelector(".pc-stamp--fail")?.textContent).toBe("Didn't work");
  expect(said.textContent).toContain("There's no view called hair.");
  expect(screen.getByRole("button", { name: "Try again" })).toBeTruthy();
});

test("off: it says so, and nothing can be asked", () => {
  render(<VelocityBar state="off" keys={KEY} onTalk={() => {}} onAsk={() => {}} />);
  expect(screen.getByRole("status").textContent).toBe("OffVelocity is off.");
  expect(field()!.disabled).toBe(true);
  expect((screen.getByRole("button", { name: "Talk to the Outrider" }) as HTMLButtonElement).disabled).toBe(true);
  expect(screen.getByRole("img", { name: "Outrider, off" })).toBeTruthy();
  expect(bar().querySelector(".pc-vbar__hint")).toBeNull();
});

test("the pack's name and picture for the crew member", () => {
  render(<VelocityBar state="idle" name="Pathfinder" mark={<span data-testid="mine" />} onTalk={() => {}} onAsk={() => {}} />);
  expect(screen.getByRole("region", { name: "Velocity: Pathfinder" })).toBeTruthy();
  expect(screen.getByTestId("mine")).toBeTruthy();
  expect(screen.getByRole("button", { name: "Talk to the Pathfinder" })).toBeTruthy();
  expect(screen.getByPlaceholderText("Ask the Pathfinder…")).toBeTruthy();
});

test("a name that takes no \"the\" is said without one: the placeholder, the field and the Talk button", () => {
  render(<VelocityBar state="idle" name="Turbo" called="Turbo" onTalk={() => {}} onAsk={() => {}} />);
  expect(screen.getByRole("button", { name: "Talk to Turbo" })).toBeTruthy();
  expect(screen.getByPlaceholderText("Ask Turbo…")).toBeTruthy();
  expect(screen.getByRole("textbox", { name: "Type what you want Turbo to do" })).toBeTruthy();
});

const STATES: VelocityState[] = ["idle", "listening", "working", "confirm", "done", "error", "off"];
test("every state draws, with nothing given but the state", () => {
  for (const state of STATES) {
    const { unmount } = render(<VelocityBar state={state} />);
    expect(bar().getAttribute("data-state")).toBe(state);
    unmount();
  }
});

test("read-back: the words and where they go, and what to say", () => {
  render(<ReadBack to="the Quartermaster" words="Review the open pull request." onSend={() => {}} onCancel={() => {}} />);
  const box = screen.getByRole("group", { name: "Send this to the Quartermaster:" });
  expect(box.querySelector("blockquote")?.textContent).toBe("Review the open pull request.");
  expect(box.querySelector(".pc-readback__say")?.textContent).toBe("Or say yes, change it or cancel.");
  expect(document.activeElement).toBe(document.body);
});

test("read-back: Send lets the words go as they stand", () => {
  const onSend = vi.fn(), onCancel = vi.fn();
  render(<ReadBack to="the Quartermaster" words="Review the open pull request." onSend={onSend} onCancel={onCancel} />);
  fireEvent.click(screen.getByRole("button", { name: "Send" }));
  expect(onSend).toHaveBeenCalledWith("Review the open pull request.");
  expect(onCancel).not.toHaveBeenCalled();
});

test("read-back: Cancel", () => {
  const onSend = vi.fn(), onCancel = vi.fn();
  render(<ReadBack to="the Quartermaster" words="Review the open pull request." onSend={onSend} onCancel={onCancel} />);
  fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
  expect(onCancel).toHaveBeenCalledTimes(1);
  expect(onSend).not.toHaveBeenCalled();
});

test("read-back: Change edits the words in place; Enter sends them, Esc goes back", () => {
  const onSend = vi.fn(), onEditing = vi.fn(), outer = vi.fn();
  render(<div onKeyDown={outer}><ReadBack to="the Quartermaster" words="Review the open pull request." onSend={onSend} onCancel={() => {}} onEditing={onEditing} /></div>);
  fireEvent.click(screen.getByRole("button", { name: "Change" }));
  expect(onEditing).toHaveBeenLastCalledWith(true);
  const edit = screen.getByRole("textbox", { name: "Send this to the Quartermaster:" }) as HTMLTextAreaElement;
  expect(edit.value).toBe("Review the open pull request.");
  expect(document.activeElement).toBe(edit);
  expect(screen.queryByRole("button", { name: "Change" })).toBeNull();
  // Esc goes back to the words as they were, and is the box's alone.
  fireEvent.change(edit, { target: { value: "Something else" } });
  fireEvent.keyDown(edit, { key: "Escape" });
  expect(outer).not.toHaveBeenCalled();
  expect(onEditing).toHaveBeenLastCalledWith(false);
  expect(screen.getByText("Review the open pull request.").tagName).toBe("BLOCKQUOTE");
  // Changed, then Enter.
  fireEvent.click(screen.getByRole("button", { name: "Change" }));
  const again = screen.getByRole("textbox") as HTMLTextAreaElement;
  expect(again.value).toBe("Review the open pull request.");
  fireEvent.change(again, { target: { value: " Review pull request 829. " } });
  fireEvent.keyDown(again, { key: "Enter", shiftKey: true }); // a new line, not a send
  expect(onSend).not.toHaveBeenCalled();
  fireEvent.keyDown(again, { key: "Enter" });
  expect(onSend).toHaveBeenCalledWith("Review pull request 829.");
});

test("read-back: changed words go by the button too, and empty ones don't go", () => {
  const onSend = vi.fn();
  render(<ReadBack to="the Quartermaster" words="Review it." onSend={onSend} onCancel={() => {}} />);
  fireEvent.click(screen.getByRole("button", { name: "Change" }));
  fireEvent.change(screen.getByRole("textbox"), { target: { value: "   " } });
  expect((screen.getByRole("button", { name: "Send" }) as HTMLButtonElement).disabled).toBe(true);
  fireEvent.change(screen.getByRole("textbox"), { target: { value: "Review it today." } });
  fireEvent.click(screen.getByRole("button", { name: "Send" }));
  expect(onSend).toHaveBeenCalledWith("Review it today.");
  fireEvent.click(screen.getByRole("button", { name: "Back" }));
  expect(screen.getByRole("button", { name: "Change" })).toBeTruthy();
});

test("read-back: the caller can open the box (a spoken \"change it\")", () => {
  const { rerender } = render(<ReadBack to="the Quartermaster" words="Review it." editing={false} onSend={() => {}} onCancel={() => {}} />);
  expect(screen.queryByRole("textbox")).toBeNull();
  rerender(<ReadBack to="the Quartermaster" words="Review it." editing onSend={() => {}} onCancel={() => {}} />);
  expect(document.activeElement).toBe(screen.getByRole("textbox"));
});

test("read-back: an answer, its own words to say, busy, and a problem", () => {
  const onSend = vi.fn();
  const { rerender } = render(<ReadBack kind="answer" to="the Artificer's question" words="Yes." say={{ send: "send it" }} onSend={onSend} onCancel={() => {}} />);
  const box = screen.getByRole("group", { name: "Answer the Artificer's question with:" });
  expect(box.querySelector(".pc-readback__say")?.textContent).toBe("Or say send it, change it or cancel.");
  expect(screen.getByRole("button", { name: "Answer" })).toBeTruthy();
  rerender(<ReadBack kind="answer" to="the Artificer's question" words="Yes." say={false} busy error="The outpost didn't answer." onSend={onSend} onCancel={() => {}} />);
  expect(box.querySelector(".pc-readback__say")).toBeNull();
  expect(screen.getByRole("alert").textContent).toBe("The outpost didn't answer.");
  for (const name of ["Answer", "Change", "Cancel"]) expect((screen.getByRole("button", { name }) as HTMLButtonElement).disabled).toBe(true);
  fireEvent.click(screen.getByRole("button", { name: "Answer" }));
  expect(onSend).not.toHaveBeenCalled();
});

// jsdom lays nothing out: give a control a place on the page.
function control(id: string, at = { left: 40, top: 20, width: 100, height: 30 }) {
  const el = document.createElement("button");
  el.id = id;
  el.getBoundingClientRect = () => ({ ...at, right: at.left + at.width, bottom: at.top + at.height, x: at.left, y: at.top, toJSON: () => at }) as DOMRect;
  document.body.appendChild(el);
  return el;
}
const motion = (reduced: boolean) => vi.stubGlobal("matchMedia", (q: string) => ({ matches: reduced && q.includes("reduce"), addEventListener() {}, removeEventListener() {} }));
const rings = () => document.querySelectorAll(".pc-ring");

test("the ring is drawn round a control, over the page, and goes after its moment", () => {
  vi.useFakeTimers();
  motion(false);
  const el = control("orbit");
  const before = document.body.children.length;
  ringControl(el, { ms: 500 });
  const ring = rings()[0] as HTMLElement;
  expect(ring.parentElement).toBe(document.body); // not in the control or beside it: the layout stays as it was
  expect(document.body.children.length).toBe(before + 1);
  expect(ring.getAttribute("aria-hidden")).toBe("true");
  expect([ring.style.left, ring.style.top, ring.style.width, ring.style.height]).toEqual(["37px", "17px", "106px", "36px"]);
  expect(ring.style.getPropertyValue("--c")).toBe("var(--c-outrider)");
  expect(ring.dataset.still).toBeUndefined();
  vi.advanceTimersByTime(499);
  expect(rings().length).toBe(1);
  vi.advanceTimersByTime(2);
  expect(rings().length).toBe(0);
  vi.unstubAllGlobals();
});

test("the ring takes a selector, one at a time, and can be cleared early", () => {
  vi.useFakeTimers();
  motion(false);
  control("a");
  control("b", { left: 200, top: 20, width: 50, height: 50 });
  ringControl("#a");
  const off = ringControl("#b", { crew: "scout" });
  expect(rings().length).toBe(1);
  expect((rings()[0] as HTMLElement).style.left).toBe("197px");
  expect((rings()[0] as HTMLElement).style.getPropertyValue("--c")).toBe("var(--c-scout)");
  off();
  expect(rings().length).toBe(0);
  vi.advanceTimersByTime(2000); // the first one's timer and the second's are both spent
  expect(rings().length).toBe(0);
  vi.unstubAllGlobals();
});

test("with reduced motion the ring stands still, and still goes", () => {
  vi.useFakeTimers();
  motion(true);
  ringControl(control("a"));
  expect((rings()[0] as HTMLElement).dataset.still).toBe("");
  expect((rings()[0] as HTMLElement).style.animationDelay).toBe("");
  vi.advanceTimersByTime(901);
  expect(rings().length).toBe(0);
  vi.unstubAllGlobals();
});

test("nothing to ring: no control, a bad selector, one that isn't on show, one that has gone", () => {
  vi.useFakeTimers();
  motion(false);
  ringControl(null);
  ringControl("#nobody");
  ringControl("][");
  ringControl(control("hidden", { left: 0, top: 0, width: 0, height: 0 }));
  ringControl(document.createElement("button")); // never put on the page
  expect(rings().length).toBe(0);
  const el = control("going");
  ringControl(el, { ms: 5000 });
  expect(rings().length).toBe(1);
  el.remove();
  vi.advanceTimersByTime(50); // the next frame finds it gone
  expect(rings().length).toBe(0);
  vi.unstubAllGlobals();
});
