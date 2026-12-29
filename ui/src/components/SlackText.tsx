// A Slack message's text, drawn: people, channels and @here as names, a link as its label, and the
// three characters Slack writes as entities put back (src/shared/slackmrkdwn.ts reads the markup).
// Bold, italics, code and :emoji: stay as written. links: false where the text sits in something
// that's pressed itself, so a link there is its label with the address as its tip.

import { slackParts, type SlackNames } from "../../../src/shared/slackmrkdwn.ts";

export function SlackText({ text, names, links = true }: { text: string; names?: SlackNames; links?: boolean }) {
  return (
    <>
      {slackParts(text, names).map((p, i) =>
        p.kind === "text" ? p.text
        : p.kind === "link" ? (links
          ? <a key={i} className="slack-link" href={p.url} target="_blank" rel="noopener noreferrer" title={p.url}>{p.text}</a>
          : <span key={i} className="slack-link" title={p.url}>{p.text}</span>)
        : <span key={i} className="slack-name">{p.text}</span>)}
    </>
  );
}
