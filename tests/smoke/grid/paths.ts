// The three ways a crew member runs, and what puts a throwaway outpost on each with no real model.
//
//   api          the API loop (agent.service.ts with the Anthropic SDK): the outpost is given the
//                stand-in model's address as its API, as in the smoke run.
//   claude-code  your Claude subscription, through Claude Code (claude-code.provider.ts). The
//                outpost starts the CLI through the Agent SDK, as it starts yours. Here the CLI is
//                the real one, the build the SDK ships with (node_modules/@anthropic-ai/
//                claude-agent-sdk-<system>/claude), started through a small script that says it
//                is signed in, gives it a config folder of its own in the temp folder and points
//                it at the stand-in model with a made-up key. So the SDK, the CLI, its MCP session
//                with the camp's tools and its process are all real; your account, your settings
//                and the network are not touched, and nothing is spent.
//   acp          a runner (acp.provider.ts): the Copilot CLI's place is taken by runner.mjs, a
//                small agent loop that speaks the protocol and asks the stand-in model. The
//                outpost checks it as it checks a real runner before it runs it (Settings →
//                Models → Check again), and the Quartermaster and the Artificer are both put on it.
//
// Each CLI started for a run adds its pid to a file, so a cell can see that none outlives its run.

import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { SmokeFailure, type Throwaway } from "../throwaway.ts";

export type PathId = "api" | "claude-code" | "acp";
export const PATHS: PathId[] = ["api", "claude-code", "acp"];
export const PATH_NAMES: Record<PathId, string> = { api: "the API loop", "claude-code": "Claude Code", acp: "an ACP runner" };

export type PathSetup = {
  id: PathId;
  env: Record<string, string>;
  // Why this path can't be walked here, if it can't.
  skip?: string;
  // Once the outpost is up: what its settings need before a task is sent.
  ready: (t: Throwaway) => Promise<void>;
  // The CLIs started for runs so far that are still running.
  alive: () => number[];
  close: () => void;
};

const alive = (pid: number) => { try { process.kill(pid, 0); return true; } catch { return false; } };
const pidsIn = (file: string): number[] => { try { return readFileSync(file, "utf8").split("\n").map((l) => Number(l.trim().split(" ")[0])).filter((n) => Number.isInteger(n) && n > 0); } catch { return []; } };
const here = dirname(fileURLToPath(import.meta.url));

// The Claude Code CLI the Agent SDK ships for this system, if it's installed here.
function bundledClaude(): string | null {
  const require = createRequire(import.meta.url);
  for (const suffix of ["", "-musl"]) {
    try {
      const bin = join(dirname(require.resolve(`@anthropic-ai/claude-agent-sdk-${process.platform}-${process.arch}${suffix}/package.json`)), "claude");
      if (existsSync(bin)) return bin;
    } catch { /* not this one */ }
  }
  return null;
}

export function setUpPath(id: PathId, modelUrl: string): PathSetup {
  const tmp = realpathSync.native(mkdtempSync(join(tmpdir(), "outpost-grid-")));
  const close = () => rmSync(tmp, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
  // Whatever key is in the shell this was started from never reaches a model: every path gets the made-up one.
  const model = { ANTHROPIC_API_KEY: "grid-key-not-real", ANTHROPIC_BASE_URL: modelUrl, OUTPOST_RULE_SAMPLE: "0" };
  const script = (name: string, text: string) => { const file = join(tmp, name); writeFileSync(file, text); chmodSync(file, 0o755); return file; };

  if (id === "api") return { id, env: { ...model, CAMP_RUNTIME: "api" }, ready: async () => {}, alive: () => [], close };

  if (id === "claude-code") {
    const bin = bundledClaude();
    const pids = join(tmp, "claude.pids");
    mkdirSync(join(tmp, "claude-config"));
    // Only a session started for a run is noted: it is the one given a turn limit. (The outpost
    // also opens a session, and closes it, to read the plan's usage; that one isn't a run's.)
    const shim = script("claude", `#!/bin/sh
case "$1" in
  --version) echo "2.1.341 (Claude Code)"; exit 0 ;;
  auth) echo '{"loggedIn":true,"authMethod":"claude.ai","apiProvider":"firstParty","subscriptionType":"max"}'; exit 0 ;;
esac
case " $* " in *" --max-turns="*) echo "$$" >> "${pids}" ;; esac
export ANTHROPIC_BASE_URL="${modelUrl}" ANTHROPIC_API_KEY="grid-key-not-real" CLAUDE_CONFIG_DIR="${join(tmp, "claude-config")}"
exec "${bin}" "$@"
`);
    return {
      id, env: { ...model, CAMP_RUNTIME: "claude-code", CLAUDE_CODE_EXECUTABLE: shim },
      ...(bin ? {} : { skip: `the Claude Code CLI the Agent SDK ships isn't installed for this system (${process.platform}-${process.arch})` }),
      ready: async () => {}, alive: () => pidsIn(pids).filter(alive), close,
    };
  }

  const pids = join(tmp, "runner.pids");
  const shim = script("copilot", `#!/bin/sh\nexec "${process.execPath}" "${join(here, "runner.mjs")}" "$@"\n`);
  return {
    id, env: { ...model, CAMP_RUNTIME: "api", COPILOT_CLI_EXECUTABLE: shim, GRID_MODEL_URL: modelUrl, GRID_RUNNER_PIDS: pids },
    // The runner is switched on, checked the way Settings → Models checks it, and given the whole crew that the job uses.
    async ready(t) {
      const on = await t.outpost.post("/api/runners/set", { id: "copilot", on: true });
      if (on.status !== 200) throw new SmokeFailure(`the runner couldn't be switched on\n      found: ${JSON.stringify(on).slice(0, 400)}`);
      const checked = await t.outpost.post("/api/runners/check", { id: "copilot" });
      const r = checked.body?.runner;
      if (checked.status !== 200 || !r?.ready || !r?.selfTest?.ok) throw new SmokeFailure(`the stand-in runner didn't pass the outpost's check of a runner\n      found: ${JSON.stringify(checked).slice(0, 900)}`);
      const model = r.models?.[0]?.id;
      for (const who of ["quartermaster", "artificer"]) {
        const set = await t.outpost.post("/api/agents", { id: who, model });
        if (set.status !== 200) throw new SmokeFailure(`${who} couldn't be put on the runner's model ${model}\n      found: ${JSON.stringify(set).slice(0, 400)}`);
      }
    },
    alive: () => pidsIn(pids).filter(alive), close,
  };
}
