// The routes that serve a file out of one of the camp's folders (a crew member's outputs, the
// wiki, the uploads) follow no symlink out of it: one planted there (by an unpacked folder, or by
// a run) would otherwise hand a signed-in page any file on the machine. A link that stays inside
// the folder is still read.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { enterSandbox, NEEDS_POSIX } from "../helpers/sandbox.ts";
import { startRouteServer } from "../helpers/route-server.ts";

const camp = enterSandbox("routes-symlinks");
const s = await startRouteServer(camp);

// What's outside every one of those folders: a note and a picture beside the camp's own files.
const secret = join(camp, "elsewhere", "secret.md");
const picture = join(camp, "elsewhere", "secret.png");
writeFileSync(secret, "not for the page");
writeFileSync(picture, "not a picture either");

test("a symlink in a served folder is read only where it stays inside the folder", { skip: NEEDS_POSIX }, async () => {
  const folders: [dir: string, ask: (name: string) => string, inside: string, out: string][] = [
    [join("camp", "agents", "scout", "outputs"), (n) => `/api/agent/output?id=scout&path=${encodeURIComponent(join("camp", "agents", "scout", "outputs", n))}`, "note.md", secret],
    [join("camp", "wiki"), (n) => `/api/wiki?path=${encodeURIComponent(join("camp", "wiki", n))}`, "note.md", secret],
    [join("camp", "uploads"), (n) => `/api/upload?path=${encodeURIComponent(join("camp", "uploads", n))}`, "shot.png", picture],
  ];
  for (const [dir, ask, name, out] of folders) {
    const ext = name.slice(name.lastIndexOf("."));
    mkdirSync(join(camp, dir, "sub"), { recursive: true });
    writeFileSync(join(camp, dir, name), "kept here");
    symlinkSync(join(camp, dir, name), join(camp, dir, `same${ext}`));          // stays inside
    symlinkSync(out, join(camp, dir, `out${ext}`));                              // a file outside
    symlinkSync(join(camp, "elsewhere"), join(camp, dir, "sub", "away"));        // a folder outside
    assert.equal((await s.get(ask(name))).status, 200, `${dir}: the file itself`);
    assert.equal((await s.get(ask(`same${ext}`))).status, 200, `${dir}: a link to it`);
    for (const planted of [`out${ext}`, join("sub", "away", `secret${ext}`)]) {
      const r = await s.get(ask(planted));
      assert.equal(r.status, 404, `${dir}/${planted} was followed out of the folder`);
      assert.doesNotMatch(r.text, /not for the page|not a picture/);
    }
    assert.equal((await s.get(ask(`nothing${ext}`))).status, 404, `${dir}: a file that isn't there`);
  }
});
