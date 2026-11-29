// The inbox of reports from scheduled jobs (the Inbox page's Reports).

import { useContext } from "react";
import { api, errorText } from "../services/api.service.ts";
import { Empty, Icon } from "../components/bits.tsx";
import { ReadAloud } from "../components/ReadAloud.tsx";
import { VoiceOn } from "../context/VoiceOn.tsx";
import { cx } from "../utils/format.ts";
import { Markdown } from "../components/Markdown.tsx";
import type { CampState } from "../types/camp.ts";
import { complain } from "../components/StatusLine.tsx";
import { reportName } from "../utils/inbox.ts";

type Panel = { S: CampState; refresh: () => void };

// Unread entries count on the badge in Settings' menu. Marking one as read keeps it here, quieter.
export function Inbox({ S, refresh }: Panel) {
  const voice = useContext(VoiceOn);
  if (!S.inbox.length) return <Empty title="Inbox is empty">Reports from scheduled jobs land here, newest first. Runs that find nothing new stay quiet.</Empty>;
  const unread = S.inbox.filter((m) => !m.seen).length;
  const markRead = (which: { heading: string } | { all: true }) => api("/api/inbox/seen", which).then(refresh, (e) => complain(errorText(e)));
  return (
    <>
      <div className="panel-note inbox-note">
        <span>{unread ? `${unread} unread` : "All read."}</span>
        {unread > 1 && <button className="btn small" type="button" onClick={() => markRead({ all: true })}>Mark all as read</button>}
      </div>
      <ul className="list">
        {S.inbox.map((m, i) => (
          <li className={cx("card", m.seen && "inbox-read")} key={`${m.heading}-${i}`}>
            <div className="card-top">
              <span className="who"><Icon name="inbox" /> {reportName(m.heading.split(" · ").pop()!)}{!m.seen && <span className="pill live">New</span>}</span>
              <time>{m.heading.split(" · ")[0]}</time>
            </div>
            <Markdown text={m.body} style={{ marginTop: 6, fontSize: 13.5 }} />
            {(!m.seen || voice) && (
              <div className="card-actions">
                {!m.seen && <button className="btn small" type="button" onClick={() => markRead({ heading: m.heading })}>Mark as read</button>}
                <ReadAloud text={m.body} markdown what={`Inbox · ${reportName(m.heading.split(" · ").pop()!)}`} />
              </div>
            )}
          </li>
        ))}
      </ul>
    </>
  );
}
