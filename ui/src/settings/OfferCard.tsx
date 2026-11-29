import { useState } from "react";
import { api, errorText } from "../services/api.service.ts";
import { Icon } from "../components/bits.tsx";
import type { Offer } from "../types/camp.ts";
import { outpostName } from "../config/outpost.ts";

// One thing the camp could take over, with the one click that turns it on (also shown on Today).
export function OfferCard({ offer, onDone }: { offer: Offer; onDone: () => void }) {
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");
  async function on() {
    setBusy(true); setNote("");
    try { await api("/api/triggers", { action: "add", trigger: offer.trigger }); onDone(); } catch (e) { setNote(errorText(e)); }
    setBusy(false);
  }
  return (
    <section className="home-offer">
      <div className="card-top"><span className="who"><Icon name="spark" /> {offer.what}</span><span className="pill live">{outpostName()} could take this over</span></div>
      <p>{offer.why}</p>
      <div className="card-actions">
        <button type="button" className="btn small primary" disabled={busy} onClick={on}>{busy ? "Turning it on…" : "Turn it on"}</button>
        <span className="meta">{note || "It only starts work for what arrives from now on, and you can switch it off again here."}</span>
      </div>
    </section>
  );
}
