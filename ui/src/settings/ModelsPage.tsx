// Settings → Models: the accounts the crew's models come through, as two groups of tiles. Plans are
// signed in with your own account (the Claude subscription, the ChatGPT plan, a runner's CLI); API
// keys are billed per token (Anthropic, DeepSeek, Gemini, Groq, OpenAI, OpenRouter). Clicking a tile
// opens its panel under its group, one at a time: connecting or forgetting a key, signing in, whether
// it runs the crew (Claude's two), which of its models Auto may pick, and whether a confidential
// project may go to it. A key is checked with the provider, kept on this machine (camp/providers.json,
// readable only by you, off limits to the crew), and never shown again.
//
// Below the tiles: how Auto has done so far, with what it is folded away, then the camp's own rows
// (the small-jobs model, the wiki's models guide, and what to know about other providers).

import { useEffect, useState, type ReactNode } from "react";
import { api, errorText } from "../services/api.service.ts";
import { say } from "../services/bus.service.ts";
import { AUTO_CHOICES } from "../components/ModelSelect.tsx";
import { forgetModelLists, useModelList } from "../hooks/useModelList.ts";
import { ModelSelect } from "../components/ModelSelect.tsx";
import { Runner, runnerStatus, useRunners } from "./Runners.tsx";
import { ChatGPTPlan, usePlanSettings } from "./ChatGPTPlan.tsx";
import type { PlanClient } from "../services/chatgpt-plan.service.ts";
import { ask } from "../components/Confirm.tsx";
import { switchRuntime } from "../services/runtime.service.ts";
import { autoName, cx, money } from "../utils/format.ts";
import type { CampState, ModelList, ProviderState } from "../types/camp.ts";

import { w, a as an, cap } from "../utils/words.ts";
type ModelProvider = Omit<ProviderState, "id"> & { id: ProviderState["id"] | "anthropic"; environment?: boolean };

// away: this browser isn't on the camp's own machine. The Anthropic key is set only there (the
// camp refuses it from anywhere else); the saved one can still be forgotten from here.
function Provider({ p, refresh, away, label = p.name }: { p: ModelProvider; refresh: () => void; away?: boolean; label?: string }) {
  const [key, setKey] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const anthropic = p.id === "anthropic";
  const connect = async (importEnvironment = false) => {
    setBusy(true); setError("");
    try {
      await api(anthropic ? "/api/anthropic/key" : "/api/providers/connect", anthropic ? importEnvironment ? { import: true } : { key } : { id: p.id, key });
      setKey(""); forgetModelLists(); refresh();
    }
    catch (e) { setError(errorText(e)); }
    setBusy(false);
  };
  const disconnect = async () => {
    if (anthropic && !await ask({ title: "Remove the saved Anthropic key?", body: p.environment ? "API work will use the environment key instead." : "API work will need another key. Your Claude subscription is unchanged.", action: "Disconnect and forget the key", danger: true })) return;
    setBusy(true); setError("");
    try {
      await api(anthropic ? "/api/anthropic/key" : "/api/providers/disconnect", anthropic ? { key: null } : { id: p.id });
      forgetModelLists(); refresh();
    } catch (e) { setError(errorText(e)); }
    setBusy(false);
  };
  return (
    <section className="prov" aria-label={label}>
      <div className="prov-head">
        <h4>{label}</h4>
        {p.connected
          ? <span className="pill done">Connected{p.models ? ` · ${p.models} ${p.models === 1 ? "model" : "models"}${p.free ? `, ${p.free} free` : ""}` : ""}</span>
          : <span className="pill">Not connected</span>}
      </div>
      <p className="set-note">{p.privacy}</p>
      {p.connected && !anthropic && (
        <label className="fb-keep prov-approve">
          <input type="checkbox" checked={p.approved} disabled={busy}
            onChange={(ev) => { setError(""); api("/api/providers/approve", { id: p.id, on: ev.target.checked }).then(refresh, (e) => setError(errorText(e))); }} />
          {p.name} is approved for confidential projects
          <span className="field-hint">{p.approved
            ? `Projects marked confidential (web: careful or off) may be sent to ${p.name}. This is your say-so: the ${w("camp")} can't check your agreement with them. While "Review with a different provider" is on (Limits & budget), ${p.name} may also stand in as the reviewer: it's sent the diff and bills you for that review.`
            : `Until you tick this, a project marked confidential is never sent to ${p.name}, and it never stands in as the reviewer of the ${w("crew")}'s changes.`}</span>
        </label>
      )}
      {p.connected ? (
        <div className="set-actions">
          {p.from === "env"
            ? <>
              <span className="meta">Its key comes from where the {w("camp")} was started, so it's changed there.</span>
              {anthropic && !away && <button type="button" className="btn small" disabled={busy} onClick={() => connect(true)}>{busy ? "Checking…" : "Import environment key"}</button>}
            </>
            : <button type="button" className="btn small danger" disabled={busy} onClick={disconnect}>Disconnect and forget the key</button>}
        </div>
      ) : anthropic && away ? (
        <p className="set-note" role="note">An Anthropic key is set only on the {w("camp")}'s own machine: open Settings → Models in a browser there.</p>
      ) : (
        <form className="prov-key" onSubmit={(ev) => { ev.preventDefault(); if (key.trim()) void connect(); }}>
          <input type="password" value={key} autoComplete="off" spellCheck={false} aria-label={`${p.name} API key`} placeholder={`Paste your ${p.name} API key`} onChange={(ev) => { setKey(ev.target.value); setError(""); }} />
          <button type="submit" className="btn small primary" disabled={busy || !key.trim()}>{busy ? "Checking…" : "Connect"}</button>
          <a href={p.keysAt} target="_blank" rel="noopener noreferrer">Get a key</a>
        </form>
      )}
      {error && <div className="form-error" role="alert">{error}</div>}
    </section>
  );
}

