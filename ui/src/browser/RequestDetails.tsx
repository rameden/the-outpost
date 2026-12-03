// One request's details, beside the Network list: its headers both ways (cookie, set-cookie and
// authorization hidden until you show each), what it was answered with (asked of Chrome when you
// open Response; JSON pretty-printed, a picture shown), and how long each part of it took.
// Asked for again once the request has finished, so a slow one fills in. Copy as cURL makes it a
// command to run in a terminal (requestExport.ts): with its cookies and sign-in headers, or without.

import { useEffect, useState } from "react";
import type { BrowserRequest, BrowserRequestDetails, BrowserResponseBody } from "../../../src/shared/browser.ts";
import { Icon } from "../components/bits.tsx";
import { errorText } from "../services/api.service.ts";
import { requestDetails, responseBody } from "../services/browser.service.ts";
import { cx } from "../utils/format.ts";
import { copyText } from "./copying.ts";
import { BODY_LEFT_OUT, curlOf, signsIn, TAKEN_OUT } from "./requestExport.ts";
import { bytes, headerList, isSecretHeader, millis, readableBody, statusText, typeLabel } from "./devtools.ts";

type Part = "headers" | "response" | "timing";
const PARTS: { part: Part; label: string }[] = [{ part: "headers", label: "Headers" }, { part: "response", label: "Response" }, { part: "timing", label: "Timing" }];
const PHASES: { key: keyof NonNullable<BrowserRequestDetails["timing"]>; label: string }[] = [
  { key: "blocked", label: "Queued" }, { key: "dns", label: "DNS lookup" }, { key: "connect", label: "Connecting" }, { key: "ssl", label: "TLS" },
  { key: "send", label: "Sending" }, { key: "wait", label: "Waiting (first byte)" }, { key: "download", label: "Downloading" },
];

// say: what was copied, or why it couldn't be (bad), said under the Network bar.
export function RequestDetails({ tab, request, onClose, say }: { tab: string; request: BrowserRequest; onClose: () => void; say: (text: string, bad?: boolean) => void }) {
  const [part, setPart] = useState<Part>("headers");
  const [details, setDetails] = useState<BrowserRequestDetails | null>(null);
  const [problem, setProblem] = useState("");
  useEffect(() => {
    let live = true;
    requestDetails(tab, request.id).then((d) => { if (live) { setDetails(d); setProblem(""); } }).catch((e) => { if (live) setProblem(errorText(e)); });
    return () => { live = false; };
  }, [tab, request.id, request.done, request.status]);

  const copyCurl = async (secrets: boolean) => {
    if (!details) return;
    const curl = curlOf(details, { secrets });
    try { await copyText(curl.command); } catch (e) { say(errorText(e), true); return; }
    const body = BODY_LEFT_OUT[curl.body] ? ` Its body ${BODY_LEFT_OUT[curl.body]}.` : "";
    say(`${!secrets ? `Copied as cURL, without ${TAKEN_OUT}.${curl.body === "sent" ? " Its body may still hold personal data." : ""}`
      : curl.secrets ? `Copied, with ${signsIn("this request")}.` : "Copied as cURL."}${body}${curl.bash ? " It needs bash or zsh to run: a part of it holds a control character, written as $'…'." : ""}`);
  };

  return (
    <section className="devtools-details" aria-label={`Request ${request.url}`}>
      <div className="devtools-details-head">
        <button type="button" className="hist-icon" aria-label="Close the details" title="Close the details" onClick={onClose}><Icon name="x" /></button>
        <div role="tablist" aria-label="Request details" className="devtools-parts">
          {PARTS.map((p) => (
            <button key={p.part} type="button" role="tab" aria-selected={part === p.part} className={cx("devtools-part", part === p.part && "selected")} onClick={() => setPart(p.part)}>{p.label}</button>
          ))}
        </div>
      </div>
      <div className="devtools-copy">
        <button type="button" className="btn small" disabled={!details} title={`Copy this request as a cURL command, with ${signsIn("you")}: whoever runs it is signed in as you`}
          onClick={() => void copyCurl(true)}>Copy as cURL</button>
        <button type="button" className="btn small" disabled={!details} title={`Copy this request as a cURL command, without ${TAKEN_OUT}. Its body may still hold personal data.`}
          onClick={() => void copyCurl(false)}>Copy as cURL (without cookies)</button>
      </div>
      <div className="devtools-details-body" role="tabpanel" aria-label={PARTS.find((p) => p.part === part)!.label}>
        {problem && <div className="devtools-empty" role="status">{problem}</div>}
        {part === "headers" && <Headers request={request} details={details} />}
        {part === "response" && <Response tab={tab} request={request} />}
        {part === "timing" && <Timing request={request} details={details} />}
      </div>
    </section>
  );
}

