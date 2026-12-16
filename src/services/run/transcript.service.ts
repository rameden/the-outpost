// The transcript as each route gets it (agent.service.ts holds the one per run).
// On a switch, each provider gets a transcript it can take: reasoning another model wrote stays
// with that model (Claude only takes back its own thinking, signed or redacted), and so does the signature
// Gemini puts on its tool calls (Claude refuses a field it doesn't know; providers.provider.ts gives
// Gemini a stand-in for calls it didn't make). Tool-call ids are made unique and in the form every
// provider accepts.
//
// Who wrote a message is kept by the message object itself. A message put in later without one
// (compaction's summary and cleared results are new objects) counts as no target's own.
import type Anthropic from "@anthropic-ai/sdk";
import { otherModel } from "../../providers/providers.provider.js";

type Msg = Anthropic.MessageParam;

export class RouteTranscript {
  private readonly authors = new WeakMap<object, string>();
  private readonly usedIds = new Set<string>();

  // A run picked up from its saved transcript: the authors saved beside its messages, and the
  // tool-call ids already used in the messages it carries on from (`from`, by default the saved ones).
  constructor(restored?: { messages: Msg[]; authors?: (string | null)[] } | null, from: Msg[] = restored?.messages ?? []) {
    if (!restored) return;
    restored.messages.forEach((m, i) => { if (restored.authors?.[i]) this.authors.set(m, restored.authors[i]!); });
    for (const m of from) if (m.role === "assistant" && Array.isArray(m.content)) for (const b of m.content as any[]) if (b?.type === "tool_use") this.usedIds.add(String(b.id));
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
      let id = String(b.id ?? "");
      if (!/^[A-Za-z0-9_-]{1,64}$/.test(id) || this.usedIds.has(id)) id = `toolu_auto_${turn}_${i}`;
      this.usedIds.add(id);
      return id === b.id ? b : { ...b, id };
    });
  }
}