// Auto: how the tasks it has run so far came out (/api/routing), as three figures, with what it is
// and where it's turned on folded under "How Auto chooses".
type Routing = { policy: string; arms: { arm: string; source: string; tasks: number; completed: number; usdPerSuccess: number | null }[] };
function AutoInfo({ models, subscription, kept }: { models?: number; subscription: boolean; kept: ReactNode }) {
  const [routing, setRouting] = useState<Routing | null>(null);
  useEffect(() => { let on = true; api<Routing>("/api/routing").then((r) => { if (on && Array.isArray(r?.arms)) setRouting(r); }, () => {}); return () => { on = false; }; }, []);
  const ran = (routing?.arms ?? []).filter((a) => a.source === "observed" && a.arm.startsWith("auto") && a.tasks > 0);
  const tasks = ran.reduce((n, a) => n + a.tasks, 0);
  const finished = ran.reduce((n, a) => n + a.completed, 0);
  const priced = ran.filter((a) => a.usdPerSuccess != null && a.completed > 0);
  const priceOf = priced.reduce((n, a) => n + a.completed, 0);
  const each = priceOf ? priced.reduce((n, a) => n + a.usdPerSuccess! * a.completed, 0) / priceOf : null;
  return (
    <>
      <h4 className="set-sub">Auto</h4>
      {ran.length > 0 && (
        <div className="auto-figures" aria-hidden="true">
          <div><span>Tasks run</span><b>{tasks}</b></div>
          <div><span>Finished</span><b>{finished}</b></div>
          <div><span>Cost each</span><b>{each == null ? "–" : money(each)}</b></div>
        </div>
      )}
      {routing && (
        <p className="set-note" role="status" aria-label="How Auto has done">
          {ran.length
            ? <>So far: {ran.map((a) => `${autoName(a.arm)} has run ${a.tasks} ${a.tasks === 1 ? "task" : "tasks"} and finished ${a.completed}${a.usdPerSuccess != null ? ` (${money(a.usdPerSuccess)} each)` : ""}`).join("; ")}.</>
            : <>Nothing has run on Auto yet.</>}
          {" "}<span className="meta">Policy {routing.policy}.</span>
        </p>
      )}
      {kept}
      <details className="models-more">
        <summary>How Auto chooses</summary>
        <p className="set-note">Instead of one fixed model, {an("crew")} member or a conversation can run on Auto. For each task it looks at how hard the work is, how much rides on it and how big the request is, then picks a model and an effort from the ones you can use{models ? ` (${models} right now)` : ""}. It moves to another when the one it chose keeps failing, is rate limited, or is too small for the conversation, waits out an outage rather than giving up, and says in the feed which model it used and why. On a close call it leans to Claude: another provider's model has to be clearly cheaper, or clearly likelier to finish, to be chosen over it.{subscription ? " On your Claude subscription it chooses at the start of a run; moving to another model part-way needs the API." : ""}</p>
        <ul className="prov-notes">
          {AUTO_CHOICES.map((a) => <li key={a.id}><b>{autoName(a.id)}{a.id === "auto:balanced" ? " (recommended)" : ""}.</b> {a.tip[0].toUpperCase()}{a.tip.slice(1)}.</li>)}
          <li><b>Where it's turned on.</b> Per {w("crew")} member under Settings → {w("Crew")} (Model), or for one conversation in the model picker beside the message box. Small jobs can use it too, below.</li>
          <li><b>Which models it may use.</b> Each plan's and key's panel above has a switch for it. A model switched off there is never chosen by Auto; you can still pick it yourself.</li>
          <li><b>It keeps to your rules.</b> A confidential project only goes to providers you've approved, and a run's budget is a hard limit on what it picks.</li>
          <li><b>It learns from how runs end.</b> A run whose last check passed counts for the model that did it, and one that failed counts against it, in <code>camp/routing-evidence.json</code>. Every choice, with its reason, is written to <code>camp/routing.jsonl</code>.</li>
        </ul>
      </details>
    </>
  );
}

