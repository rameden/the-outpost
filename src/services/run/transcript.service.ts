// The transcript as each route gets it (agent.service.ts holds the one per run).
// On a switch, each provider gets a transcript it can take: reasoning another model wrote stays
// with that model (Claude only takes back its own thinking, signed or redacted), and so does the signature
// Gemini puts on its tool calls (Claude refuses a field it doesn't know; providers.provider.ts gives
// Gemini a stand-in for calls it didn't make). Tool-call ids are made unique and in the form every
// provider accepts: a reply's as it comes in, and a picked-up transcript's as it is loaded.
//
// Who wrote a message is kept by the message object itself. A message put in later without one
// (compaction's summary and cleared results are new objects) counts as no target's own.
import type Anthropic from "@anthropic-ai/sdk";
import { otherModel } from "../../providers/providers.provider.js";

type Msg = Anthropic.MessageParam;
// The form every provider takes a tool-call id in (Claude's own rule, the strictest).
const ID_OK = /^[A-Za-z0-9_-]{1,64}$/;

export class RouteTranscript {
  private readonly authors = new WeakMap<object, string>();
  private readonly usedIds = new Set<string>();
  // How many calls in the transcript it carries on from were given a new id as it was loaded.
  readonly repaired: number = 0;

  // A run picked up from its saved transcript: the authors saved beside its messages, and the
  // tool-call ids already used in the messages it carries on from (`from`, by default the saved ones).
  // Those ids are put right as they're read: see fitCarried.
  constructor(restored?: { messages: Msg[]; authors?: (string | null)[] } | null, from: Msg[] = restored?.messages ?? []) {
    if (!restored) return;
    restored.messages.forEach((m, i) => { if (restored.authors?.[i]) this.authors.set(m, restored.authors[i]!); });
    this.repaired = this.fitCarried(from);
  }

  // The id a call goes by: its own if that will do and no call has it yet, or else a stand-in
  // that no call has either (an earlier run of the same task counted its turns from 1 as well, and
  // a provider's own id can be in the stand-in's form).
  private fit(own: unknown, standIn: string): string {
    let id = String(own ?? "");
    if (!ID_OK.test(id) || this.usedIds.has(id)) {
      id = standIn;
      for (let n = 2; this.usedIds.has(id); n++) id = `${standIn}_${n}`;
    }
    this.usedIds.add(id);
    return id;
  }

  // The transcript a run carries on from may be going to another provider than wrote it (a
  // pinned model changed, the work sent back to someone on another model), and one saved before
  // stand-ins were checked can hold the same id on two calls, which Claude refuses on every
  // pick-up. So each call's id is fitted as a reply's is, and its result, in the message after it,
  // is renamed with it: results go to the calls of that id in the order they were made. The
  // message objects stay (who wrote each is known by them); a renamed block is a copy.
  private fitCarried(list: Msg[]): number {
    let renamed = 0;
    list.forEach((m, at) => {
      if (m.role !== "assistant" || !Array.isArray(m.content)) return;
      const now = new Map<string, string[]>(); // an id as it was → what its calls go by now, in order
      let changed = false;
      const content = (m.content as any[]).map((b, i) => {
        if (b?.type !== "tool_use") return b;
        const was = String(b.id ?? ""), id = this.fit(b.id, `toolu_kept_${at}_${i}`);
        now.set(was, [...(now.get(was) ?? []), id]);
        if (id === b.id) return b;
        changed = true; renamed++;
        return { ...b, id };
      });
      if (!changed) return;
      m.content = content;
      const next = list[at + 1];
      if (next?.role !== "user" || !Array.isArray(next.content)) return;
      next.content = (next.content as any[]).map((b) => {
        if (b?.type !== "tool_result") return b;
        const id = now.get(String(b.tool_use_id ?? ""))?.shift();
        return id == null || id === b.tool_use_id ? b : { ...b, tool_use_id: id };
      });
    });
    return renamed;
  }

  author(m: Msg, model: string): void { this.authors.set(m, model); }
  authorOf(m: Msg): string | undefined { return this.authors.get(m); }

  // A message with nothing to drop comes back as the same object: the prompt cache depends on it.
  forRoute(list: Msg[], target: string): Msg[] {
    return list.map((m) => {
      if (m.role !== "assistant" || !Array.isArray(m.content) || this.authors.get(m) === target) return m;
      // Claude's thinking goes back to Claude unchanged whichever Claude model wrote it: the API drops
      // a block the target can't read, and taking one out ourselves can make it refuse the request.
      // A thinking block is Claude's when it's signed, a redacted one when it carries its data.
      const claudeOwn = !otherModel(target) && !otherModel(this.authors.get(m) ?? "");
      const kept = (m.content as any[]).filter((b) => (b?.type !== "thinking" && b?.type !== "redacted_thinking")
          || (claudeOwn && (b.type === "thinking" ? !!b.signature : !!b.data)))
        .map((b) => { if (b?.type !== "tool_use" || !("thought_signature" in b)) return b; const { thought_signature: _, ...call } = b; return call; });
      const same = kept.length === m.content.length && kept.every((b, i) => b === (m.content as any[])[i]);
      return same ? m : { ...m, content: kept.length ? kept : [{ type: "text", text: "(continued)" }] } as Msg;
    });
  }

  // `turn` is the run's turn, which goes into an id made up for a call whose own won't do.
  fixIds(content: any[], turn: number): any[] {
    return content.map((b, i) => {
      if (b?.type !== "tool_use") return b;
      const id = this.fit(b.id, `toolu_auto_${turn}_${i}`);
      return id === b.id ? b : { ...b, id };
    });
  }
}
