// Settings → Notifications: the chime that goes with a notification.
import { cleanup, fireEvent, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { show, stubPosts } from "./settings.fixtures.tsx";

beforeEach(stubPosts);
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

test("the notification sound row shows once notifications are on: a switch kept in this browser, and buttons to hear each chime", () => {
  localStorage.clear();
  show("notifications");
  expect(screen.queryByText("Notification sound")).toBeNull(); // jsdom has no notifications: nothing to add a sound to

  cleanup();
  const started: number[] = [];
  vi.stubGlobal("Notification", class { static permission = "granted"; });
  const node = () => ({ connect: (d: unknown) => d });
  const param = () => ({ value: 0, setValueAtTime: () => {}, exponentialRampToValueAtTime: () => {} });
  vi.stubGlobal("AudioContext", class {
    state = "running"; currentTime = 0; destination = {}; sampleRate = 8000;
    createOscillator() { const o = { ...node(), frequency: param(), start: () => started.push(o.frequency.value), stop: () => {} }; return o; }
    createGain() { return { ...node(), gain: param() }; }
    createBiquadFilter() { return { ...node(), frequency: param(), Q: param() }; }
    createWaveShaper() { return node(); }
    createStereoPanner() { return { ...node(), pan: param() }; }
    createConvolver() { return node(); }
    createBufferSource() { return { ...node(), start: () => {} }; }
    createBuffer(_channels: number, length: number) { return { getChannelData: () => new Float32Array(length) }; }
    createDynamicsCompressor() { return { ...node(), threshold: param(), knee: param(), ratio: param(), attack: param(), release: param() }; }
    createDelay() { return { ...node(), delayTime: param() }; }
    createChannelMerger() { return node(); }
  });
  show("notifications");
  const row = screen.getByText("Notification sound").closest(".pc-setrow") as HTMLElement;
  const box = within(row).getByRole("checkbox");
  expect(box).toHaveProperty("checked", true); // on by default

  fireEvent.click(box);
  expect(localStorage.getItem("camp-notify-sound")).toBe("off");
  expect(within(row).getByRole("checkbox")).toHaveProperty("checked", false);
  expect(started).toEqual([]); // switching off is silent

  fireEvent.click(within(row).getByRole("button", { name: "Failed" }));
  expect(started.length).toBeGreaterThan(0); // the preview plays even with the sound off
  localStorage.clear();
});
