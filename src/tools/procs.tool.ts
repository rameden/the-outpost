// The tools a crew member works with its background processes by (procs.service.ts): what bash
// started with background: true. Each sees the processes of its own run, its teammates' included
// (the Test Pilot checks the server the Artificer started), and nobody else's. None of them is
// journaled (oplog.service.ts): reading output again, or stopping something already stopped, is harmless.

import type { Tool } from "./tools.tool.js";
import { w } from "../services/crew/words.service.js";
import { displayPath } from "./tools.tool.js";
import { currentExpeditionId, currentSignal } from "../services/run/context.service.js";
import { WAIT_MAX_SEC, describeEnd, describeLeft, elsewhere, endedOnRestart, endedOnRestartList, forgottenList, forgottenProc, getProc, listProcs, readOutput, stopProc, sweepSettled, waitFor, writeInput, type Forgotten, type LeftBehind, type Output, type Proc } from "../services/run/procs.service.js";
import { TooSlow } from "../utils/slowregex.js";

// Whether this caller may see process p: the same run, or (outside any run) its own.
export const visible = (p: Pick<Proc, "owner">, self: string) => {
  const exp = currentExpeditionId();
  return exp ? p.owner.expedition === exp : !p.owner.expedition && p.owner.agent === self;
};

// ", PORT 3107, serving on 5173": what it was handed, and where it was found serving (process_wait).
const ports = (p: Proc) => (p.port !== undefined ? `, PORT ${p.port}` : "") + (p.listening !== undefined ? `, serving on ${p.listening}` : "");
const label = (p: Pick<Proc, "id" | "command">) => `${p.id} (${p.command.split("\n")[0].slice(0, 80)})`;
const age = (ms: number) => (ms < 90_000 ? `${Math.round(ms / 1000)}s` : ms < 5_400_000 ? `${Math.round(ms / 60_000)} min` : `${(ms / 3_600_000).toFixed(1)} h`);

// What's said of one that ended and was let go of (procs.service.ts, forgetEnded).
const forgottenNote = (p: Forgotten) => `${label(p)} has ended (${describeEnd(p)}) and its output is no longer kept; all of it is in ${displayPath(p.log)}, which read_file can read.`;

// One an outpost that's gone left behind: ended when it restarted, or not known to have gone.
const stillThere = (k: LeftBehind) => k.fate === "unknown" || k.fate === "unstopped" || k.fate === "stopping";
const leftNote = (k: LeftBehind) => `${describeLeft(k)}. Nothing here can read from it or stop it any more. Look at what's running before you start it again, so there aren't two; what it printed until then is in ${displayPath(k.log)}`;

// The process by id, or why there's none to work with. (After a restart, once the sweep of what
// the last run left has settled: until then nothing true could be said of one from before.)
async function find(id: unknown, self: string): Promise<Proc | string> {
  const key = String(id ?? "").trim();
  const p = getProc(key);
  if (p && visible(p, self)) return p;
  const old = forgottenProc(key);
  if (old && visible(old, self)) return `${forgottenNote(old)} If you need it running again, start it with bash and background: true.`;
  await sweepSettled();
  const gone = endedOnRestart(key);
  const theirs = (k: Pick<Proc, "owner">) => visible(k, self) || k.owner.agent === self;
  if (gone && !theirs(gone)) return `There's no background process ${key} in this run. process_list shows the ones there are.`;
  if (gone && stillThere(gone)) return `${label(gone)} was started before the outpost restarted: ${leftNote(gone)}.`;
  const other = gone ? undefined : elsewhere(key);
  if (other && theirs(other)) return `${label(other)} was started by another outpost process on this same folder (a terminal, or a headless run), which is still going: only that one can read from it or stop it.`;
  if (gone) return `${key} (${gone.command.split("\n")[0].slice(0, 80)}) isn't running any more: it ended when the outpost restarted. If you still need it, start it again with bash and background: true.`;
  return `There's no background process ${key || "(no id given)"} in this run. process_list shows the ones there are.`;
}

