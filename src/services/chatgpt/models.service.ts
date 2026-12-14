import type { PlanModel, PlanModelList, PlanSelection, PlanStatus } from "../../shared/chatgpt-plan.js";
import type { CompletedTurn, DispatchResult, PlanDiscovery, PlanTransport, ProviderPolicy, RegistrationStore } from "./contracts.js";
import { denied } from "./errors.service.js";
import { isRecord, planId, planProvider, snapshotPolicy } from "./policy.service.js";

export const astra = "gpt-6.3-astra";

export function parseModels(ref: string, payload: unknown): DispatchResult<PlanModelList> {
  if (!isRecord(payload) || !Array.isArray(payload.models)) return denied("invalid_response");
  const models: PlanModel[] = [];
  const seen = new Set<string>();
  for (const entry of payload.models) {
    if (!isRecord(entry) || entry.visibility !== "list") continue;
    const { slug, display_name } = entry;
    if (!planId(slug) || seen.has(slug) || typeof display_name !== "string" || !display_name.trim()) return denied("invalid_response");
    seen.add(slug);
    models.push(Object.freeze({ slug, display_name, visibility: "list" }));
  }
  return { ok: true, value: Object.freeze({ registrationRef: ref, models: Object.freeze(models) }) };
}

interface Listing {
  epoch: number;
  list: PlanModelList;
  tested: Set<string>;
  pending: Map<string, symbol>;
}

// Instance-local evidence, never an account selector. Integration calls invalidate on
// switch, sign-out and reconnect. Object identity prevents late tests restoring evidence.
export class PlanCatalog {
  private listings = new Map<string, Listing>();
  private refreshing = new Map<string, symbol>();
  constructor(private store: Pick<RegistrationStore, "session">, readonly enabled: () => boolean, private evidence?: { read(ref: string, epoch: number, listing: string): string[]; clear(ref: string): void }) {}

  invalidate(ref: string) {
    this.evidence?.clear(ref);
    this.listings.delete(ref);
    this.refreshing.delete(ref);
  }

  async epoch(ref: string) {
    if (!this.enabled() || !planId(ref)) return null;
    const session = await this.store.session(ref);
    if (!session || session.registration.registrationRef !== ref || session.state !== "connected") return null;
    return session.epoch;
  }

  async refresh(ref: string, load: (epoch: number) => Promise<DispatchResult<PlanModelList>>): Promise<DispatchResult<PlanModelList>> {
    const ticket = Symbol();
    this.refreshing.set(ref, ticket);
    try {
      const epoch = await this.epoch(ref);
      if (epoch === null || this.refreshing.get(ref) !== ticket) return denied("identity", "check_auth");
      const result = await load(epoch);
      if (!result.ok) return result;
      if (await this.epoch(ref) !== epoch || this.refreshing.get(ref) !== ticket) return denied("cancelled");
      const old = this.listings.get(ref);
      if (old?.epoch !== epoch || JSON.stringify(old.list) !== JSON.stringify(result.value)) {
        this.listings.set(ref, { list: result.value, epoch, tested: new Set(this.evidence?.read(ref, epoch, JSON.stringify(result.value))), pending: new Map() });
      }
      return result;
    } finally {
      if (this.refreshing.get(ref) === ticket) this.refreshing.delete(ref);
    }
  }

  current(ref: string, epoch: number) {
    const entry = this.listings.get(ref);
    return entry?.epoch === epoch && !this.refreshing.has(ref) ? entry : undefined;
  }

  permits(policy: ProviderPolicy, epoch: number, test: boolean) {
    const entry = this.current(policy.registrationRef, epoch);
    return !!entry?.list.models.some(m => m.slug === policy.model) && (test || entry.tested.has(policy.model));
  }

  // Merge only into a still-granted account. false (not unknown) means
  // “Astra unavailable for this account”; never ask the paid model catalog.
  async status(status: PlanStatus): Promise<PlanStatus> {
    if (!this.enabled() || !status.enabled) return { enabled: false };
    const connection = status.connection;
    if (!connection.signedIn || connection.planPermission !== "granted") return status;
    const ref = connection.profile.registrationRef;
    const session = await this.store.session(ref);
    const entry = session && session.registration.registrationRef === ref && session.state !== "signed_out"
      ? this.current(ref, session.epoch) : undefined;
    const tested = Array.from(entry?.tested ?? [], model => ({ provider: planProvider, registrationRef: ref, model } satisfies PlanSelection));
    const listed = entry?.list.models.some(m => m.slug === astra);
    const evidence = listed ? { astraListed: true, astraVerified: tested.some(s => s.model === astra) } as const
      : { astraListed: listed === false ? false : "unknown", astraVerified: false } as const;
    return { ...status, connection: { ...connection, tested, ...evidence } };
  }
}

export function createDiscovery(catalog: PlanCatalog, transport: PlanTransport, status: () => Promise<PlanStatus>,
  probe: (policy: ProviderPolicy, epoch: number) => Promise<DispatchResult<CompletedTurn>>): PlanDiscovery {
  return {
    async models({ registrationRef: ref, refresh }) {
      if (!catalog.enabled()) return { ok: false, issue: "disabled" };
      const epoch = await catalog.epoch(ref);
      if (epoch === null) return { ok: false, issue: "identity" };
      const entry = catalog.current(ref, epoch);
      if (!refresh && entry) return { ok: true, value: entry.list };
      const result = await transport.models(ref, new AbortController().signal);
      return result.ok ? result : { ok: false, issue: result.error.issue };
    },
    async test(selection) {
      if (!catalog.enabled()) return { ok: false, issue: "disabled" };
      const policy = snapshotPolicy(selection);
      if (!policy) return { ok: false, issue: "policy" };
      const { registrationRef: ref, model } = policy;
      const epoch = await catalog.epoch(ref);
      if (epoch === null) return { ok: false, issue: "identity" };
      const entry = catalog.current(ref, epoch);
      if (!entry || !catalog.permits(policy, epoch, true)) return { ok: false, issue: "unsupported" };
      const ticket = Symbol();
      entry.pending.set(model, ticket);
      entry.tested.delete(model);
      const result = await probe(policy, epoch);
      if (await catalog.epoch(ref) !== epoch || catalog.current(ref, epoch) !== entry || entry.pending.get(model) !== ticket) {
        return { ok: false, issue: result.ok ? "cancelled" : result.error.issue };
      }
      entry.pending.delete(model);
      if (!result.ok) return { ok: false, issue: result.error.issue };
      if (result.value.text !== "OUTPOST_OK" || result.value.calls.length) return { ok: false, issue: "invalid_response" };
      entry.tested.add(model);
      return { ok: true, value: await catalog.status(await status()) };
    },
  };
}
