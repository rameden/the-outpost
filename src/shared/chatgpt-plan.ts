// Browser-safe wire types only. The picker selects a registration, never an OAuth session.
export interface PlanSelection {
  readonly provider: "chatgpt_plan";
  readonly registrationRef: string;
  readonly model: string; // listed slug, not display_name or a provider-prefixed picker ID
}

export interface PlanModel {
  readonly slug: string;
  readonly display_name: string;
  readonly visibility: "list";
}

export interface PlanModelList {
  readonly registrationRef: string;
  readonly models: readonly PlanModel[];
}

export type PlanIssue = "disabled" | "policy" | "identity" | "permission" | "ineligible" | "unsupported"
  | "usage_limit" | "unavailable" | "throttled" | "timeout" | "interrupted" | "cancelled" | "invalid_response" | "unknown";

export type PlanResult<T> = { ok: true; value: T } | { ok: false; issue: PlanIssue };

export interface PlanProfile {
  registrationRef: string;
  label: string;
}

export type PlanConnection =
  | { signedIn: false; planPermission: "unknown"; astraVerified: false }
  | { signedIn: true; profile: PlanProfile; planPermission: "disabled"; astraVerified: false }
  | (GrantedConnection & (
      | { astraListed: "unknown" | false; astraVerified: false }
      | { astraListed: true; astraVerified: boolean }
    ));

interface GrantedConnection {
  signedIn: true;
  profile: PlanProfile;
  planPermission: "granted";
  usage: "open" | "paused";
  tested: readonly PlanSelection[];
}

// Sent only to an owner holding a sign-out lease while the plan is off or this deployment can't use
// it: the refs still holding a session or tokens, never labels or other account data.
export interface PlanSignOut {
  readonly registrationRefs: readonly string[];
  readonly revocationUnconfirmed: boolean;
}

export type PlanStatus = { enabled: false; signOut?: PlanSignOut } | {
  enabled: true;
  profiles: readonly PlanProfile[];
  connection: PlanConnection;
  attempt: { state: "idle" | "pending" } | { state: "failed"; issue: PlanIssue };
  revocationUnconfirmed: boolean;
};

// Method names match the route suffixes. No auth URL, callback data or raw errors in replies.
export interface PlanSettings {
  status(): Promise<PlanStatus>;
  connect(body: { registrationRef?: string }): Promise<PlanResult<PlanStatus>>;
  cancel(): Promise<PlanResult<PlanStatus>>;
  select(body: { registrationRef: string }): Promise<PlanResult<PlanStatus>>;
  models(body: { registrationRef: string; refresh: boolean }): Promise<PlanResult<PlanModelList>>;
  test(body: PlanSelection): Promise<PlanResult<PlanStatus>>;
  signout(body: { registrationRef: string }): Promise<PlanResult<PlanStatus>>;
}