// process_wait's port: a port number, "any", or none.
function portWanted(port: unknown): { port?: number | "any" } | { wrong: string } {
  if (port == null || port === "") return {};
  if (String(port).trim().toLowerCase() === "any") return { port: "any" };
  const n = Number(port);
  return Number.isInteger(n) && n > 0 && n < 65536 ? { port: n } : { wrong: `port is a port number (e.g. 5173) or "any", not ${JSON.stringify(port)}.` };
}

function regex(text: unknown): RegExp | string | undefined {
  if (text == null || text === "") return undefined;
  try { return new RegExp(String(text)); } catch (e: any) { return `That isn't a regular expression I can use (${e.message}).`; }
}
// One that was stopped for taking too long (slowregex.ts).
const SLOW = `That isn't a regular expression I can use: ${new TooSlow().message}`;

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
      const p = await find(id, self);
      if (typeof p === "string") return p;
      const re = regex(grep);
      if (typeof re === "string") return re;
      let out: Output;
      try { out = readOutput(p.id, self, { since: since === "all" ? "all" : "new", tail: Number(tail) > 0 ? Math.floor(Number(tail)) : undefined, grep: re })!; }
      catch (e) { if (e instanceof TooSlow) return SLOW; throw e; }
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
      const p = await find(id, self);
      if (typeof p === "string") return p;
      const said = writeInput(p.id, String(text ?? ""), eof === true);
      if (said) return said;
      return `Sent ${String(text ?? "").length} characters to ${p.id}${eof === true ? " and closed its input" : ""}. Read what it says with process_output.`;
    },
  };

  const wait: Tool = {
    def: {
      name: "process_wait",
      description: `Wait for a background process to print a line matching a regular expression (what it printed already counts); or, with port, for it to be serving: ` +
        `listening on that port (or, with "any", on any port), or printing a local address with it. Without either, wait for it to end. ` +
        `It says the port it's actually serving on and the address to open: use that one, which may not be the PORT it was handed. ` +
        `Waits at most timeoutSec (up to ${WAIT_MAX_SEC}); if it says it's still waiting, call it again. Use this instead of sleeping.`,
      input_schema: {
        type: "object",
        properties: {
          id: { type: "string" },
          line: { type: "string", description: "A regular expression for the line to wait for, e.g. \"ready in|listening on\"." },
          // (a string, so every provider's schema takes it: a number is taken as well)
          port: { type: "string", description: "Wait until it's serving: \"any\" for any port (the usual choice for a dev server), or a port number such as \"5173\"." },
          timeoutSec: { type: "number", description: `How long to wait, at most ${WAIT_MAX_SEC} seconds. Default 30.` },
        },
        required: ["id"],
      },
    },
    run: async ({ id, line, port, timeoutSec }) => {
      const p = await find(id, self);
      if (typeof p === "string") return p;
      const re = regex(line);
      if (typeof re === "string") return re;
      const asked = portWanted(port);
      if ("wrong" in asked) return asked.wrong;
      const want = asked.port;
      const secs = Math.min(WAIT_MAX_SEC, Math.max(1, Number(timeoutSec) || 30));
      const w = (await waitFor(p.id, { line: re, port: want, timeoutSec: secs, signal: currentSignal() }))!;
      if (w.tooSlow) return SLOW;
      const now = getProc(p.id) ?? p; // (let go of meanwhile: as it was)
      if (w.port !== undefined) {
        const handed = now.port !== undefined && now.port !== w.port ? ` (not the PORT it was handed, ${now.port}: it picked its own)` : "";
        return `${p.id} is serving on port ${w.port}${handed}: open ${w.url}${w.found !== undefined ? `\nIt printed: ${w.found}` : ""}`;
      }
      if (w.found !== undefined) return `${p.id} printed: ${w.found}`;
      const waitingFor = [re ? "printed a matching line" : "", want !== undefined ? (want === "any" ? "started serving on a port" : `started serving on port ${want}`) : ""].filter(Boolean).join(" or ");
      if (w.ended) {
        const tail = readOutput(p.id, self, { since: "all", tail: 20 })?.text.trimEnd() ?? "";
        return `${label(now)} ${waitingFor ? `ended before it ${waitingFor}` : "has ended"}: ${describeEnd(now)}.${tail ? `\nIts last lines:\n${tail}` : ""}`;
      }
      const elsewhere = w.elsewhere?.length ? ` It is listening on ${w.elsewhere.map((n) => `port ${n}`).join(", ")}, though: wait with port "any", or use that one.` : "";
      return `Still waiting: ${p.id} is ${now.state === "running" ? "running" : describeEnd(now)} and hasn't ${waitingFor || "ended"} in ${secs}s.${elsewhere} Call process_wait again to keep waiting, or look at process_output.`;
    },
  };

  const stop: Tool = {
    def: {
      name: "process_stop",
      description: "Stop a background process and everything it started (asked politely, then made to a few seconds later). Stop what you started once you're done with it.",
      input_schema: { type: "object", properties: { id: { type: "string" } }, required: ["id"] },
    },
    run: async ({ id }) => {
      const p = await find(id, self);
      if (typeof p === "string") return p;
      if (p.state !== "running" && !p.unstopped) return `${label(p)} had already ${p.state === "stopped" ? "been stopped" : "ended"}: ${describeEnd(p)}.`;
      const done = (await stopProc(p.id, "stopped with process_stop"))!;
      const tail = readOutput(p.id, self, { tail: 10 })?.text.trimEnd() ?? "";
      if (done.unstopped) return `${label(done)}: ${describeEnd(done)}. Its port and files may still be in use.`;
      return `Stopped ${label(done)}.${tail ? `\nWhat it printed last (that you hadn't read):\n${tail}` : ""}`;
    },
  };

  const list: Tool = {
    def: {
      name: "process_list",
      description: "List the background processes of this run (yours and your teammates'): id, command, folder, whose, whether each is still running, and its port.",
      input_schema: { type: "object", properties: {} },
    },
    run: async () => {
      const mine = listProcs((p) => visible(p, self));
      const exp = currentExpeditionId();
      // (what this crew member had running before the outpost last restarted, from the day before)
      // (the ones not known to have gone whatever their age)
      await sweepSettled();
      const before = endedOnRestartList().filter((k) => visible(k, self) || (k.owner.agent === self && (exp || !k.owner.expedition)));
      const left = before.filter(stillThere);
      const gone = before.filter((k) => !stillThere(k) && Date.now() - k.startedAt < 86_400_000).slice(-5);
      const old = forgottenList().filter((k) => visible(k, self)).slice(-5);
      if (!mine.length && !gone.length && !left.length && !old.length) return "No background processes in this run. Start one with bash and background: true.";
      const lines = mine.map((p) => `- ${label(p)} in ${displayPath(p.cwd)}, ${p.owner.agent === self ? "yours" : `the ${p.owner.agent}'s`}, ${p.scope === "quest" ? `until its ${w("quest")} ends` : "until the run ends"}: ` +
        (p.state === "running" ? `running for ${age(Date.now() - p.startedAt)} (pid ${p.pid}${ports(p)})` : describeEnd(p)));
      for (const k of old) lines.push(`- ${label(k)}: ${describeEnd(k)}; its output is no longer kept (all of it is in ${displayPath(k.log)}).`);
      for (const k of left) lines.push(`- ${label(k)}, from before the outpost restarted: ${leftNote(k)}.`);
      for (const k of gone) lines.push(`- ${k.id} (${k.command.split("\n")[0].slice(0, 80)}): ended when the outpost restarted; start it again if you still need it.`);
      return lines.join("\n");
    },
  };

  return [output, input, wait, stop, list];
}
