// Slack's markup in a message's text, as Slack's server hands it over (slackmcp.service.ts keeps
// it untouched), read into parts the page can draw and into plain text for the crew.
//
//   <@U…|Name>, <@U…>          a person                      @Name
//   <#C…|name>, <#C…>          a channel                     #name
//   <https://…|label>, <…>     a link (mailto: too)          label (https://…)
//   <!here>, <!channel>, <!everyone>, <!subteam^S…|@group>   @here, @group
//   <!date^…|Feb 18>           a date, in the words Slack sent for whoever can't work it out
//   &amp; &lt; &gt;            the three characters Slack writes that way
//
// What somebody typed never holds a bare < or >: Slack writes those as &lt; and &gt;, so only its
// own markup sits between angle brackets. Anything between them that isn't one of the above is
// left as it is. Bold, italics, code and :emoji: stay as written.
//
// Pure, and in shared/ because the page draws rows with it and the server writes a thread out for
// the crew with it (slackattach.service.ts).

export type SlackPart =
  | { kind: "text"; text: string }
  | { kind: "user"; id: string; text: string }
  | { kind: "channel"; id: string; text: string }
  | { kind: "link"; url: string; text: string }
  | { kind: "all"; text: string };

// A person's name by their id, for a mention that came without one.
export type SlackNames = (id: string) => string | undefined;

const decode = (s: string) => s.replace(/&(amp|lt|gt);/g, (_, e: string) => (e === "amp" ? "&" : e === "lt" ? "<" : ">"));
const LINK = /^(https?:\/\/|mailto:)/i;

function partOf(inner: string, names?: SlackNames): SlackPart | null {
  const bar = inner.indexOf("|");
  const what = bar < 0 ? inner : inner.slice(0, bar), label = bar < 0 ? "" : decode(inner.slice(bar + 1)).trim();
  const user = /^@([UWB][A-Z0-9]{2,})$/.exec(what);
  if (user) return { kind: "user", id: user[1], text: `@${(label || names?.(user[1]) || user[1]).replace(/^@/, "")}` };
  const channel = /^#([CGD][A-Z0-9]{2,})$/.exec(what);
  if (channel) return { kind: "channel", id: channel[1], text: `#${(label || channel[1]).replace(/^#/, "")}` };
  if (/^!(here|channel|everyone)$/.test(what)) return { kind: "all", text: `@${what.slice(1)}` };
  if (/^!subteam\^/.test(what)) return { kind: "all", text: label ? `@${label.replace(/^@/, "")}` : "@group" };
  if (what.startsWith("!")) return label ? { kind: "text", text: label } : null;
  if (LINK.test(what)) { const url = decode(what); return { kind: "link", url, text: label || url.replace(/^mailto:/i, "") }; }
  return null;
}

// A message's text as parts, in order. Text between two pieces of markup is one part.
export function slackParts(text: string, names?: SlackNames): SlackPart[] {
  const out: SlackPart[] = [];
  const say = (t: string) => {
    if (!t) return;
    const last = out.at(-1);
    if (last?.kind === "text") last.text += t; else out.push({ kind: "text", text: t });
  };
  let at = 0;
  for (const m of String(text ?? "").matchAll(/<([^<>\n]+)>/g)) {
    const part = partOf(m[1], names);
    say(decode(text.slice(at, m.index)));
    if (!part) say(decode(m[0])); else if (part.kind === "text") say(part.text); else out.push(part);
    at = m.index + m[0].length;
  }
  say(decode(String(text ?? "").slice(at)));
  return out;
}

// The same as plain words: a link as "label (address)", or the address alone when that's its label.
export const slackPlain = (text: string, names?: SlackNames): string =>
  slackParts(text, names).map((p) => (p.kind === "link" && p.text !== p.url && p.text !== p.url.replace(/^mailto:/i, "") ? `${p.text} (${p.url})` : p.text)).join("");

// A message's first line as a title: plain words, a link by its label alone, cut short.
export function slackTitle(text: string, names?: SlackNames, most = 80): string {
  const line = slackParts(text, names).map((p) => p.text).join("").split("\n").map((l) => l.replace(/\s+/g, " ").trim()).find(Boolean) ?? "";
  return line.length > most ? `${line.slice(0, most - 1).trimEnd()}…` : line;
}

// When a message was sent, from its ts (seconds, a dot, six digits). Null when it isn't one.
export function slackDate(ts: string): Date | null {
  const m = /^(\d{10})\.\d{6}$/.exec(String(ts ?? ""));
  return m ? new Date(Number(m[1]) * 1000) : null;
}
