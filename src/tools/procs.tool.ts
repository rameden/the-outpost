// The tools a crew member works with its background processes by (procs.service.ts): what bash
// started with background: true. Each sees the processes of its own run, its teammates' included
// (the Test Pilot checks the server the Artificer started), and nobody else's. None of them is
// journaled (oplog.service.ts): reading output again, or stopping something already stopped, is harmless.

import type { Tool } from "./tools.tool.js";
import { w } from "../services/crew/words.service.js";
import { displayPath } from "./tools.tool.js";
import { currentExpeditionId, currentSignal } from "../services/run/context.service.js";
import { WAIT_MAX_SEC, describeEnd, endedOnRestart, endedOnRestartList, getProc, listProcs, readOutput, stopProc, waitFor, writeInput, type Proc } from "../services/run/procs.service.js";

// Whether this caller may see process p: the same run, or (outside any run) its own.
const visible = (p: Proc, self: string) => {
  const exp = currentExpeditionId();
  return exp ? p.owner.expedition === exp : !p.owner.expedition && p.owner.agent === self;
};

const label = (p: Proc) => `${p.id} (${p.command.split("\n")[0].slice(0, 80)})`;
const age = (ms: number) => (ms < 90_000 ? `${Math.round(ms / 1000)}s` : ms < 5_400_000 ? `${Math.round(ms / 60_000)} min` : `${(ms / 3_600_000).toFixed(1)} h`);

// The process by id, or why there's none to work with.
function find(id: unknown, self: string): Proc | string {
  const key = String(id ?? "").trim();
  const p = getProc(key);
  if (p && visible(p, self)) return p;
  const gone = endedOnRestart(key);
  if (gone) return `${key} (${gone.command.split("\n")[0].slice(0, 80)}) isn't running any more: it ended when the outpost restarted. If you still need it, start it again with bash and background: true.`;
  return `There's no background process ${key || "(no id given)"} in this run. process_list shows the ones there are.`;
}

function regex(text: unknown): RegExp | string | undefined {
  if (text == null || text === "") return undefined;
  try { return new RegExp(String(text)); } catch (e: any) { return `That isn't a regular expression I can use (${e.message}).`; }
}

