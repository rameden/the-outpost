// The camp's event stream. Everything a character does is emitted here once;
// the terminal prints it (attachConsole) and mission control streams it to the browser.

import type { AskEnd } from "../../shared/askend.js";
import type { ChoicesOffer } from "../../shared/choices.js";
import { EventEmitter } from "node:events";
import { currentExpeditionId, inSideRun } from "./context.service.js";
import { dateTime } from "../../shared/dates.js";
import { appCommit } from "../outposts/version.service.js";
import { campFile } from "../../config/paths.js";

// questId ties an adventurer's events to its quest, so parallel quests don't get mixed up.
type Who = { who: string; emoji: string; depth: number; questId?: string };

export type CampEventBody =
  // chat: a plain chat with a model, outside any project: nobody from the crew is in it.
  | { type: "expedition_start"; id: string; task: string; source: "user" | "direct" | "job"; job?: string; replyTo?: string; chat?: boolean;
      by?: string; // who sent it, when it wasn't you at the page: "trigger:<name>", "job:<name>" and the like (a turn's `by`)
      commit?: string; // the build of the app it ran on (version.service.ts). Added by emit().
      adhd?: boolean; // ADHD-style replies were on when it started (Settings → General): its answer shows an ADHD'ed badge
      lead?: string; // what whoever plans it is called (the theme pack's name for the Quartermaster)
      thread?: string; // the conversation it belongs to (its first run's id); jobs have none
      // A panel (panel.service.ts): its seats in the order they were named, so the page can lay them
      // out before their quests start. A crew member is there once for each seat they have. model: the
      // model that seat named, when it named one.
      panel?: { members: { id: string; who: string; emoji: string; model?: string }[] };
      attachments?: { kind: string; name: string; path?: string; url?: string }[] }
  // changed: files its file tools changed. workspaces: the worktrees it worked in, and where each stands.
  // repo: it had a linked git repository with a remote to work in (so there can be a pull request for what it did).
  // next: the next step it offered, which the page shows as a button under the reply (nextstep.service.ts).
  // toWalk: the branches with commits of this conversation's that can be walked through, whoever offered the next step (nextmove.service.ts).
  // heldSteps: the plan's steps that never started because a step before them came back and isn't finished.
  // stepsLeft: how many of the plan's steps aren't finished, those included (a run that ended "done" with some isn't all done).
  | { type: "expedition_end"; id: string; status: string; text: string; changed?: number; repo?: boolean; heldSteps?: number[]; stepsLeft?: number;
      next?: { id: string; label: string; who: string; walk?: { link: string; path: string; branch: string } }; // walk: the branch it would push or open a pull request for, which can be walked through first
      toWalk?: { link: string; path: string; branch: string }[];
      choices?: ChoicesOffer; // choices offered for the user to pick from with a button (choices.service.ts), shown as rows under the reply
      workspaces?: { link: string; path: string; branch: string; base?: string; created?: boolean; changed: number; commits: number }[] }
  | { type: "steer"; id: string; text: string } // you said something to a running expedition
  // Your rating of a finished run, and where its note was kept as a standing note (if you asked for that).
  | { type: "feedback"; id: string; rating: "up" | "down"; note?: string; kept?: string }
  | ({ type: "text"; text: string } & Who)
  | ({ type: "text_delta"; delta: string } & Who) // live streaming; not kept in the replay buffer
  // tab: for a browser_* tool, the tab of theirs it acts on, when they have one by then (the call that opens their first has none yet).
  | ({ type: "tool"; tool: string; input: string; tab?: string } & Who)
  // A file it wrote whole (a report, a page, a script): the feed shows it as a card that opens it.
  // path: as the camp shows it (camp/agents/<id>/outputs/…, links/<name>/…). bytes: its size now.
  | ({ type: "file"; path: string; change: "created" | "updated"; bytes: number } & Who)
  // opens: the line a run opens with (what a plan of one step started on, without asking): the feed
  // puts it first in the run, above the steps the lead took before saying it.
  // retry: its reply was cut off and the turn is asked again: the words that had streamed are dropped.
  | ({ type: "notice"; text: string; opens?: true; retry?: true } & Who)
  // Auto chose (or changed, or looked again and kept) the model a crew member is running on, and why.
  | ({ type: "route"; model: string; effort?: string; choice: string; trigger: string; reason: string; switched: boolean } & Who)
  // brief: the quest in a line (how its brief opens), so two quests by the same crew member can be told apart
  // step: the numbered step of the approved plan this quest carries out, when the Quartermaster said
  // helperOf: this is a helper, sent by the quest with that id (a crew member allowed to send its own), not by whoever leads.
  // model: the model the quest runs on: the one they are set to, or the one its seat named (none under Auto, whose choice is said as it's made).
  // seat: on a panel's quest, its place in expedition_start's panel.members, from 0.
  | { type: "dispatch"; who: string; emoji: string; questId?: string; brief?: string; step?: number; helperOf?: string; model?: string; seat?: number }
  // Where a quest that writes alongside another works: its own worktree of a linked folder, on its
  // own branch. working: it is there now. merged: its changes are back in the folder (the branch
  // is gone). kept: they weren't brought back, and are on the branch (reason says why).
  // unchanged: it changed nothing there.
  | { type: "quest_tree"; who: string; emoji: string; questId: string; link: string; branch: string; state: "working" | "merged" | "kept" | "unchanged"; reason?: string; files?: number }
  // The plan you approved, as its numbered steps: the feed keeps them as a list that fills in as quests go out and come back.
  // after: the steps a step waits for, when the plan said so ("(after 1, 2)"); the trail map draws them as its edges.
  // done: the steps that have already finished and that nobody is sent for (a plan picked up after a restart).
  // unfinished: the steps that came back before then and aren't finished, each with why (a check that still fails, work that isn't in the folder).
  | { type: "plan"; steps: { n: number; text: string; after?: number[] }[]; done?: number[]; unfinished?: { n: number; why: string }[] }
  // Steps that came back unfinished for a check that failed in the folder are finished after all: later work there, and the check passes.
  | { type: "step_finished"; steps: number[] }
  // unfinished: it came back done, and what it was sent for still isn't finished: why (a check still fails, its work isn't in the folder).
  | { type: "return"; who: string; emoji: string; status: string; questId?: string; unfinished?: string }
  // waiting: on a plan, the plans from its conversation already waiting to start (it asks if it replaces them)
  | { type: "ask"; id: string; kind: AskKind; title: string; body: string; questId?: string; waiting?: { ask: string; held: string }[]; lead?: string; like?: string; standing?: string; jira?: JiraWrite } // lead: as on expedition_start. like: on a shell command, the pattern "Always allow commands like this" offers. standing: a yes keeps commands the camp runs by itself from then on (Question in ask.service.ts). jira: a post or a describe that goes to Jira, and which write it is, so the card says Jira and not GitHub
  | { type: "explained"; id: string; text: string } // an approval, in plain words (explain.service.ts)
  // why: how the card ended, you or something else (AskEnd, shared/askend.ts). lapsed: on events saved before why was
  // sent, a card the camp found open at the next start (now why "closed"); read both through askEnd().
  | { type: "answered"; id: string; answer: string; why?: AskEnd; lapsed?: boolean }
  | { type: "plan_started"; ask: string; run: string } // a plan held for later was started (from its card), as that run
  | { type: "plan_aside"; ask: string; by?: string } // a plan held for later was set aside unstarted: by the newer plan that took its place, or removed
  | { type: "carried_on"; id: string; by: string } // a run that hadn't finished was taken up by a later one (runchain.store.ts): there's nothing left of it to resume
  // A crew member's background process (procs.service.ts): started, found serving on a port (ready), or
  // ended. port: the one it serves on, or the PORT it was handed. end: how it ended, in a few words.
  | { type: "process"; id: string; state: "started" | "ready" | "exited"; command: string; who: string; questId?: string; port?: number; exitCode?: number | null; end?: string }
  // A scheduled job's run (scheduler.service.ts): running, then how it ended. quiet: nothing to report (text: why
  // no model was asked, when none was: its script had nothing for it, or nothing it watches changed). failed: text
  // says how. notify: on a failure, one worth a notification on your phone: the first of a job's that a phone can
  // hear of, then one a day while it goes on failing, and never a run that was stopped or put off.
  // (A job that's due and isn't started says so in a notice, under its own name.)
  // away: what a notification that leaves the outpost (the phone) may say of it, decided by whoever
  // sends the event, who knows which project it belongs to: true, its text as it is; a string, that
  // and nothing of the text (a project marked confidential). Left out, the phone looks the job up
  // itself and says only that it happened when it can't tell.
  // held: the memory changes the text names that wait for your no (the morning brief), each with its line
  // in the text: one your phone is sent has been shown to you, and its day runs from then (keeping.service.ts).
  | { type: "job"; name: string; outcome: "running" | "quiet" | "reported" | "failed"; text?: string; notify?: boolean; away?: true | string; held?: { id: string; line: string }[] }
  | { type: "changed"; what: "jobs" | "wiki" | "skills" | "log" | "memory" | "inbox" | "settings" | "connectors" | "links" | "queue" | "limits" | "checkpoints" | "history" | "crew" | "prs" | "chronicle" | "triggers" | "notes" | "tickets" | "releases" | "pause" | "goals" | "reports" | "unrated" | "side" | "velocity" | "walkthrough" | "checks" }
  // A pull request's checks that a conversation was watching (checkwatch.service.ts) have come out:
  // for the notification. The row in the conversation reads the watch itself.
  | { type: "checks"; id: string; thread: string; outcome: "passed" | "failed" | "none" | "merged" | "closed" | "unlinked" | "gaveup" | "watching"; text: string };

