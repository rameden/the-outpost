// The Browser panel's bug reports (src/shared/bugreport.ts): recording the front tab, the last five
// minutes made a report after the fact (look-back), a report someone else sent (a file, or a link
// to send one through), the list of those made, and the one being looked at.

import { useEffect, useRef, useState } from "react";
import type { BrowserState, BrowserTab } from "../../../src/shared/browser.ts";
import type { BugReportSummary } from "../../../src/shared/bugreport.ts";
import { importReport, listReports, reportLookback, startRecording } from "../services/browser.service.ts";
import { usePopover } from "../hooks/usePopover.ts";
import type { ReportFields } from "./ReportForm.tsx";

const MAX_REPORT_FILE = 32 * 1024 * 1024; // what the server takes for a bug report (reportimport.service.ts)

type Options = {
  state: BrowserState | null | undefined;
  front: BrowserTab | null;
  setProblem: (problem: string) => void;
  fail: (e: unknown) => void;
  say: (said: string) => void; // the panel's short note of what was just done
};

export function useBugReports({ state, front, setProblem, fail, say }: Options) {
  const recording = state?.recording;
  const reportsMenu = usePopover();
  const [reports, setReports] = useState<BugReportSummary[] | null>(null);
  const [viewing, setViewing] = useState<string | null>(null);
  const record = async () => {
    if (!front || recording) return;
    setProblem(""); setViewing(null);
    try { await startRecording(front.id); } catch (e) { fail(e); }
  };
  // The last five minutes, made a report from the front tab.
  const lookback = state?.lookback;
  const [looking, setLooking] = useState(false);
  const [lookBusy, setLookBusy] = useState(false);
  const reportBack = async (form: ReportFields) => {
    if (!front || lookBusy) return;
    setLookBusy(true); setProblem("");
    try {
      const { report } = await reportLookback(front.id, { title: form.title, actual: form.actual, expected: form.expected, ...(form.wrong !== undefined ? { wrong: form.wrong.trim() || true } : {}) });
      setLooking(false);
      if (report) { say(`Saved the bug report “${report.title}”.`); setViewing(report.id); }
    } catch (e) { fail(e); } finally { setLookBusy(false); }
  };
  // A report from someone else: a file they sent (the recorder extension's .zip), or a link to send one through.
  const [asking, setAsking] = useState(false);
  const importFile = useRef<HTMLInputElement>(null);
  const importFrom = async (file: File | undefined) => {
    if (!file) return;
    setProblem("");
    try {
      if (file.size > MAX_REPORT_FILE) throw new Error("That file is over 32 MB, which is more than a bug report may be.");
      const data = await new Promise<string>((ok, no) => { const r = new FileReader(); r.onload = () => ok(String(r.result).replace(/^[^,]*,/, "")); r.onerror = () => no(r.error ?? new Error("The file couldn't be read.")); r.readAsDataURL(file); });
      const { report } = await importReport(file.name, data);
      say(`Imported the bug report “${report.title}”.`); setViewing(report.id);
    } catch (e) { fail(e); }
  };
  const reportsOpen = reportsMenu.open;
  useEffect(() => {
    if (!reportsOpen) return;
    let alive = true;
    setReports(null);
    listReports().then((r) => { if (alive) setReports(r.reports); }).catch((e) => { if (alive) { setReports([]); fail(e); } });
    return () => { alive = false; };
  }, [reportsOpen]); // eslint-disable-line react-hooks/exhaustive-deps

  return {
    recording, record, reportsMenu, reports, viewing, setViewing,
    lookback, looking, setLooking, lookBusy, reportBack,
    asking, setAsking, importFile, importFrom,
  };
}

export type BugReports = ReturnType<typeof useBugReports>;
