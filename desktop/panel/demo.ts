// A made-up state, for looking at the panel on a machine without the jobs (npm run panel -- --demo)
// and for its tests. Nothing in it is read from anywhere.

import type { PanelState } from "./state.ts";

export function demoState(now = Date.now()): PanelState {
  const h = 3_600_000;
  return {
    host: "op-nuc",
    at: now,
    units: [
      { id: "app.outpostmae.chart.service", role: "chart", active: "active", sub: "running", since: now - 3.2 * h, dir: "/home/mae/code/the-outpost" },
      { id: "app.outpostmae.camp.service", role: "camp", active: "inactive", sub: "dead", since: null, dir: "/home/mae/code/the-outpost" },
      { id: "app.outpostmae.tunnel.service", role: "tunnel", active: "active", sub: "running", since: now - 3.5 * h, dir: "/home/mae/code/the-outpost" },
    ],
    port: 4700,
    answering: true,
    code: {
      branch: "main", upstream: "origin/main", head: "0189b59e1a2b", running: "8f71138a3c4d", behind: 2, ahead: 0,
      commits: [
        { sha: "a1b2c3d4e5f6", subject: "A panel for the box that runs Outpost (#520)", when: new Date(now - h).toISOString() },
        { sha: "b2c3d4e5f6a1", subject: "Keep the chart's log when it starts again (#519)", when: new Date(now - 2 * h).toISOString() },
      ],
      checked: new Date(now - 4 * 60_000).toISOString(), restart: true, canRestart: true,
    },
    outposts: [
      { id: "meltwater", name: "Meltwater", port: 4747, dir: "/home/mae/code/the-outpost", running: true, starting: false, ours: true, runs: ["Fix the Dock icon on quit"], queued: 1 },
      { id: "mainframe", name: "Mainframe", port: 4749, dir: "/home/mae/Outposts/mainframe", running: true, starting: false, ours: true, runs: [], queued: 0 },
      { id: "drift", name: "Drift", port: 4751, dir: "/home/mae/Outposts/drift", running: false, starting: false, ours: false, runs: [], queued: 0 },
    ],
    machine: { load: 0.6, cores: 8, memUsed: 3.1 * 2 ** 30, memTotal: 16 * 2 ** 30, diskUsed: 41, diskTotal: 100, tempC: 52, upMs: 26 * h },
    doing: "",
    said: null,
  };
}
