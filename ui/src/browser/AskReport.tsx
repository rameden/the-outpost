// "Ask for a bug report": a one-time upload link for someone who has no key to this outpost. They
// record the bug with the Outpost Recorder extension in their own Chrome and paste the link into
// it; the report arrives in the list here, marked as sent in. The link takes one report, lasts a
// day, and opens nothing else (src/services/browser/reportlinks.service.ts).
//
// The link is for the address they reach this outpost at, which is your relay's, not localhost:
// it's remembered once you've given it. The links still waiting are listed, to take back.
//
// The relay's door stays in front of the link as it is in front of everything else: a link opens
// nothing past it. Someone outside your network has to be on the door's sign-in list before their
// upload gets through, and the form says so; the extension tells them to sign in when the door
// turns the upload away, and a saved file needs none of it.

import { useEffect, useState } from "react";
import type { ReportLink } from "../../../src/shared/bugreport.ts";
import { storeGet, storeSet } from "../services/api.service.ts";
import { makeReportLink, reportLinks, revokeReportLink } from "../services/browser.service.ts";
import { when } from "../utils/format.ts";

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
      <label>What it's about<input value={name} maxLength={80} placeholder="The save bug on the orders page" autoFocus onChange={(e) => setName(e.target.value)} /></label>
      <label>The address they reach this outpost at (your relay's)
        <input value={origin} list="browser-ask-addresses" placeholder="https://mae.example.com" required onChange={(e) => setOrigin(e.target.value)} />
        <datalist id="browser-ask-addresses">{addresses.map((a) => <option key={a} value={a} />)}</datalist>
      </label>
      <p className="browser-ask-about browser-ask-door">The link doesn't open your relay's door. Someone outside your network must be on its sign-in list first (their Google address, added with <code>scripts/relay/relay.sh google</code>) and signed in there in the browser they record with. Otherwise ask them to save the report as a file, and bring it in with Import a report.</p>
      {made && (
        <label>The link: send it to them. It isn't shown again.
          <span className="browser-ask-link">
            <input readOnly value={made.link} aria-label="The upload link" onFocus={(e) => e.target.select()} />
            <button type="button" className="btn small quiet" onClick={() => void copy()}>{copied ? "Copied" : "Copy"}</button>
          </span>
        </label>
      )}
      {links.length > 0 && (
        <ul className="browser-ask-waiting" aria-label="Links waiting for a report">
          {links.map((l) => (
            <li key={l.id}>
              <span>{l.name || "A link with no name"} <small>· made {when(l.made)}, good until {when(l.expires)}</small></span>
              <button type="button" className="btn small quiet" onClick={() => void takeBack(l.id)}>Take back</button>
            </li>
          ))}
        </ul>
      )}
      <div className="browser-record-actions">
        <button type="button" className="btn small quiet" onClick={onClose}>Close</button>
        <button type="submit" className="btn small primary" disabled={busy || !origin.trim()}>{made ? "Make another link" : "Make the link"}</button>
      </div>
    </form>
  );
}
