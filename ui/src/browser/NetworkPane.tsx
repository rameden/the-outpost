// The devtools' Network: each request the front tab's page made, live, in the order they started:
// method, name, status, type, size and time. Failures and answers of 400 and up stand out. Filter
// by kind and text, clear, or keep the log across new pages (otherwise the list starts again with
// each one). Click a row (or Enter on it) for its details beside the list (RequestDetails.tsx),
// where it can be copied as a cURL command. Save HAR saves the requests listed (the filter
// applies) as a HAR file (requestExport.ts), with their cookies and sign-in headers or without.

import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import type { BrowserRequest } from "../../../src/shared/browser.ts";
import { Icon } from "../components/bits.tsx";
import { storeGet, storeSet } from "../services/api.service.ts";
import { clearDevtools, requestsDetails } from "../services/browser.service.ts";
import { cx } from "../utils/format.ts";
import { bytes, DEVTOOLS_KEYS, isBad, KINDS, millis, requestName, statusText, typeLabel, visibleRows, type Kind } from "./devtools.ts";
import { saveFile } from "./copying.ts";
import { harName, harOf, holdsSecrets, signsIn, TAKEN_OUT } from "./requestExport.ts";
import { RequestDetails } from "./RequestDetails.tsx";

const SAID_MS = 5000; // how long "Copied …" and "Saved …" stay
const SECRETS_NOTE = `It holds ${signsIn("them")}: whoever has the file is signed in as you.`;