export type AskKind = "plan" | "shell" | "job" | "tool" | "browser" | "question" | "post" | "describe"; // post, describe: a review comment, or a new description, put on GitHub as you (and a new ticket or a comment, or a new description, on Jira, where the ask says which in jira: jirawrite.tool.ts). browser: clicking and typing on a site (browser.tool.ts)
// What jira_write can do (jirawrite.tool.ts). An ask for one carries it, since its kind is one of GitHub's two.
export type JiraWrite = "create" | "describe" | "comment";
// expeditionId: which expedition an event belongs to (several can run at once). Added by emit().
export type CampEvent = CampEventBody & { time: string; seq: number; expeditionId?: string };

const bus = new EventEmitter();
bus.setMaxListeners(50);
let seq = 0;
// Mission control reloads the saved feed on start and carries on numbering from where it ended.
export function continueSeqFrom(n: number) { seq = Math.max(seq, n); }

export function emit(body: CampEventBody & { expeditionId?: string }) {
  // A side question's run isn't part of the conversation: its steps and its answer are kept with
  // its side thread (side.service.ts), and nothing of it goes to the feed, the page or the phone.
  if (inSideRun()) return;
  const expeditionId = body.expeditionId ?? currentExpeditionId();
  const commit = body.type === "expedition_start" && !body.commit ? appCommit() : undefined;
  const event = { ...body, ...(commit ? { commit } : {}), ...(expeditionId ? { expeditionId } : {}), time: new Date().toISOString(), seq: ++seq } as CampEvent;
  bus.emit("event", event);
}