// Which models Auto may pick, in the panel of the plan or key they come through. A model switched off
// here is never chosen by Auto, for crew, conversations or small jobs (settings autoExclude); you can
// still pick it yourself. Claude's few models are a row each; another provider is one row (its switch
// covers all its models, as the prefix "<provider>:"), with "Choose…" opening a searchable list of its models.
type Models = ModelList["models"];
const providerOf = (m: Models[number]) => m.id.slice(0, m.id.indexOf(":"));
function AutoModels({ models, excluded, refresh, onError }: { models: Models; excluded: string[]; refresh: () => void; onError: (e: string) => void }) {
  const [open, setOpen] = useState("");
  const off = (id: string) => excluded.some((x) => id === x || id.startsWith(x));
  const set = (model: string, on: boolean) => api("/api/providers/auto-exclude", { model, on }).then(refresh, (e) => onError(errorText(e)));
  const claude = models.filter((m) => !m.provider);
  const providers = [...new Set(models.filter((m) => m.provider).map((m) => m.provider!))].map((name) => {
    const list = models.filter((m) => m.provider === name);
    return { name, id: providerOf(list[0]), list };
  });
  if (!models.length) return null;
  return (
    <>
      <p className="field-label">Auto may use</p>
      <div className="auto-models" role="list">
        {claude.map((m) => (
          <div key={m.id} className="auto-row" role="listitem">
            <label className="switch"><input type="checkbox" checked={!off(m.id)} aria-label={`Auto may use ${m.name}`} onChange={(ev) => set(m.id, ev.target.checked)} /> {m.name}</label>
          </div>
        ))}
        {providers.map((p) => {
          const whole = excluded.includes(`${p.id}:`);
          const allowed = whole ? 0 : p.list.filter((m) => !off(m.id)).length;
          return (
            <div key={p.id} className="auto-row" role="listitem">
              <label className="switch"><input type="checkbox" checked={!whole} aria-label={`Auto may use ${p.name}`} onChange={(ev) => set(`${p.id}:`, ev.target.checked)} /> {p.name}</label>
              <span className="meta">{whole ? "Off" : allowed === p.list.length ? `All ${p.list.length} models` : `${allowed} of ${p.list.length} models`}</span>
              <button type="button" className="btn small" disabled={whole} aria-expanded={open === p.id} onClick={() => setOpen(open === p.id ? "" : p.id)}>{open === p.id ? "Done" : "Choose…"}</button>
              {open === p.id && !whole && <ProviderModels name={p.name} list={p.list} off={off} set={set} />}
            </div>
          );
        })}
      </div>
    </>
  );
}
function ProviderModels({ name, list, off, set }: { name: string; list: Models; off: (id: string) => boolean; set: (model: string, on: boolean) => void }) {
  const [q, setQ] = useState("");
  const shown = list.filter((m) => `${m.name} ${m.id}`.toLowerCase().includes(q.trim().toLowerCase()));
  const dupes = new Set(list.filter((m, i) => list.findIndex((n) => n.name === m.name) !== i).map((m) => m.name));
  return (
    <div className="auto-pick">
      {list.length > 8 && <input type="search" className="auto-search" value={q} placeholder={`Search ${list.length} ${name} models`} aria-label={`Search ${name} models`} onChange={(ev) => setQ(ev.target.value)} />}
      <div className="auto-pick-list">
        {shown.map((m) => (
          <label key={m.id} className="auto-pick-item">
            <input type="checkbox" checked={!off(m.id)} aria-label={`Auto may use ${m.name}${dupes.has(m.name) ? ` (${m.id})` : ""}`} onChange={(ev) => set(m.id, ev.target.checked)} />
            <span>{m.name}{m.free ? <span className="meta"> · free</span> : null}{dupes.has(m.name) && <span className="meta"> · {m.id.slice(m.id.indexOf(":") + 1)}</span>}</span>
          </label>
        ))}
        {!shown.length && <p className="set-note">No {name} model matches “{q}”.</p>}
      </div>
    </div>
  );
}

