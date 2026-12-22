// Which decorations have a scene, and each one's pack loaded only when it's wanted, once.
import { act, renderHook } from "@testing-library/react";
import { expect, test, vi } from "vitest";
import { RETRY_MS } from "../services/build.service.ts";
import { hasScene, loadPack, usePack } from "./packs.ts";

test("Winter, New Year, Autumn, Spring and Halloween have a scene; the arcade (its own stack), none at all and anything else don't", () => {
  expect(["winter", "newyear", "autumn", "halloween", "spring", "arcade", "", null, undefined, "toString"].map(hasScene)).toEqual([true, true, true, true, true, false, false, false, false, false]);
});

test("a pack is loaded when it's first wanted, and is the same one after", async () => {
  const { result, rerender } = renderHook(({ id }) => usePack(id), { initialProps: { id: null as string | null } });
  expect(result.current).toBeNull();
  rerender({ id: "newyear" });
  expect(result.current).toBeNull(); // (on its way)
  await act(() => loadPack("newyear"));
  expect(result.current?.id).toBe("newyear");
  expect(await loadPack("newyear")).toBe(result.current);
  rerender({ id: "arcade" });
  expect(result.current).toBeNull();
  expect(await loadPack("arcade")).toBeNull();
});

test("a pack that couldn't be fetched is asked for once more a minute later, and no more than that", async () => {
  vi.useFakeTimers();
  let asked = 0, there = false;
  vi.doMock("./spring/pack.ts", () => { asked++; if (!there) throw new Error("no file"); return { SPRING: { id: "spring" } }; });
  const pass = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); await vi.dynamicImportSettled(); });
  const first = renderHook(() => usePack("spring"));
  await pass(0);
  expect(asked).toBe(1);
  await pass(RETRY_MS);
  expect(asked).toBe(2);
  await pass(RETRY_MS * 5);
  expect(asked).toBe(2);
  first.unmount();
  const second = renderHook(() => usePack("spring"));
  await pass(0);
  there = true;
  await pass(RETRY_MS);
  expect(second.result.current?.id).toBe("spring");
  vi.doUnmock("./spring/pack.ts");
  vi.useRealTimers();
});
