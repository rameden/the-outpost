// Which decorations have a scene, and each one's pack loaded only when it's wanted, once.
import { act, renderHook } from "@testing-library/react";
import { expect, test } from "vitest";
import { hasScene, loadPack, usePack } from "./packs.ts";

test("Winter and New Year have a scene; the others, and none at all, don't", () => {
  expect(["winter", "newyear", "halloween", "", null, undefined, "toString"].map(hasScene)).toEqual([true, true, false, false, false, false, false]);
});

test("a pack is loaded when it's first wanted, and is the same one after", async () => {
  const { result, rerender } = renderHook(({ id }) => usePack(id), { initialProps: { id: null as string | null } });
  expect(result.current).toBeNull();
  rerender({ id: "newyear" });
  expect(result.current).toBeNull(); // (on its way)
  await act(() => loadPack("newyear"));
  expect(result.current?.id).toBe("newyear");
  expect(await loadPack("newyear")).toBe(result.current);
  rerender({ id: "halloween" });
  expect(result.current).toBeNull();
  expect(await loadPack("halloween")).toBeNull();
});
