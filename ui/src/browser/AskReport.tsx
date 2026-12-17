// "Ask for a bug report": a one-time upload link for someone who has no key to this outpost. They
// record the bug with the Outpost Recorder extension in their own Chrome and paste the link into
// it; the report arrives in the list here, marked as sent in. The link takes one report, lasts a
// day, and opens nothing else (src/services/browser/reportlinks.service.ts).
//
// The link is for the address they reach this outpost at, which isn't localhost:
// it's remembered once you've given it. The links still waiting are listed, to take back.
//

import { useEffect, useState } from "react";
import type { ReportLink } from "../../../src/shared/bugreport.ts";
import { storeGet, storeSet } from "../services/api.service.ts";
import { makeReportLink, reportLinks, revokeReportLink } from "../services/browser.service.ts";
import { when } from "../utils/format.ts";
import { Button, Field, Input } from "../parts/parts.tsx";

const ADDRESS_KEY = "camp-report-link-address";

export function AskReport({ onClose, onError }: { onClose: () => void; onError: (e: unknown) => void }) {
  const [name, setName] = useState("");
  const [origin, setOrigin] = useState(() => storeGet(ADDRESS_KEY) ?? "");
  const [addresses, setAddresses] = useState<string[]>([]);
  const [links, setLinks] = useState<ReportLink[]>([]);
  const [made, setMade] = useState<{ link: string; hours: number } | null>(null);
  const [copied, setCopied] = useState(false);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let alive = true;
    reportLinks().then((r) => {
      if (!alive) return;
      setLinks(r.links); setAddresses(r.addresses);
      setOrigin((o) => o || r.addresses[0] || "");
    }).catch(onError);
    return () => { alive = false; };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const make = async () => {
    if (busy) return;
    setBusy(true);
    try {
      const r = await makeReportLink(name, origin);
      storeSet(ADDRESS_KEY, new URL(r.link).origin);
      setMade(r); setLinks(r.links); setCopied(false); setName("");
    } catch (e) { onError(e); }
    finally { setBusy(false); }
  };
  const copy = async () => { if (!made) return; try { await navigator.clipboard.writeText(made.link); setCopied(true); } catch (e) { onError(e); } };
  const takeBack = async (id: string) => { try { setLinks((await revokeReportLink(id)).links); setMade(null); } catch (e) { onError(e); } };

  return (
    <form className="browser-record stopping browser-ask" aria-label="Ask for a bug report" onSubmit={(e) => { e.preventDefault(); void make(); }}>
      <p className="browser-ask-about">A link someone without a key can send one bug report through, recorded with the Outpost Recorder extension in their own Chrome. It takes one report, lasts a day, and opens nothing else.</p>
      <Field label="What it's about"><Input value={name} maxLength={80} placeholder="The save bug on the orders page" autoFocus onChange={(e) => setName(e.target.value)} /></Field>
      <Field label="The address they reach this outpost at">
        <Input value={origin} list="browser-ask-addresses" placeholder="https://mae.example.com" required onChange={(e) => setOrigin(e.target.value)} />
      </Field>
      <datalist id="browser-ask-addresses">{addresses.map((a) => <option key={a} value={a} />)}</datalist>
      {made && (
        <div className="browser-ask-made">
          <span className="pc-label">The link: send it to them. It isn't shown again.</span>
          <span className="browser-ask-link">
            <Input readOnly value={made.link} aria-label="The upload link" onFocus={(e) => e.target.select()} />
            <Button variant="quiet" small onClick={() => void copy()}>{copied ? "Copied" : "Copy"}</Button>
          </span>
        </div>
      )}
      {links.length > 0 && (
        <ul className="browser-ask-waiting" aria-label="Links waiting for a report">
          {links.map((l) => (
            <li key={l.id}>
              <span>{l.name || "A link with no name"} <small>· made {when(l.made)}, good until {when(l.expires)}</small></span>
              <Button variant="quiet" small onClick={() => void takeBack(l.id)}>Take back</Button>
            </li>
          ))}
        </ul>
      )}
      <div className="browser-record-actions">
        <Button variant="quiet" small onClick={onClose}>Close</Button>
        <Button type="submit" variant="primary" small disabled={busy || !origin.trim()}>{made ? "Make another link" : "Make the link"}</Button>
      </div>
    </form>
  );
}