export function NetworkPane({ tab, requests, onError }: { tab: string; requests: BrowserRequest[]; onError: (e: unknown) => void }) {
  const [kind, setKind] = useState<Kind>("all");
  const [text, setText] = useState("");
  const [preserve, setPreserve] = useState(() => storeGet(DEVTOOLS_KEYS.preserve) === "1");
  const rows = useMemo(() => visibleRows(requests, { preserve, kind, text }), [requests, preserve, kind, text]);
  const [picked, setPicked] = useState<string | null>(null);
  const chosen = picked ? requests.find((r) => r.id === picked) : undefined;
  useEffect(() => { setPicked(null); }, [tab]);

  const clear = async () => { setPicked(null); try { await clearDevtools(tab, "network"); } catch (e) { onError(e); } };
  const total = rows.reduce((n, r) => n + (r.size ?? 0), 0);

  // What was just copied or saved, or why it couldn't be: under the bar, and read out.
  const [said, setSaid] = useState<{ text: string; bad?: boolean } | null>(null);
  const say = (text: string, bad = false) => setSaid({ text, bad });
  useEffect(() => { if (!said) return; const t = setTimeout(() => setSaid(null), SAID_MS); return () => clearTimeout(t); }, [said]);

  // The listed requests as a HAR file, named for the page they came from.
  const [saving, setSaving] = useState(false);
  const saveHar = async (secrets: boolean) => {
    if (!rows.length || saving) return;
    setSaving(true); setSaid(null);
    try {
      const { requests: got } = await requestsDetails(tab, rows.map((r) => r.id));
      const page = [...requests].reverse().find((r) => r.nav)?.url ?? rows[0].url;
      const name = harName(page, new Date());
      saveFile(name, `${JSON.stringify(harOf(got, { secrets }), null, 2)}\n`, "application/json");
      const gone = rows.length - got.length;
      const held = secrets ? (got.some(holdsSecrets) ? `, with ${signsIn("them")}.` : ".") : `, without ${TAKEN_OUT}. Their bodies may still hold personal data.`;
      say(`Saved ${got.length} ${got.length === 1 ? "request" : "requests"} as ${name}${held}${gone ? ` (${gone} no longer kept.)` : ""}`);
    } catch (e) { onError(e); }
    finally { setSaving(false); }
  };

  // The list stays at its foot as requests come, unless you've scrolled up (or picked one).
  const list = useRef<HTMLDivElement>(null);
  const stuck = useRef(true);
  useLayoutEffect(() => { const el = list.current; if (el && stuck.current && !picked) el.scrollTop = el.scrollHeight; }, [rows, picked]);

  // Up and down move through the rows, as in a real browser's list.
  const step = (e: KeyboardEvent<HTMLTableRowElement>, i: number) => {
    const to = e.key === "ArrowDown" ? i + 1 : e.key === "ArrowUp" ? i - 1 : -1;
    if (e.key === "Enter" || e.key === " ") { e.preventDefault(); setPicked(rows[i].id); return; }
    if (e.key === "Escape" && picked) { e.preventDefault(); setPicked(null); return; }
    if (to < 0 || to >= rows.length) return;
    e.preventDefault();
    const next = e.currentTarget.parentElement?.children[to] as HTMLElement | undefined;
    next?.focus();
    if (picked) setPicked(rows[to].id);
  };

  return (
    <div className={cx("devtools-network", chosen && "picked")}>
      <div className="devtools-bar">
        <button type="button" className="hist-icon" aria-label="Clear the requests" title="Clear the requests" onClick={() => void clear()}><Icon name="trash" /></button>
        <input className="devtools-filter" type="search" aria-label="Filter the requests" placeholder="Filter" value={text} onChange={(e) => setText(e.target.value)} spellCheck={false} />
        <div className="devtools-chips" role="radiogroup" aria-label="Kind">
          {KINDS.map((k) => (
            <button key={k.kind} type="button" role="radio" className="devtools-chip" aria-checked={kind === k.kind} onClick={() => setKind(k.kind)}>{k.label}</button>
          ))}
        </div>
        <label className="devtools-check" title="Keep the requests when the page loads another">
          <input type="checkbox" checked={preserve} onChange={(e) => { setPreserve(e.target.checked); storeSet(DEVTOOLS_KEYS.preserve, e.target.checked ? "1" : "0"); }} /> Preserve log
        </label>
        <span className="devtools-har">
          <button type="button" className="btn small" disabled={!rows.length || saving} aria-busy={saving || undefined}
            title={`Save the requests listed as a HAR file. ${SECRETS_NOTE}`} onClick={() => void saveHar(true)}>Save HAR</button>
          <button type="button" className="btn small" disabled={!rows.length || saving} aria-label="Save HAR without cookies, sign-in headers, keys or tokens"
            title={`Save the requests listed as a HAR file, without ${TAKEN_OUT}. Their bodies may still hold personal data.`} onClick={() => void saveHar(false)}>Save HAR without cookies</button>
        </span>
      </div>
      {/* (Always here, empty until there's something to say: a live region is read when its words change.) */}
      <div className={cx("devtools-said", said?.bad && "bad")} role="status">{said?.text}</div>
      <div className="devtools-split">
        <div className="devtools-requests" ref={list}
          onScroll={(e) => { const el = e.currentTarget; stuck.current = el.scrollHeight - el.scrollTop - el.clientHeight < 8; }}>
          <table className="devtools-table" aria-label="Requests">
            <thead>
              <tr><th className="c-method">Method</th><th className="c-name">Name</th><th className="c-status">Status</th><th className="c-type">Type</th><th className="c-size">Size</th><th className="c-time">Time</th></tr>
            </thead>
            <tbody>
              {rows.map((r, i) => (
                <tr key={r.id} tabIndex={0} aria-selected={r.id === picked} className={cx(isBad(r) && "bad", !r.done && "pending", r.id === picked && "selected")}
                  onClick={() => setPicked(r.id === picked ? null : r.id)} onKeyDown={(e) => step(e, i)}>
                  <td className="c-method">{r.method}</td>
                  <td className="c-name" title={r.url}>{requestName(r.url)}</td>
                  <td className="c-status" title={r.error ?? r.statusText}>{statusText(r)}</td>
                  <td className="c-type">{typeLabel(r.type)}</td>
                  <td className="c-size">{r.cached && !r.size ? "(cache)" : bytes(r.size)}</td>
                  <td className="c-time">{millis(r.ms)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {!rows.length && <div className="devtools-empty">{requests.length ? "No requests match the filter." : "No requests yet. They show here as the page makes them."}</div>}
        </div>
        {chosen && <RequestDetails key={chosen.id} tab={tab} request={chosen} onClose={() => setPicked(null)} say={say} />}
      </div>
      <div className="devtools-foot" aria-live="off">{rows.length} {rows.length === 1 ? "request" : "requests"}{total ? ` · ${bytes(total)}` : ""}{rows.length !== requests.length ? ` (of ${requests.length})` : ""}</div>
    </div>
  );
}
