// Settings → Devices & uploads: signing in another browser, and the files you've attached.
import { useState } from "react";
import { api, errorText, SLOW_API_TIMEOUT_MS } from "../services/api.service.ts";
import { w } from "../utils/words.ts";
import type { CampState } from "../types/camp.ts";
import { MAX_REPORTS, MAX_REPORT_BYTES, MAX_REPORT_DAYS, REPORT_KEEPING } from "../../../src/shared/bugreport.ts";
import { Confirm } from "../components/Confirm.tsx";
import { tryIt } from "../components/StatusLine.tsx";
import { useRead } from "../hooks/useRead.ts";
import { Button, Input, Select, SettingRow } from "../parts/parts.tsx";

// The files you've attached, and clearing out the ones nothing uses any more. Nothing is deleted
// unless you press the button (which says what will go) or pick a number of days here.
type Sum = { batches: number; files: number; bytes: number };
type UploadsUsage = { files: number; bytes: number; clearable: Sum; unsure?: Sum & { why: string } }; // unsure: kept, since it can't be told whether they're unused
// (The first count after a start reads the whole archive, which can take a while.)
const slow = { timeoutMs: SLOW_API_TIMEOUT_MS };
const mb = (bytes: number) => (bytes < 1024 * 1024 ? `${Math.max(bytes ? 1 : 0, Math.round(bytes / 1024))} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`);
export function Uploads({ S, refresh }: { S: CampState; refresh: () => void }) {
  // (A count that couldn't be read is said to be unknown, not "nothing to delete".)
  const usage = useRead(async () => {
    const r = await api<UploadsUsage>("/api/uploads/usage", undefined, slow);
    if (!r?.clearable) throw new Error("The answer wasn't a count of your uploads.");
    return r;
  }, []);
  const u = usage.value;
  const load = usage.again;
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [said, setSaid] = useState("");
  const keep = S.settings.uploadKeepDays;
  const clear = async () => {
    setBusy(true);
    try {
      const r = await api<{ cleared: { files: number; bytes: number; unsure?: string } }>("/api/uploads/clear", {}, slow);
      setSaid(r.cleared.files ? `Deleted ${r.cleared.files} ${r.cleared.files === 1 ? "file" : "files"} (${mb(r.cleared.bytes)}).` : r.cleared.unsure ? `Nothing was deleted. ${r.cleared.unsure}` : "There was nothing to delete.");
    } catch (e) { setSaid(errorText(e)); }
    setBusy(false); setAsking(false); load();
  };
  const n = u?.clearable.files ?? 0;
  return (
    <>
      <SettingRow label="Uploads" wide help={<>Files you attach are kept in <code>camp/uploads</code>{u ? <>: {u.files} {u.files === 1 ? "file" : "files"}, {mb(u.bytes)}</> : null}. One is only ever deleted when it's at least a day old and nothing the {w("camp")} keeps refers to it any more: not a conversation in your history, however old, nor a pinned reference, a wiki page, a memory, a ticket or a job. Deleting is for good.</>}>
        <div className="pc-setrow__form">
        <Select aria-label="Delete unused uploads automatically" value={keep ?? ""} onChange={(ev) => tryIt(() => api("/api/uploads/keep", { days: ev.target.value ? Number(ev.target.value) : null }), refresh)}>
          <option value="">Keep them all</option>
          <option value="30">Delete unused ones after 30 days</option>
          <option value="90">Delete unused ones after 90 days</option>
          <option value="365">Delete unused ones after a year</option>
          {keep && ![30, 90, 365].includes(keep) && <option value={keep}>Delete unused ones after {keep} days</option>}
        </Select>
        <Button small disabled={!n || busy} onClick={() => { setSaid(""); setAsking(true); }}>{n ? `Delete ${n} unused now…` : u?.unsure ? "Nothing it can tell is unused" : u ? "Nothing unused to delete" : usage.error ? "Unused files not counted" : "Counting unused files…"}</Button>
        </div>
        {!u && usage.error && <span className="meta" role="alert"> Your uploads couldn't be counted: {usage.error} <Button small variant="quiet" onClick={load}>Try again</Button></span>}
        {u?.unsure && <span className="meta"> {u.unsure.why} That's {u.unsure.files} {u.unsure.files === 1 ? "file" : "files"}, {mb(u.unsure.bytes)}.</span>}
        {said && <span className="meta" role="status"> {said}</span>}
      </SettingRow>
      <SettingRow label="Bug reports" wide help={<>Reports recorded in the browser, or sent in to it, are kept in <code>camp/bugreports</code>. {REPORT_KEEPING}</>}>
        <span className="meta">Kept {MAX_REPORT_DAYS} days, with room for {MAX_REPORTS} reports or {MAX_REPORT_BYTES / 1024 / 1024 / 1024} GB. Delete one sooner from the browser's reports.</span>
      </SettingRow>
      {asking && u && (
        <Confirm title="Delete unused uploads?" action={`Delete ${n} ${n === 1 ? "file" : "files"}`} danger busy={busy} onConfirm={clear} onCancel={() => setAsking(false)}>
          <p>{n} {n === 1 ? "file" : "files"} ({mb(u.clearable.bytes)}) that nothing the {w("camp")} keeps refers to any more, each at least a day old.</p>
          <p>They're deleted from <code>camp/uploads</code> for good: there's no bin to get them back from.</p>
        </Confirm>
      )}
    </>
  );
}

// Signing in another browser: a one-time link, made here by a browser that's already in. And,
// when the camp is in LAN mode, where your other machines reach it.
export function OtherDevices({ S }: { S: CampState }) {
  const [link, setLink] = useState("");
  const [note, setNote] = useState("");
  const lan = S.settings.lan;
  const make = async () => {
    setNote("");
    try {
      const r = await api<{ link: string; minutes: number }>("/api/login/link", {});
      setLink(r.link);
      setNote(`Good once, for ${r.minutes} minutes.`);
    } catch (e) { setLink(""); setNote(errorText(e)); }
  };
  const copy = async () => {
    try { await navigator.clipboard.writeText(link); setNote("Copied."); }
    catch { setNote(`Select the link and copy it (this browser only copies for you over HTTPS or on the ${w("camp")}'s own machine).`); }
  };
  return (
    <SettingRow label="Other devices" wide help={lan
      ? <>Your other machines on this network reach the {w("camp")} at {lan.length ? lan.map((a, i) => <span key={a}>{i ? ", " : ""}<code>{a}</code></span>) : "this machine's network address (it has none just now)"}. It's plain HTTP, for a home network you trust. The terminal pane only opens on the {w("camp")}'s own machine.</>
      : <>Only this machine can reach the {w("camp")}. To use it from your other machines at home, start it with <code>CAMP_LAN=1</code> (see the README). A sign-in link is also how a second browser on this machine gets in.</>}>
      <Button small onClick={make}>Make a sign-in link</Button>
      {link && <> <Input className="signin-link" aria-label="Sign-in link" readOnly value={link} onFocus={(ev) => ev.currentTarget.select()} /> <Button small onClick={copy}>Copy</Button></>}
      {note && <span className="meta" role="status"> {note}</span>}
    </SettingRow>
  );
}