function Headers({ request, details }: { request: BrowserRequest; details: BrowserRequestDetails | null }) {
  const general: [string, string | undefined][] = [
    ["URL", request.url], ["Method", request.method],
    ["Status", request.error ? `${statusText(request)} ${request.error}` : request.status !== undefined ? `${request.status}${request.statusText ? ` ${request.statusText}` : ""}` : "(pending)"],
    ["Type", typeLabel(request.type)], ["Address", details?.remote], ["Protocol", details?.protocol], ["From cache", request.cached ? "yes" : undefined],
  ];
  return (
    <div className="devtools-headers">
      <h4>General</h4>
      <dl>{general.filter(([, v]) => v).map(([k, v]) => <Header key={k} name={k} value={v!} plain />)}</dl>
      {details?.responseHeaders && <>
        <h4>Response headers</h4>
        <dl>{headerList(details.responseHeaders).map(([k, v]) => <Header key={k} name={k} value={v} />)}</dl>
      </>}
      {details && <>
        <h4>Request headers</h4>
        <dl>{headerList(details.requestHeaders).map(([k, v]) => <Header key={k} name={k} value={v} />)}</dl>
      </>}
      {details?.postData !== undefined && <>
        <h4>Request body</h4>
        <pre className="devtools-body">{readableBody(details.postData).text}</pre>
      </>}
    </div>
  );
}

// A header: name and value, the value out of sight for a cookie or a credential until you ask.
function Header({ name, value, plain }: { name: string; value: string; plain?: boolean }) {
  const secret = !plain && isSecretHeader(name);
  const [shown, setShown] = useState(false);
  return (
    <div className="devtools-header">
      <dt>{name}</dt>
      <dd>
        {secret && !shown
          ? <><span className="devtools-secret" aria-label="hidden">••••••••</span>
              <button type="button" className="devtools-reveal" aria-label={`Show the ${name.toLowerCase()} header`} onClick={() => setShown(true)}>Show</button></>
          : <>{value}{secret && <button type="button" className="devtools-reveal" aria-label={`Hide the ${name.toLowerCase()} header`} onClick={() => setShown(false)}>Hide</button>}</>}
      </dd>
    </div>
  );
}

function Response({ tab, request }: { tab: string; request: BrowserRequest }) {
  const [body, setBody] = useState<BrowserResponseBody | null>(null);
  const [problem, setProblem] = useState("");
  const ready = request.done && !request.error;
  useEffect(() => {
    if (!ready) return;
    let live = true;
    setBody(null); setProblem("");
    responseBody(tab, request.id).then((b) => { if (live) setBody(b); }).catch((e) => { if (live) setProblem(errorText(e)); });
    return () => { live = false; };
  }, [tab, request.id, ready]);
  if (request.error) return <div className="devtools-empty">No answer came: {request.error}.</div>;
  if (!request.done) return <div className="devtools-empty">Still loading…</div>;
  if (problem) return <div className="devtools-empty" role="status">{problem}</div>;
  if (!body) return <div className="devtools-empty">Asking Chrome…</div>;
  if (!body.body && !body.cut) return <div className="devtools-empty">No body.</div>;
  const mime = body.mimeType ?? request.mimeType ?? "";
  if (body.base64) {
    if (body.cut) return <div className="devtools-empty">{bytes(body.size)} of {mime || "binary"}: too big to show here.</div>;
    if (/^image\//.test(mime)) return <div className="devtools-image"><img src={`data:${mime};base64,${body.body}`} alt={`The image this request loaded (${bytes(body.size)})`} /></div>;
    return <div className="devtools-empty">{bytes(body.size)} of {mime || "binary data"}: not shown.</div>;
  }
  const { text } = readableBody(body.body, mime);
  return (
    <>
      {body.cut && <div className="devtools-note">Only the first 1 MB of {bytes(body.size)} is shown.</div>}
      <pre className="devtools-body">{text}</pre>
    </>
  );
}

function Timing({ request, details }: { request: BrowserRequest; details: BrowserRequestDetails | null }) {
  const t = details?.timing;
  const phases = PHASES.filter((p) => typeof t?.[p.key] === "number");
  const longest = Math.max(1, ...phases.map((p) => t![p.key]!));
  if (!phases.length) return <div className="devtools-empty">{request.done ? `${millis(request.ms) || "No time"} in all. Chrome gave no breakdown for this one.` : "Still loading…"}</div>;
  return (
    <div className="devtools-timing">
      <table>
        <tbody>
          {phases.map((p) => (
            <tr key={p.key}>
              <th scope="row">{p.label}</th>
              <td className="devtools-timing-bar"><span style={{ width: `${(t![p.key]! / longest) * 100}%` }} /></td>
              <td className="devtools-timing-ms">{millis(t![p.key])}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {request.ms !== undefined && <p>{millis(request.ms)} in all.</p>}
    </div>
  );
}
