// A nearly full disk, as far as it can be had without root.
//
// macOS: a disk image of its own (hdiutil, which needs no root), mounted in the soak's folder.
// The throwaway outpost is made on it, so filling the image fills the outpost's disk and nothing
// else: the machine's own disk, the chart's log and the soak's records stay where they are. It's
// a sparse image, so it takes only what is written to it, and it's detached and removed at the end.
//
// Linux: a small file system of its own needs root (a loop mount or a tmpfs), so the soak can't
// make one here, and filling the real disk would fill it for everything else on the machine too.
// On Linux the fault is skipped and the run says so. The NUC runbook (notes) does it by hand.

import { execFileSync } from "node:child_process";
import { closeSync, existsSync, mkdirSync, openSync, rmSync, statfsSync, writeSync } from "node:fs";
import { join } from "node:path";

export type SmallDisk = { path: string; fill: (leaveBytes: number) => number; free: () => void; detach: () => void; freeBytes: () => number };

export function smallDisk(dir: string, sizeMb = 1024): SmallDisk | { why: string } {
  if (process.platform !== "darwin") return { why: "a small file system of its own needs root on Linux (a loop mount or a tmpfs), so the full-disk fault is skipped here" };
  const image = join(dir, "soakdisk.sparseimage");
  const path = join(dir, "disk");
  mkdirSync(path, { recursive: true });
  try {
    execFileSync("hdiutil", ["create", "-quiet", "-size", `${sizeMb}m`, "-type", "SPARSE", "-fs", "HFS+", "-volname", "soakdisk", image]);
    execFileSync("hdiutil", ["attach", "-quiet", "-nobrowse", "-noverify", "-mountpoint", path, image]);
  } catch (e: any) {
    return { why: `hdiutil couldn't make or mount a disk image (${String(e?.stderr ?? e?.message ?? e).trim().slice(0, 200)})` };
  }
  const filler = join(path, ".soak-filler");
  const freeBytes = () => { const s = statfsSync(path); return s.bavail * s.bsize; };
  return {
    path,
    freeBytes,
    // Writes a file until only about `leaveBytes` are left. Answers with how much is left.
    fill(leaveBytes) {
      const fd = openSync(filler, "a");
      const block = Buffer.alloc(1 << 20, 0x5a);
      try {
        for (let left = freeBytes(); left > leaveBytes; left = freeBytes()) {
          const n = Math.min(block.length, left - leaveBytes);
          if (n < 4096) break;
          writeSync(fd, block, 0, n);
        }
      } catch { /* full already */ } finally { closeSync(fd); }
      return freeBytes();
    },
    free() { rmSync(filler, { force: true }); },
    detach() {
      for (const args of [["detach", "-quiet", path], ["detach", "-quiet", "-force", path]]) {
        try { execFileSync("hdiutil", args); break; } catch { /* busy: try once more with force */ }
      }
      if (existsSync(image)) rmSync(image, { force: true });
    },
  };
}
