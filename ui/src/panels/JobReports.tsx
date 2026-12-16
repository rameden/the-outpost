// The inbox of reports from scheduled jobs (the Inbox page's Reports).

import { useContext } from "react";
import { api, errorText } from "../services/api.service.ts";
import { Button, EmptyState, Plate, PlateBody, Stamp } from "../parts/parts.tsx";
import { plateNo } from "./plateNo.ts";
import { ReadAloud } from "../components/ReadAloud.tsx";
import { VoiceOn } from "../context/VoiceOn.tsx";
import { Markdown } from "../components/Markdown.tsx";
import { complain } from "../components/StatusLine.tsx";
import { reportName } from "../utils/inbox.ts";
import type { Panel } from "./types.ts";


// Unread entries count on the badge in Settings' menu. Marking one as read keeps it here, quieter.
export function JobReports({ S, refresh }: Panel) {
  const voice = useContext(VoiceOn);
  if (!S.inbox.length) return <EmptyState no="REPORTS 00" title="Inbox is empty">Reports from scheduled jobs land here, newest first. Runs that find nothing new stay quiet.</EmptyState>;
  const unread = S.inbox.filter((m) => !m.seen).length;
  const markRead = (which: { heading: string } | { all: true }) => api("/api/inbox/seen", which).then(refresh, (e) => complain(errorText(e)));
  return (
    <>
      <div className="panel-note inbox-note">
        <span>{unread ? `${unread} unread` : "All read."}</span>
        {unread > 1 && <Button small onClick={() => markRead({ all: true })}>Mark all as read</Button>}
      </div>
      <ul className="list">
        {S.inbox.map((m, i) => (
          <li className={m.seen ? "inbox-read" : undefined} key={`${m.heading}-${i}`}>
            <Plate className="rec" no={plateNo("REPORT", i)} title={reportName(m.heading.split(" · ").pop()!)}
              stamp={m.seen ? <Stamp>Read</Stamp> : <Stamp tone="wait">New</Stamp>}
              foot={(!m.seen || voice) && <>
                {!m.seen && <Button small onClick={() => markRead({ heading: m.heading })}>Mark as read</Button>}
                <ReadAloud text={m.body} markdown what={`Inbox · ${reportName(m.heading.split(" · ").pop()!)}`} />
              </>}>
              <PlateBody>
                <div className="meta">{m.heading.split(" · ")[0]}</div>
                <Markdown text={m.body} style={{ fontSize: 13.5 }} />
              </PlateBody>
            </Plate>
          </li>
        ))}
      </ul>
    </>
  );
}
