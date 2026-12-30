// A next step the Quartermaster offers at the end of a turn: one piece of work for one {member},
// briefed in full, that the user only has to say yes to ("post it", "go ahead with the fix"). The
// page shows it as a button under the reply, and pressing it sends that brief straight to them
// (quartermaster.service.ts, runExpedition), with no turn of the Quartermaster's to read the yes and
// send it again, nor one to retell their report. Offered steps are kept on the run's turn
// (threads.store.ts, next); the run that carries one out says which (carriedOut).
// A crew member you wrote to yourself offers one too, without a tool: a reply that only says the
// request is a teammate's gets a button that puts the same request to that teammate (redirectStep).
// And where nobody offered one, a finished run whose work leaves one obvious move in git or on GitHub
// (commits to push, a pull request to open) has it offered by the camp: nextmove.service.ts.
import { randomUUID } from "node:crypto";
import { ROSTER } from "../../config/roster.js";
import { CREW, turnedDownFor } from "../crew/crew.service.js";
import { say, w } from "../crew/words.service.js";
import type { Tool } from "../../tools/tools.tool.js";

// walk: the folder whose branch the step would push or open a pull request for, when the camp
// offered it (nextmove.service.ts): the page hands the button to that branch's walkthrough.
export type NextStep = { id: string; who: string; brief: string; label: string; size?: "small" | "full"; walk?: { link: string; path: string; branch: string } };
// What the offer is kept on while the run goes: the run's Expedition (expedition.service.ts).
export type Offers = { next?: NextStep };

const LABEL_MAX = 24;
// The button's words: one line, a few words, as the user would say yes ("Post", "Run the fix").
export function buttonLabel(raw: unknown): string | null {
  const line = String(raw ?? "").replace(/\s+/g, " ").trim().replace(/^["'“‘]+|["'”’.!]+$/g, "").trim();
  if (!line) return null;
  return line.length > LABEL_MAX ? line.slice(0, LABEL_MAX - 1).trimEnd() + "…" : line;
}

export function makeOfferNextStep(exp: Offers): Tool {
  const crew = Object.entries(ROSTER).filter(([id]) => id !== "quartermaster");
  return {
    def: {
      name: "offer_next_step",
      description: say(
        "Offer the user the next piece of work with a button. Whenever your turn ends with one obvious next move that's work for one {member} " +
        "(push what's committed, open the pull request, post the replies, run the fix), end it with this: it's how a turn like that normally ends. " +
        "The page shows a button under your reply, and pressing it sends this brief to them as it stands, " +
        "with no turn of yours in between: their report is the answer the user gets. So the brief must be complete, the way a dispatch brief is, " +
        "with everything the user would be saying yes to already decided in it. Call it last, just before you end your turn, and have your reply say in a line what the button does. " +
        "Never ask them to type a word back (\"say push\") for something a button can send. " +
        "Not for a plan of several steps, a choice between options, work that needs anything from their answer but a yes, a next move that's the user's own, " +
        "or a reply that ends by asking them something else. One offer a turn: a second replaces the first."),
      input_schema: {
        type: "object",
        properties: {
          adventurer: { type: "string", enum: crew.map(([id]) => id) },
          brief: { type: "string" },
          label: { type: "string", description: "The button's words, one to three: what the user says yes to (\"Post\", \"Run the fix\")." },
          size: { type: "string", enum: ["small", "full"], description: "As for dispatch: small for a tweak to something already built, else full." },
        },
        required: ["adventurer", "brief", "label"],
      },
    },
    run: async ({ adventurer, brief, label, size }) => {
      const spec = ROSTER[String(adventurer)];
      if (!spec || spec.id === "quartermaster") return `No ${w("member")} named ${adventurer}.`;
      const text = String(brief ?? "").trim();
      if (!text) return "Not offered: the brief is empty.";
      const shown = buttonLabel(label);
      if (!shown) return "Not offered: give the button a label.";
      exp.next = { id: randomUUID(), who: spec.id, brief: text, label: shown, ...(size === "small" || size === "full" ? { size } : {}) };
      return `Offered: a "${shown}" button under your reply sends this to ${spec.name}. End your turn now, with a line in your reply on what the button does.`;
    },
  };
}

// A {member} you wrote to yourself (@wizard …) who answers only that it's a teammate's job, as their
// boundaries tell them to: the same request, offered to that teammate with a button under the
// reply. Nobody reads a direct reply and sends the work on, as the Quartermaster does with a
// dispatch that's turned down, so without it the conversation ends at "That's the Scribe's job."
// Only where that line is all they did (one turn, nothing run), and the request was words alone:
// what was attached isn't sent on, so a request that came with files is left for you to send again.
export function redirectStep(o: { me: string; asked: string; reply: { text: string; status: string; turns: number }; attachments?: number }): NextStep | undefined {
  const brief = o.asked.trim();
  if (o.reply.status !== "done" || o.reply.turns > 1 || o.attachments || !brief) return undefined;
  if (o.reply.text.trim().split(/\n+/).length > 2) return undefined;
  const theirs = turnedDownFor(o.reply.text, o.me, { anyWording: true });
  if (!theirs) return undefined;
  // ("Ask the Scribe", as the reply put it; a member who goes by a name of their own is "Ask Ada".)
  const the = new RegExp(`\\bthe\\s+${theirs.name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "i").test(o.reply.text);
  const label = buttonLabel(`Ask ${the ? "the " : ""}${theirs.name}`);
  return label ? { id: randomUUID(), who: theirs.id, brief, label } : undefined;
}

// Whether an offered step can still be sent, from the conversation's runs as they stand. It goes
// once, and only while the run that offered it is still the conversation's latest: anything said
// or run since (a reply, someone stepping in) may have changed what the yes would be to.
type TurnLike = { thread: string; expedition: string; next?: NextStep; carriedOut?: string };
export type StepCheck = { ok: true; step: NextStep; expedition: string } | { ok: false; status: 404 | 409 | 410; error: string };
export function stepToSend<T extends TurnLike>(turns: readonly T[], id: string, sent: (id: string) => boolean): StepCheck {
  const from = turns.find((t) => t.next?.id === id);
  if (!from?.next) return { ok: false, status: 404, error: "That next step can't be found any more. Reply instead." };
  if (sent(id) || turns.some((t) => t.carriedOut === id)) return { ok: false, status: 409, error: "That next step has already been sent." };
  const latest = turns.filter((t) => t.thread === from.thread).at(-1);
  if (latest?.expedition !== from.expedition) {
    return { ok: false, status: 410, error: `The conversation has moved on since that was offered, so it won't be sent as it was. Reply to the ${CREW.quartermaster.name} instead.` };
  }
  return { ok: true, step: from.next, expedition: from.expedition };
}

// Sent ones, held here from the moment they're queued until their run is on record as carrying them out.
const sentSteps = new Set<string>();
export const markStepSent = (id: string) => { sentSteps.add(id); };
export const stepSent = (id: string) => sentSteps.has(id);
