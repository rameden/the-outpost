// What the message box does with something too big for it: text pasted at length goes in as a
// file (with an Undo), a file over the page's cap is turned down with what to do instead, and in
// the desktop app a big file or a folder is attached where it is, not copied.
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { createRef } from "react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { createFeedStore } from "../feed/store.ts";
import type { CampState } from "../types/camp.ts";
import { Composer, type ComposerHandle } from "./Composer.tsx";
import { forgetModelLists } from "../hooks/useModelList.ts";
import { IN_PLACE_OVER, MAX_FILE } from "../services/upload.service.ts";
import { LONG_PASTE } from "../utils/longpaste.ts";

type Call = { url: string; headers: Record<string, string>; body: unknown };
const calls: Call[] = [];
let uploadFails = false;
const to = (url: string) => calls.filter((c) => c.url === url);
beforeEach(() => {
  calls.length = 0; uploadFails = false;
  localStorage.clear();
  forgetModelLists();
  vi.stubGlobal("fetch", vi.fn((url: string, init?: RequestInit) => {
    const headers = (init?.headers ?? {}) as Record<string, string>;
    const json = (body: unknown, status = 200) => Promise.resolve(new Response(JSON.stringify(body), { status }));
    if (url === "/api/upload") {
      calls.push({ url, headers, body: init?.body });
      if (uploadFails) return json({ error: "No room." }, 500);
      const name = decodeURIComponent(headers["x-upload-name"]);
      return json({ path: `camp/uploads/b1/${name}`, name, size: (init!.body as File).size, batch: "b1", image: false });
    }
    if (url === "/api/upload/path" || url === "/api/send") {
      const body = JSON.parse(String(init?.body));
      calls.push({ url, headers, body });
      if (url === "/api/send") return json({ ok: true, id: "run0", position: 0, attached: body.attachments.length, thread: "t0" });
      return body.path.endsWith("/gone.bin") ? json({ error: `${body.path} isn't there.` }, 400)
        : json({ path: body.path, name: body.path.split("/").pop(), kind: body.path.endsWith("/site") ? "folder" : "file" });
    }
    return json(url === "/api/repos" ? { repos: [] } : { live: true, models: [], files: [] });
  }));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const S = { characters: [], links: [], running: [], queued: [], parallel: 3, pausedUntil: null, runtime: "api", providers: [],
  history: { projects: [{ id: "general", name: "General" }], conversations: [] } } as unknown as CampState;

function setup() {
  const ref = createRef<ComposerHandle>();
  const view = render(<Composer ref={ref} S={S} store={createFeedStore()} refresh={() => {}} patch={() => {}} onSent={vi.fn()} context={{ placeholder: "Ask…" }} draftKey="new:" />);
  const box = () => screen.getByRole("textbox");
  const paste = (text: string) => fireEvent.paste(box(), { clipboardData: { files: [], getData: (type: string) => (type === "text/plain" ? text : "") } });
  const drop = (dataTransfer: object) => fireEvent.drop(view.container.querySelector(".composer")!, { dataTransfer: { types: ["Files"], ...dataTransfer } });
  const submit = () => fireEvent.submit(view.container.querySelector("form.composer-form")!);
  return { ref, box, paste, drop, submit, container: view.container };
}
// A file that says it's this big, without being it.
const sized = (name: string, size: number) => Object.defineProperty(new File(["x"], name), "size", { value: size });
const desktop = (paths: Map<File, string>) => vi.stubGlobal("outpostDesktop", { pathForFile: (f: File) => paths.get(f) ?? "" });

test("a long paste goes in as a file, not into the box", async () => {
  const { box, paste, submit, ref } = setup();
  const long = "log line\n".repeat(LONG_PASTE / 9 + 1);
  paste(long);
  await waitFor(() => expect(to("/api/upload").length).toBe(1));
  const sent = to("/api/upload")[0];
  expect(sent.headers["content-type"]).toBe("application/octet-stream");
  expect(decodeURIComponent(sent.headers["x-upload-name"])).toMatch(/^pasted-\d{8}-\d{6}\.txt$/);
  expect(await (sent.body as File).text()).toBe(long);
  expect(box().textContent).toBe("");
  expect((await screen.findByRole("status")).textContent).toMatch(/a lot to paste \(20k characters\), so it's attached as a file/);
  await screen.findByText(/^pasted-\d{8}-\d{6}\.txt$/);
  act(() => ref.current!.setText("What went wrong here?"));
  submit();
  await waitFor(() => expect(to("/api/send").length).toBe(1));
  expect((to("/api/send")[0].body as any).attachments).toEqual([expect.objectContaining({ kind: "file", path: expect.stringMatching(/^camp\/uploads\/b1\/pasted-/) })]);
  await waitFor(() => expect(screen.queryByRole("status")).toBeNull());
});

test("Undo puts the long paste in the message after all", async () => {
  const { box, paste, submit } = setup();
  const long = "x".repeat(LONG_PASTE + 1);
  paste(long);
  fireEvent.click(await screen.findByRole("button", { name: "Undo" }));
  await waitFor(() => expect(box().textContent).toBe(long));
  expect(screen.queryByRole("status")).toBeNull();
  expect(screen.queryByText(/^pasted-/)).toBeNull();
  submit();
  await waitFor(() => expect(to("/api/send").length).toBe(1));
  expect(to("/api/send")[0].body).toMatchObject({ text: long, attachments: [] });
});

test("a paste that isn't long, and one that can't be saved, is pasted as ever", async () => {
  const { box, paste } = setup();
  expect(paste("x".repeat(LONG_PASTE))).toBe(true); // not taken: the box pastes it itself
  expect(to("/api/upload").length).toBe(0);
  uploadFails = true;
  const long = "y".repeat(LONG_PASTE + 1);
  paste(long);
  await waitFor(() => expect(box().textContent).toBe(long));
  expect(screen.queryByRole("status")).toBeNull();
  expect(screen.queryByText(/^pasted-/)).toBeNull();
});

test("a file over the cap is turned down, with what to do instead", async () => {
  const { drop } = setup();
  drop({ files: [sized("dump.sql", MAX_FILE + 1)] });
  await screen.findByText(/dump\.sql is over 1 GB.*@.*desktop app/);
  expect(to("/api/upload").length).toBe(0);
});

test("in the desktop app a big file is attached where it is; a small one is still sent", async () => {
  const big = sized("capture.mov", IN_PLACE_OVER + 1);
  const small = new File(["hi"], "note.txt");
  desktop(new Map([[big, "/Users/me/Movies/capture.mov"], [small, "/Users/me/note.txt"]]));
  const { drop, submit, ref } = setup();
  drop({ files: [big, small] });
  await waitFor(() => expect(to("/api/upload/path").length + to("/api/upload").length).toBe(2));
  expect(to("/api/upload/path")[0].body).toEqual({ path: "/Users/me/Movies/capture.mov" });
  expect(decodeURIComponent(to("/api/upload")[0].headers["x-upload-name"])).toBe("note.txt");
  act(() => ref.current!.setText("Watch this"));
  submit();
  await waitFor(() => expect(to("/api/send").length).toBe(1));
  expect((to("/api/send")[0].body as any).attachments).toEqual([
    expect.objectContaining({ kind: "file", name: "capture.mov", path: "/Users/me/Movies/capture.mov" }),
    expect.objectContaining({ kind: "file", name: "note.txt", path: "camp/uploads/b1/note.txt" }),
  ]);
});

test("in the desktop app a dropped folder goes in where it is, and one that can't be read says why", async () => {
  const folder = new File([], "site");
  const gone = sized("gone.bin", IN_PLACE_OVER + 1);
  desktop(new Map([[folder, "/Users/me/site"], [gone, "/Users/me/gone.bin"]]));
  const { drop, submit, ref } = setup();
  drop({ files: [folder], items: [{ kind: "file", webkitGetAsEntry: () => ({ isDirectory: true }), getAsFile: () => folder }] });
  await waitFor(() => expect(to("/api/upload/path").length).toBe(1));
  await screen.findByText("site");
  drop({ files: [gone] });
  await screen.findByText("/Users/me/gone.bin isn't there.");
  act(() => ref.current!.setText("Look"));
  submit();
  await waitFor(() => expect(to("/api/send").length).toBe(1));
  expect((to("/api/send")[0].body as any).attachments).toEqual([expect.objectContaining({ kind: "folder", name: "site", path: "/Users/me/site" })]);
  expect(to("/api/upload").length).toBe(0);
});

test("in a browser a big file is sent like any other", async () => {
  const { drop } = setup();
  drop({ files: [sized("capture.mov", IN_PLACE_OVER + 1)] });
  await waitFor(() => expect(to("/api/upload").length).toBe(1));
  expect(to("/api/upload/path").length).toBe(0);
});
