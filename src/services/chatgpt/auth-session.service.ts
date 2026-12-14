import type { DispatchResult, PlanAuthorization, PlanBearer, RegistrationStore, Session, TokenSet, TokenStore } from "./contracts.js";
import { AuthError, issuer, type oauth, permitted } from "./auth-oauth.service.js";

function connected(session: Session | null): Session {
  if (!session || session.state === "signed_out" || session.registration.issuer !== issuer) throw new AuthError("identity");
  if (session.state === "paused") throw new AuthError("usage_limit");
  return session;
}

export function sessions(registrations: RegistrationStore, tokens: TokenStore, client: ReturnType<typeof oauth>) {
  const active = new Map<string, Set<AbortController>>();
  function abort(ref: string) {
    for (const controller of active.get(ref) ?? []) controller.abort();
  }
  async function current(ref: string, epoch: number) {
    const session = connected(await registrations.session(ref));
    if (session.epoch !== epoch) throw new AuthError("identity");
    return session;
  }
  async function acquire(ref: string, epoch: number, signal: AbortSignal, rejected?: string): Promise<TokenSet> {
    return tokens.exclusive(ref, async () => {
      const session = await current(ref, epoch);
      const old = await tokens.read(ref);
      if (!old || old.epoch !== epoch) throw new AuthError("identity");
      if (!permitted(old)) throw new AuthError("permission");
      if (signal.aborted) throw new AuthError("cancelled");
      if (old.accessToken !== rejected && old.expiresAtMs > Date.now() + 60_000) return old;
      let next: TokenSet;
      try { next = await client.refresh(session.registration, old); }
      catch (error) {
        if (error instanceof AuthError && error.issue === "identity") {
          const latest = await registrations.session(ref);
          if (latest?.epoch === epoch && await registrations.transition(latest, "signed_out")) {
            abort(ref);
            await tokens.replace(ref, null);
          }
        }
        throw error;
      }
      // A pause retains the rotated refresh token. Sign-out invalidates it even before deletion.
      const latest = await registrations.session(ref);
      if (!latest || latest.epoch !== epoch || latest.state === "signed_out") {
        if (next.refreshToken !== old.refreshToken) await client.revoke(session.registration.clientId, next.refreshToken);
        throw new AuthError("identity");
      }
      await tokens.replace(ref, next);
      if (!permitted(next)) { abort(ref); throw new AuthError("permission"); }
      return next;
    });
  }

  const authorization: PlanAuthorization = {
    async withBearer<T>(ref: string, signal: AbortSignal, dispatch: (bearer: PlanBearer) => Promise<DispatchResult<T>>): Promise<DispatchResult<T>> {
      const controller = new AbortController();
      let watch: NodeJS.Timeout | undefined;
      try {
        if (signal.aborted) throw new AuthError("cancelled");
        const { epoch } = connected(await registrations.session(ref));
        const credentials = await acquire(ref, epoch, signal);
        const streams = active.get(ref) ?? new Set<AbortController>();
        active.set(ref, streams);
        streams.add(controller);
        const combined = AbortSignal.any([signal, controller.signal]);
        await current(ref, epoch);
        if (combined.aborted) throw new AuthError("cancelled");
        if (credentials.expiresAtMs <= Date.now()) throw new AuthError("identity");
        // Another local worker can sign out too. In-process changes abort synchronously.
        watch = setInterval(() => { void current(ref, epoch).catch(() => controller.abort()); }, 250);
        const result = await dispatch({ source: "chatgpt_plan", registrationRef: ref, epoch, accessToken: credentials.accessToken, signal: combined });
        if (result.ok) {
          await current(ref, epoch);
          if (combined.aborted) throw new AuthError("cancelled");
        }
        return result;
      } catch (error) {
        const issue = signal.aborted ? "cancelled" : error instanceof AuthError ? error.issue : "unavailable";
        const action = issue === "usage_limit" ? "pause_registration" : issue === "identity" || issue === "permission" ? "check_auth" : "pause_run";
        return { ok: false, error: { issue, action, shape: "local" } };
      } finally {
        clearInterval(watch);
        controller.abort();
        const streams = active.get(ref);
        streams?.delete(controller);
        if (!streams?.size) active.delete(ref);
      }
    },
    async pause(ref) {
      const prior = await registrations.session(ref);
      if (prior?.state === "connected" && await registrations.transition(prior, "paused")) abort(ref);
    },
  };

  async function signout(ref: string) {
    // Do not queue the dispatch barrier behind a slow refresh.
    let prior = await registrations.session(ref);
    if (!prior) throw new AuthError("identity");
    let out = await registrations.transition(prior, "signed_out");
    if (!out) {
      const latest = await registrations.session(ref);
      if (!latest || latest.epoch !== prior.epoch) throw new AuthError("identity");
      prior = latest;
      out = await registrations.transition(prior, "signed_out");
      if (!out) throw new AuthError("identity");
    }
    abort(ref);
    const signedOutEpoch = out.epoch;
    return tokens.exclusive(ref, async () => {
      if ((await registrations.session(ref))?.epoch !== signedOutEpoch) return false;
      let old: TokenSet | null;
      try { old = await tokens.read(ref); }
      catch { return false; }
      finally { await tokens.replace(ref, null); }
      return old ? client.revoke(prior.registration.clientId, old.refreshToken) : prior.state === "signed_out";
    });
  }
  async function refresh401(ref: string, epoch: number, signal: AbortSignal, rejected: string) {
    const next = await acquire(ref, epoch, signal, rejected);
    return next.accessToken !== rejected;
  }
  return { authorization, signout, abort, refresh401 };
}
