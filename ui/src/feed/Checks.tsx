// Under a run: the pull requests whose checks the camp is watching for the conversation, and how
// they came out. The run itself has ended; a check that failed brings the button that sends the
// crew member who asked to look into it.
import { useState } from "react";
import type { CheckRow } from "../../../src/services/projects/checkrows.service.ts";
import { api, errorText } from "../services/api.service.ts";
import { complain } from "../components/StatusLine.tsx";
import { Button, Spinner } from "../parts/parts.tsx";
import { loadChecks, setChecks, useChecks } from "./checks.ts";
import { NextStepButton } from "./NextStepButton.tsx";

export function CheckRows({ thread, after }: { thread: string; after: string }) {
  const rows = useChecks(thread).filter((c) => c.after === after);
  if (!rows.length) return null;
  return <div className="check-rows">{rows.map((c) => <Row key={c.id} thread={thread} c={c} />)}</div>;
}

function Row({ thread, c }: { thread: string; c: CheckRow }) {
  const [stopping, setStopping] = useState(false);
  const live = c.state === "watching";
  async function stop() {
    setStopping(true);
    try { setChecks(thread, (await api<{ checks: CheckRow[] }>("/api/checks", { thread, stop: c.id })).checks); }
    catch (e) { setStopping(false); complain(errorText(e)); void loadChecks(thread); }
  }
  return (
    <section className="check-row" data-state={c.state} aria-label={`Checks on pull request ${c.number}`}>
      {live && <Spinner label="" />}
      <div className="check-line">
        <span>{c.line}</span>
        <small>{live && c.trouble ? `GitHub couldn't be reached, trying again: ${c.trouble}` : c.title}</small>
      </div>
      <a href={c.url} target="_blank" rel="noreferrer">Open on GitHub</a>
      {live && <Button small disabled={stopping} title="Stop watching. The checks carry on at GitHub." onClick={stop}>{stopping ? "Stopping…" : "Stop watching"}</Button>}
      {c.step && <NextStepButton key={c.step.id} next={c.step} />}
    </section>
  );
}
