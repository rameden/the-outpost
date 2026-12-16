import { useState } from "react";
import { api, errorText } from "../services/api.service.ts";
import { Button, Plate, PlateBody, Stamp } from "../parts/parts.tsx";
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
    <Plate className="offer-card" title={offer.what} stamp={<Stamp>Offer</Stamp>}
      foot={<>
        <Button small variant="primary" disabled={busy} onClick={on}>{busy ? "Turning it on…" : "Turn it on"}</Button>
        <span className="pc-meta">{note || "It only starts work for what arrives from now on, and you can switch it off again here."}</span>
      </>}>
      <PlateBody>
        <p className="pc-meta">{outpostName()} could take this over</p>
        <p>{offer.why}</p>
      </PlateBody>
    </Plate>
  );
}