// A plan or key on the page: its tile, and the panel that opens under its group when it's clicked.
type Tile = { id: string; name: string; status: string; ok?: boolean; crew?: boolean; panel: ReactNode };
function Tiles({ label, note, tiles, open, setOpen }: { label: string; note?: ReactNode; tiles: Tile[]; open: string; setOpen: (id: string) => void }) {
  const shown = tiles.find((t) => t.id === open);
  return (
    <div className="prov-group" role="group" aria-label={label}>
      <h4 className="set-sub">{label}</h4>
      <div className="prov-tiles">
        {tiles.map((t) => (
          <button key={t.id} type="button" className={cx("prov-tile", t.crew && "crew", t.id === open && "open")} aria-expanded={t.id === open}
            aria-controls={t.id === open ? `prov-panel-${t.id}` : undefined} onClick={() => setOpen(t.id === open ? "" : t.id)}>
            <span className="prov-tile-name">{t.name}</span>
            <span className={t.ok ? "pill done" : "pill"}>{t.status}</span>
          </button>
        ))}
      </div>
      {shown && (
        <div className="prov-panel" id={`prov-panel-${shown.id}`}>
          <button type="button" className="prov-panel-close" aria-label={`Close ${shown.name}`} onClick={() => setOpen("")}>✕</button>
          {shown.panel}
        </div>
      )}
      {note && <p className="set-note">{note}</p>}
    </div>
  );
}

// What runs the crew, from the panel of the plan or key that would run it: the Claude subscription
// (through Claude Code) or the Anthropic API. CAMP_RUNTIME set for the server keeps it where it is.
function RunsTheCrew({ S, refresh, runtime }: { S: CampState; refresh: () => void; runtime: "claude-code" | "api" }) {
  const locked = S.settings.runtimeLocked;
  if (S.runtime === runtime) return <p className="set-note" role="status">This runs the {w("crew")}. Applies from the next run; nothing running is interrupted.</p>;
  if (locked) return <p className="set-note">CAMP_RUNTIME={locked} is set for this server, so what runs the {w("crew")} can't be changed here.</p>;
  return (
    <div className="set-actions">
      <button type="button" className="btn small" onClick={() => void switchRuntime(runtime, refresh)}>{runtime === "api" ? `Run the ${w("crew")} on the API` : `Run the ${w("crew")} on your subscription`}</button>
      <span className="field-hint">From the next run. Nothing running is interrupted.</span>
    </div>
  );
}

const count = (n: number, one: string) => `${n} ${n === 1 ? one : `${one}s`}`;

