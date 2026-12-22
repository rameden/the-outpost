// Settings → Models → Prices you've set: what another provider's model costs you, for the ones the
// camp has no price for (or where yours isn't the listed one). A model with no price is counted at
// the dearest there is, so a free tier has to be said to be one: "It's free" sets both to nothing.

import { useState, type FormEvent } from "react";
import { api, errorText } from "../services/api.service.ts";
import { ModelSelect } from "../components/ModelSelect.tsx";
import { forgetModelLists } from "../hooks/useModelList.ts";
import { Banner, Button, Input, SettingsActions, SettingsListRow, SettingsNote } from "../parts/parts.tsx";
import type { CampState, ModelList } from "../types/camp.ts";
import { w } from "../utils/words.ts";

type Models = ModelList["models"];
const each = (n: number) => `$${n}`;

export function ModelPrices({ S, models, providers, refresh }: { S: CampState; models: Models | undefined; providers: { id: string; name: string }[]; refresh: () => void }) {
  const [model, setModel] = useState("");
  const [input, setInput] = useState("");
  const [output, setOutput] = useState("");
  const [error, setError] = useState("");
  const prices = Object.entries(S.settings.modelPrices ?? {});
  const every = (id: string) => providers.find((p) => id === `${p.id}:`);
  const nameOf = (id: string) => { const p = every(id); return p ? `Every ${p.name} model` : models?.find((m) => m.id === id)?.name ?? id; };
  const save = async (id: string, price: { input: number; output: number } | null) => {
    setError("");
    try {
      await api("/api/providers/price", { model: id, input: price?.input ?? null, output: price?.output ?? null });
      forgetModelLists(); // the prices beside the models came with the list
      if (price) { setModel(""); setInput(""); setOutput(""); }
      refresh();
    } catch (e) { setError(errorText(e)); }
  };
  const submit = (ev: FormEvent) => {
    ev.preventDefault();
    // An empty box isn't a price of nothing: free is said with its own button.
    if (!model) return setError("Pick a model first.");
    if (!input.trim() || !output.trim()) return setError("Give both prices, or press It's free.");
    void save(model, { input: Number(input), output: Number(output) });
  };
  return (
    <SettingsListRow title="Prices you've set" note={`What other providers' models cost you, in dollars per million tokens. One with no price here or listed is counted at ${S.spend.guessed.at}, so a budget holds. If your key is on a free tier, say so here. Counted from the next request on.`}>
      {prices.map(([id, p]) => (
        <SettingsNote key={id}>{nameOf(id)}: {p.input || p.output ? `${each(p.input)} in / ${each(p.output)} out` : "free"}{" "}
          <Button small aria-label={`Forget the price of ${nameOf(id)}`} onClick={() => void save(id, null)}>Forget</Button></SettingsNote>
      ))}
      {providers.length ? <form onSubmit={submit}>
        <div className="prov-small">
          <ModelSelect label="Model to price" value={model} models={models?.filter((m) => m.provider)} onChange={setModel}
            extras={[{ value: "", label: "Pick a model" }, ...providers.map((p) => ({ value: `${p.id}:`, label: `Every ${p.name} model` }))]} />
        </div>
        <SettingsActions>
          <Input className="learn-count" type="number" min="0" step="any" aria-label="Dollars per million tokens in" placeholder="$ in" value={input} onChange={(ev) => setInput(ev.target.value)} />
          <Input className="learn-count" type="number" min="0" step="any" aria-label="Dollars per million tokens out" placeholder="$ out" value={output} onChange={(ev) => setOutput(ev.target.value)} />
          <Button small variant="primary" type="submit">Save the price</Button>
          <Button small disabled={!model} onClick={() => void save(model, { input: 0, output: 0 })}>It's free</Button>
        </SettingsActions>
      </form> : <SettingsNote>Connect a provider under API keys first. Claude's prices are listed in the {w("camp")} already.</SettingsNote>}
      {error && <Banner tone="bad" title={error} />}
    </SettingsListRow>
  );
}
