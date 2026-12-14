import type { PlanConnection, PlanIssue, PlanResult, PlanStatus } from "../../shared/chatgpt-plan.js";
import type { PlanAccount, RegistrationStore, TokenStore } from "./contracts.js";
import { listen, systemBrowser } from "./auth-loopback.service.js";
import { AuthError, issuer, oauth, type OAuthHttp, permitted } from "./auth-oauth.service.js";
import { sessions } from "./auth-session.service.js";

interface Options {
  registrations: RegistrationStore;
  tokens: TokenStore;
  openBrowser?: (url: string) => Promise<void>;
  http?: OAuthHttp;
  attemptMs?: number;
}
const issue = (error: unknown): PlanIssue => error instanceof AuthError ? error.issue : "unavailable";

// One instance per trusted local settings owner. Integration gates construction and adds B's
// listing/test evidence; this module can never mark a model verified.
export function createPlanAuth({ registrations, tokens, openBrowser = systemBrowser, http = fetch, attemptMs = 300_000 }: Options) {
  const client = oauth(http);
  const session = sessions(registrations, tokens, client);
  let pending: AbortController | undefined;
  let failure: PlanIssue | undefined;
  let revocationUnconfirmed = false;

  async function connection(): Promise<PlanConnection> {
    const ref = await registrations.selected();
    const selected = ref ? await registrations.session(ref) : null;
    const out = { signedIn: false, planPermission: "unknown", astraVerified: false } as const;
    if (!ref || !selected || selected.state === "signed_out" || selected.registration.issuer !== issuer) return out;
    const saved = await tokens.read(ref);
    if (!saved || saved.epoch !== selected.epoch) return out;
    const profile = { registrationRef: ref, label: selected.registration.label };
    if (!permitted(saved)) return { signedIn: true, profile, planPermission: "disabled", astraVerified: false };
    return { signedIn: true, profile, planPermission: "granted", usage: selected.state === "paused" ? "paused" : "open",
      astraListed: "unknown", tested: [], astraVerified: false };
  }
  async function status(): Promise<PlanStatus> {
    try {
      const profiles = (await registrations.list()).map(({ registrationRef, label }) => ({ registrationRef, label }));
      return { enabled: true, profiles, connection: await connection(), revocationUnconfirmed,
        attempt: pending ? { state: "pending" } : failure ? { state: "failed", issue: failure } : { state: "idle" } };
    } catch { return { enabled: false }; }
  }
  async function action(work: () => Promise<void>): Promise<PlanResult<PlanStatus>> {
    try { await work(); return { ok: true, value: await status() }; }
    catch (error) { return { ok: false, issue: issue(error) }; }
  }
  function cancel() {
    pending?.abort();
    pending = undefined;
    failure = undefined;
  }
  async function connect(ref?: string) {
    if (pending) throw new AuthError("policy");
    const controller = new AbortController();
    pending = controller;
    failure = undefined;
    const expires = Date.now() + attemptMs;
    function finish(error?: unknown) {
      if (pending !== controller) return;
      cancel();
      if (error !== undefined) failure = issue(error);
    }
    const timer = setTimeout(() => finish(new AuthError("timeout")), attemptMs);
    controller.signal.addEventListener("abort", () => clearTimeout(timer), { once: true });
    function check() {
      controller.signal.throwIfAborted();
      if (Date.now() >= expires) throw new AuthError("timeout");
    }
    try {
      const bound = ref === undefined ? null : await registrations.session(ref);
      if (ref !== undefined && bound?.registration.issuer !== issuer) throw new AuthError("identity");
      await listen(await registrations.hostId(), bound?.registration.clientId, controller.signal, expires, openBrowser, async callback => {
        const { code, clientId, redirect, verifier, nonce } = callback;
        const result = await client.exchange(code, clientId, redirect, verifier, nonce, controller.signal);
        check();
        const { identity } = result;
        if (bound && (bound.registration.subject !== identity.subject || bound.registration.clientId !== clientId
          || bound.registration.issuer !== identity.issuer)) throw new AuthError("identity");
        const { registrationRef } = await registrations.register(identity);
        await tokens.exclusive(registrationRef, async () => {
          const prior = await registrations.session(registrationRef);
          if (!prior || (bound && (registrationRef !== ref || prior.epoch !== bound.epoch))) throw new AuthError("identity");
          check();
          const next = await registrations.transition(prior, "connected");
          if (!next) throw new AuthError("identity");
          session.abort(registrationRef);
          await tokens.replace(registrationRef, { ...result.tokens, epoch: next.epoch });
          await registrations.select(registrationRef);
        });
        // A fresh sign-in is the one thing that clears an unconfirmed-revocation warning.
        revocationUnconfirmed = false;
        finish();
      }, finish);
    } catch (error) { finish(error); throw error; }
  }
  const account: PlanAccount = {
    status,
    connect: ({ registrationRef }) => action(() => connect(registrationRef)),
    cancel: () => action(async () => cancel()),
    select: ({ registrationRef }) => action(async () => {
      if (!await registrations.session(registrationRef)) throw new AuthError("identity");
      await registrations.select(registrationRef);
    }),
    signout: ({ registrationRef }) => action(async () => {
      cancel();
      // Raised before the attempt (a throw keeps it) and lowered only by the next sign-in: a later
      // confirmed sign-out of another account doesn't take back an earlier unconfirmed one.
      const earlier = revocationUnconfirmed;
      revocationUnconfirmed = true;
      revocationUnconfirmed = earlier || !await session.signout(registrationRef);
    }),
  };
  return { account, refresh401: session.refresh401, authorization: session.authorization };
}