// locked: the ChatGPT plan's card while it waits to be unlocked on this machine (PlanPilot's OwnerModels).
export function ModelsPage({ S, refresh, plan, locked }: { S: CampState; refresh: () => void; plan?: PlanClient; locked?: ReactNode }) {
  const panel = usePlanSettings(S.here === false ? undefined : plan);
  // The panel draws nothing while it loads or when the plan is off with no sign-in kept.
  const status = panel?.data.status;
  const planShown = !!panel && (status ? status.enabled || !!status.signOut : !!panel.data.error);
  const planCard = planShown ? <ChatGPTPlan panel={panel!} /> : locked;
  const providers = S.providers ?? [];
  const connected = [S.anthropic?.connected ? `anthropic:${S.anthropic.from}` : "", ...providers.filter((p) => p.connected).map((p) => p.id)].join(",");
  // The list changes with what's connected.
  const { list, error: listError } = useModelList(`${S.runtime}|${connected}`);
  const runners = useRunners(connected, refresh);
  const [open, setOpen] = useState("");
  const [error, setError] = useState("");
  const [guide, setGuide] = useState<"" | "writing" | "done">("");
  useEffect(() => { setError(""); }, [connected]);
  const writeGuide = async () => {
    setGuide("writing"); setError("");
    try { await api("/api/providers/guide", {}); setGuide("done"); refresh(); } catch (e) { setGuide(""); setError(errorText(e)); }
  };
  const small = S.settings.smallModel ?? "";
  const setSmall = (model: string) => api("/api/providers/small", { model: model || null }).then(refresh, (e) => setError(errorText(e)));
  const other = small === "auto" || /^(deepseek|gemini|groq|openai|openrouter):/.test(small);
  const away = S.here === false;
  const excluded = S.settings.autoExclude ?? [];
  const models = (list?.models ?? []).filter((m) => !m.runner);
  const autoFor = (pick: (m: Models[number]) => boolean) => <AutoModels models={models.filter(pick)} excluded={excluded} refresh={refresh} onError={setError} />;
  const claudeAuto = autoFor((m) => !m.provider);
  const known = (x: string) => models.some((m) => m.id === x || m.id.startsWith(x));
  const gone = list ? excluded.filter((x) => !known(x)) : [];
  const set = (model: string) => api("/api/providers/auto-exclude", { model, on: true }).then(refresh, (e) => setError(errorText(e)));

  const subscription = S.login?.plan ? `Claude ${S.login.plan[0].toUpperCase()}${S.login.plan.slice(1)}` : "Claude subscription";
  const signedIn = !S.login || S.login.ok;
  const plans: Tile[] = [{
    id: "claude", name: subscription, crew: S.runtime === "claude-code", ok: signedIn,
    status: S.runtime === "claude-code" ? `Runs the ${w("crew")}` : signedIn ? "Signed in" : "Not signed in",
    panel: (
      <section className="prov" aria-label="Claude subscription">
        <div className="prov-head"><h4>{subscription}</h4>{!signedIn && <span className="pill">Not signed in</span>}</div>
        <p className="set-note">{signedIn ? "Through Claude Code. Counts against your plan's usage limits, with no per-token cost here." : S.login?.problem ?? "Not signed in"}</p>
        <RunsTheCrew S={S} refresh={refresh} runtime="claude-code" />
        {claudeAuto}
      </section>
    ),
  }];
  if (planCard) {
    const c = status?.enabled ? status.connection : undefined;
    plans.push({ id: "chatgpt", name: "ChatGPT plan", ok: !!c?.signedIn, panel: planCard,
      status: !planShown ? "Locked" : c ? (c.signedIn ? "Signed in" : "Not signed in") : status?.enabled === false ? "Off" : "…" });
  }
  for (const r of runners.list ?? []) {
    const st = runnerStatus(r);
    plans.push({ id: `runner:${r.id}`, name: r.name, status: st.text.replace(/ · .*/, ""), ok: st.ok, panel: <Runner r={r} away={away} changed={runners.changed} /> });
  }

  const anthropic = S.anthropic?.connected ?? false;
  const keys: Tile[] = [{
    id: "anthropic", name: "Anthropic", crew: S.runtime === "api", ok: anthropic,
    status: S.runtime === "api" ? `Runs the ${w("crew")}` : anthropic ? "Connected" : "Add key",
    panel: <>
      <Provider p={{ id: "anthropic", name: "Anthropic", connected: anthropic, from: S.anthropic?.from ?? undefined, environment: S.anthropic?.environment, keysAt: "https://console.anthropic.com/settings/keys", privacy: "Claude API usage is billed separately from your Claude subscription and has its own limits.", models: 0, free: 0, approved: true }} refresh={refresh} away={away} />
      <RunsTheCrew S={S} refresh={refresh} runtime="api" />
      {claudeAuto}
    </>,
  }, ...providers.map((p): Tile => ({
    id: p.id, name: p.name, ok: p.connected,
    status: !p.connected ? "Add key" : p.models ? `${count(p.models, "model")}${p.free ? `, ${p.free} free` : ""}` : "Connected",
    panel: <>
      <Provider p={p} refresh={refresh} label={p.id === "openai" && status?.enabled ? "OpenAI API · metered" : p.name} />
      {p.connected && autoFor((m) => m.id.startsWith(`${p.id}:`))}
    </>,
  }))];

  return (
    <>
      <Tiles label="Plans" tiles={plans} open={open} setOpen={setOpen}
        note={<>Signed in with your own account, so there's no per-token cost here. “Runs the {w("crew")}” marks the one that does; open Anthropic under API keys to run it on the API instead.</>} />
      {runners.error && <div className="form-error" role="alert">{runners.error}</div>}
      <Tiles label="API keys" tiles={keys} open={open} setOpen={setOpen}
        note={<>Billed per token. Keys are kept on this machine in <code>camp/providers.json</code>, which only you can read and no {w("crew")} member can open, and are never shown again.</>} />

      <AutoInfo models={list?.models.length} subscription={S.runtime === "claude-code"}
        kept={gone.length > 0 && <p className="set-note">Also kept out of Auto: {gone.map((x, i) => <span key={x}>{i ? ", " : ""}<code>{x}</code> <button type="button" className="btn small" onClick={() => void set(x)}>Allow</button></span>)}</p>} />

      <h4 className="set-sub">{cap(w("camp"))}</h4>
      <div className="models-rows">
        <div className="models-row">
          <div><b>Small jobs</b><p className="set-note">Naming a conversation, tidying a memory, and suggesting what to keep after a run are done by one small model. They're short and simple, so a free model usually does.</p></div>
          <div className="prov-small">
            <ModelSelect label="Model for small jobs" value={small} models={list?.models} onChange={(v) => void setSmall(v)}
              extras={[{ value: "", label: "Claude Haiku (the default)" }, { value: "auto", label: "Auto (the cheapest model that's up to it)" }]} />
          </div>
          {small === "auto" && <p className="set-note models-row-wide">Auto sends each small job to the cheapest model that's connected and up to it (a free one, if you've connected one), and to the next best when that one fails or is rate limited. It chooses among Claude Haiku and other providers' models, never a large one.</p>}
        </div>
        <div className="models-row">
          <div><b>Models guide</b><p className="set-note">A page in the wiki that lays out every model you can use, by cost, speed, and what each is good for. It's rewritten whenever you connect or disconnect a provider; the {w("crew")} can read it too.</p></div>
          <div className="set-actions">
            <button type="button" className="btn small" disabled={guide === "writing"} onClick={writeGuide}>{guide === "writing" ? "Writing…" : "Update the guide"}</button>
            <button type="button" className="btn small" onClick={() => say({ do: "open-file", path: "camp/wiki/notes/models-guide.md" })}>Open the guide</button>
            {guide === "done" && <span className="work-done" role="status">Written to the wiki.</span>}
          </div>
        </div>
        <details className="models-row models-more">
          <summary><b>What to know</b><span className="set-note">Confidential projects, web search, costs and limits</span></summary>
          <ul className="prov-notes">
            <li><b>Confidential projects stay with Claude unless you approve a provider.</b> In a project whose web setting is "careful" or "off", {an("crew")} member set to another provider's model won't run, and that project's small jobs go to Claude whatever you chose{other ? " above" : ""}. Ticking "approved for confidential projects" in a key's panel lifts that for that provider only.</li>
            <li><b>These models don't have Claude's web search or fetch.</b> {cap(an("crew"))} member running on one works from files and the tools the {w("camp")} gives it.</li>
            <li><b>Long, many-step work is where they struggle.</b> Planning and editing code depend on calling tools reliably over many turns. Summaries, lookups and reviews are a better fit.</li>
            <li><b>Only DeepSeek's and OpenAI's costs are estimated.</b> DeepSeek's is counted at its listed peak-hour prices; off-peak is half that, so the estimate runs high. OpenAI's are counted at its listed standard prices; one it hasn't listed yet is counted at the dearest, which runs high. The {w("camp")} doesn't know the others' prices, so their usage counts as $0 in its estimates; free tiers also limit how many requests you can make a minute.</li>
            <li><b>DeepSeek thinks before it answers.</b> That thinking is billed as output and isn't shown in the feed, so a reply can take a while to start. The {w("camp")}'s small jobs ask it not to.</li>
            <li><b>OpenAI's API is billed apart from ChatGPT.</b> A key from platform.openai.com is paid for by the token; a ChatGPT Plus or Pro subscription doesn't cover it. GPT-6, GPT-5 and the o-series think before they answer, and that thinking is billed as output. GPT-6.1 Terra can't call tools here, so it suits small jobs, not {w("crew")} work.</li>
            <li><b>OpenRouter lists hundreds of models.</b> Only its free ones are offered in the pickers.</li>
          </ul>
        </details>
      </div>
      {(error || listError) && <div className="form-error" role="alert">{error || listError}</div>}
    </>
  );
}