export function onEvent(fn: (e: CampEvent) => void): () => void {
  bus.on("event", fn);
  return () => bus.off("event", fn);
}

// The terminal view: the same output the camp has always printed.
// words: the active pack's name for whoever leads, how it says someone is back, and say() to put a
// notice's {tokens} in its words (a notice is kept with them: see shown() in ui/src/utils/format.ts). They're
// handed in by whoever attaches (events.service.ts can't read the pack itself: crew.service.ts → settings.service.ts → here).
type ConsoleWords = { lead: string; back: string; say?: (text: string) => string };
export function attachConsole(words: () => ConsoleWords = () => ({ lead: "Quartermaster", back: "returns to camp" })) {
  onEvent((e) => {
    const pad = "depth" in e ? "    ".repeat(e.depth) : "";
    switch (e.type) {
      case "text":
        return console.log(`\n${pad}${e.emoji} ${e.who}: ${e.text.replace(/\n/g, "\n" + pad)}`);
      case "tool":
        return console.log(`${pad}  🔧 ${e.tool} ${e.input}`);
      case "file":
        return console.log(`${pad}  📄 ${e.change === "created" ? "Created" : "Updated"} ${e.path}`);
      case "notice":
        return console.log(`${pad}  ${(words().say ?? String)(e.text)}`);
      case "route":
        return console.log(`${pad}  🧭 ${e.switched ? "Now on" : "On"} ${e.model}${e.effort ? ` (${e.effort})` : ""}: ${e.reason}`);
      case "dispatch":
        return console.log(`\n📜 ${words().lead} dispatches ${e.emoji} ${e.who}`);
      case "return":
        return console.log(`\n📬 ${e.who} ${words().back}.`);
      case "job":
        if (e.outcome === "running") return console.log(`\n⏰ ${dateTime(e.time)}: running "${e.name}"`);
        if (e.outcome === "quiet") return console.log(`🤫 "${e.name}": ${e.text ?? "nothing new."}`);
        if (e.outcome === "reported") return console.log(`📨 "${e.name}" reported. See ${campFile("inbox.md")}.`);
        return console.error(`💥 "${e.name}" failed: ${e.text ?? ""}`);
    }
  });
}