export function procToolsFor(self: string): Tool[] {
  const output: Tool = {
    def: {
      name: "process_output",
      description: "Read what a background process (started with bash and background: true) has printed. By default only what's new since you last looked; " +
        "since \"all\" gives everything still kept (the last 1 MB). tail keeps only the last lines, grep only the lines that match a regular expression.",
      input_schema: {
        type: "object",
        properties: {
          id: { type: "string", description: "The process's id, e.g. p3." },
          since: { type: "string", enum: ["new", "all"] },
          tail: { type: "number", description: "Only the last this many lines." },
          grep: { type: "string", description: "Only lines matching this regular expression." },
        },
        required: ["id"],
      },
    },
    run: async ({ id, since, tail, grep }) => {
      const p = find(id, self);
      if (typeof p === "string") return p;
      const re = regex(grep);
      if (typeof re === "string") return re;
      const out = readOutput(p.id, self, { since: since === "all" ? "all" : "new", tail: Number(tail) > 0 ? Math.floor(Number(tail)) : undefined, grep: re })!;
      const head = `${label(p)}: ${p.state === "running" ? `running for ${age(Date.now() - p.startedAt)}` : describeEnd(p)}.`;
      const lost = out.lost ? `\n[${out.lost.toLocaleString()} characters before this are no longer kept in memory; all of it is in ${displayPath(p.log)}.]` : "";
      const body = out.text.trimEnd() || (since === "all" ? "(it hasn't printed anything)" : re ? "(no new lines match)" : "(nothing new since you last looked)");
      return `${head}${lost}\n${body}`;
    },
  };

  const input: Tool = {
    def: {
      name: "process_input",
      description: "Write to a background process's input, as if typed: end text with \\n to press Enter. eof: true closes its input afterwards (some programs only finish then).",
      input_schema: {
        type: "object",
        properties: { id: { type: "string" }, text: { type: "string" }, eof: { type: "boolean" } },
        required: ["id", "text"],
      },
    },
    run: async ({ id, text, eof }) => {
      const p = find(id, self);
      if (typeof p === "string") return p;
      const said = writeInput(p.id, String(text ?? ""), eof === true);
      if (said) return said;
      return `Sent ${String(text ?? "").length} characters to ${p.id}${eof === true ? " and closed its input" : ""}. Read what it says with process_output.`;
    },
  };

  const wait: Tool = {
    def: {
      name: "process_wait",
      description: `Wait for a background process to print a line matching a regular expression (what it printed already counts), or, without line, for it to end. ` +
        `Waits at most timeoutSec (up to ${WAIT_MAX_SEC}); if it says it's still waiting, call it again. Use this instead of sleeping.`,
      input_schema: {
        type: "object",
        properties: {
          id: { type: "string" },
          line: { type: "string", description: "A regular expression for the line to wait for, e.g. \"ready in|listening on\"." },
          timeoutSec: { type: "number", description: `How long to wait, at most ${WAIT_MAX_SEC} seconds. Default 30.` },
        },
        required: ["id"],
      },
    },
    run: async ({ id, line, timeoutSec }) => {
      const p = find(id, self);
      if (typeof p === "string") return p;
      const re = regex(line);
      if (typeof re === "string") return re;
      const secs = Math.min(WAIT_MAX_SEC, Math.max(1, Number(timeoutSec) || 30));
      const w = (await waitFor(p.id, { line: re, timeoutSec: secs, signal: currentSignal() }))!;
      const now = getProc(p.id)!;
      if (w.found !== undefined) return `${p.id} printed: ${w.found}`;
      if (w.ended) {
        const tail = readOutput(p.id, self, { since: "all", tail: 20 })!.text.trimEnd();
        return `${label(now)} ${re ? "ended before printing a matching line" : "has ended"}: ${describeEnd(now)}.${tail ? `\nIts last lines:\n${tail}` : ""}`;
      }
      return `Still waiting: ${p.id} is ${now.state === "running" ? "running" : describeEnd(now)} and ${re ? "hasn't printed a matching line" : "hasn't ended"} in ${secs}s. Call process_wait again to keep waiting, or look at process_output.`;
    },
  };

  const stop: Tool = {
    def: {
      name: "process_stop",
      description: "Stop a background process and everything it started (asked politely, then made to a few seconds later). Stop what you started once you're done with it.",
      input_schema: { type: "object", properties: { id: { type: "string" } }, required: ["id"] },
    },
    run: async ({ id }) => {
      const p = find(id, self);
      if (typeof p === "string") return p;
      if (p.state !== "running") return `${label(p)} had already ${p.state === "stopped" ? "been stopped" : "ended"}: ${describeEnd(p)}.`;
      const done = (await stopProc(p.id, "stopped with process_stop"))!;
      const tail = readOutput(p.id, self, { tail: 10 })!.text.trimEnd();
      return `Stopped ${label(done)}.${tail ? `\nWhat it printed last (that you hadn't read):\n${tail}` : ""}`;
    },
  };

  const list: Tool = {
    def: {
      name: "process_list",
      description: "List the background processes of this run (yours and your teammates'): id, command, folder, whose, and whether each is still running.",
      input_schema: { type: "object", properties: {} },
    },
    run: async () => {
      const mine = listProcs((p) => visible(p, self));
      const exp = currentExpeditionId();
      // (what this crew member had running before the outpost last restarted, from the day before)
      const gone = endedOnRestartList().filter((k) => k.owner.agent === self && (exp || !k.owner.expedition) && Date.now() - k.startedAt < 86_400_000).slice(-5);
      if (!mine.length && !gone.length) return "No background processes in this run. Start one with bash and background: true.";
      const lines = mine.map((p) => `- ${label(p)} in ${displayPath(p.cwd)}, ${p.owner.agent === self ? "yours" : `the ${p.owner.agent}'s`}, ${p.scope === "quest" ? `until its ${w("quest")} ends` : "until the run ends"}: ` +
        (p.state === "running" ? `running for ${age(Date.now() - p.startedAt)} (pid ${p.pid})` : describeEnd(p)));
      for (const k of gone) lines.push(`- ${k.id} (${k.command.split("\n")[0].slice(0, 80)}): ended when the outpost restarted; start it again if you still need it.`);
      return lines.join("\n");
    },
  };

  return [output, input, wait, stop, list];
}
