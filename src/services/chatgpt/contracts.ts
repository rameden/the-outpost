// Server-only contracts. No runtime imports, environment reads, registration or default client.
import type { PlanIssue, PlanModelList, PlanSelection, PlanSettings } from "../../shared/chatgpt-plan.js";

// Only for a plan run. Existing provider settings are not a second source of these fields.
export interface ProviderPolicy extends PlanSelection {
  readonly allowedProviders: readonly ["chatgpt_plan"];
  readonly allowPaidFallback: false;
  readonly onUsageLimit: "pause";
}

export interface Registration {
  readonly registrationRef: string;
  readonly issuer: string;
  readonly subject: string;
  readonly clientId: string;
  readonly label: string;
}

// Persisted control state, not credentials. Epoch changes on sign-out or session replacement.
export interface Session {
  readonly registration: Registration;
  readonly epoch: number;
  readonly state: "signed_out" | "connected" | "paused";
}

export interface RegistrationStore {
  hostId(): Promise<string>;
  register(identity: Omit<Registration, "registrationRef">): Promise<Registration>;
  list(): Promise<readonly Registration[]>;
  selected(): Promise<string | null>;
  select(registrationRef: string): Promise<void>;
  session(registrationRef: string): Promise<Session | null>;
  // Compare the entire prior session; stale transitions fail. Never rebind the identity.
  transition(prior: Session, state: Session["state"]): Promise<Session | null>;
}

// A only. Never part of a run, job, response DTO, log, tool environment or generic provider config.
export interface TokenSet {
  readonly epoch: number;
  readonly accessToken: string;
  readonly refreshToken: string;
  readonly grantedScopes: readonly string[];
  readonly expiresAtMs: number;
}

export interface TokenStore {
  exclusive<T>(registrationRef: string, work: () => Promise<T>): Promise<T>;
  read(registrationRef: string): Promise<TokenSet | null>;
  // Atomic replacement under the registration lock, including rotation or deletion.
  replace(registrationRef: string, next: TokenSet | null): Promise<void>;
}

export interface PlanBearer {
  readonly source: "chatgpt_plan";
  readonly registrationRef: string;
  readonly epoch: number;
  readonly accessToken: string;
  readonly signal: AbortSignal; // includes caller abort, sign-out and registration pause
}

// A lends B a credential only inside a dispatch. There is deliberately no default-account overload.
export interface PlanAuthorization {
  withBearer<T>(registrationRef: string, signal: AbortSignal, dispatch: (bearer: PlanBearer) => Promise<DispatchResult<T>>): Promise<DispatchResult<T>>;
  pause(registrationRef: string): Promise<void>;
}

export type PlanAccount = Pick<PlanSettings, "status" | "connect" | "cancel" | "select" | "signout">;
export type PlanDiscovery = Pick<PlanSettings, "models" | "test">;

export interface PlanFailure {
  readonly issue: PlanIssue;
  readonly action: "pause_registration" | "pause_run" | "check_auth" | "retry_pre_stream" | "stop";
  readonly shape: "http" | "detail" | "response.failed" | "incomplete" | "stream" | "network" | "local";
  readonly status?: number;
  readonly code?: string;
  readonly parameter?: string;
  readonly requestId?: string;
}

export type ErrorMapper = (failure: {
  shape: PlanFailure["shape"];
  payload: unknown;
  status?: number;
  requestId?: string;
  streamStarted: boolean;
  cancelled: boolean;
}) => PlanFailure;

export type DispatchResult<T> = { ok: true; value: T } | { ok: false; error: PlanFailure };

// Validate opaque output against the supported Responses schema before storing or resending it.
export type OutputItem = Readonly<{ type: string } & Record<string, unknown>>;
export type HistoryItem =
  | { kind: "message"; role: "user" | "assistant"; content: string }
  | { kind: "output"; item: OutputItem }
  | { kind: "function_call_output"; call_id: string; output: string };

export interface PlanTurn {
  readonly policy: ProviderPolicy;
  readonly instructions: string;
  readonly input: readonly HistoryItem[];
  readonly tools: readonly { namespace: "outpost"; name: string; description: string; parameters: Readonly<Record<string, unknown>> }[];
  readonly signal: AbortSignal;
  readonly onDelta: (text: string) => void;
}

export interface CompletedTurn {
  readonly terminal: "response.completed";
  readonly text: string;
  readonly output: readonly OutputItem[];
  readonly calls: readonly { call_id: string; name: string; arguments: string }[];
  readonly usage?: { input_tokens: number; output_tokens: number };
}

// B binds PlanAuthorization by injection. Only a terminal success can surface executable calls.
export interface PlanTransport {
  models(registrationRef: string, signal: AbortSignal): Promise<DispatchResult<PlanModelList>>;
  respond(turn: PlanTurn): Promise<DispatchResult<CompletedTurn>>;
}

// Injectable low-level seam for synthetic SSE/HTTP. The adapter owns origin, headers and redirect policy.
export type PlanHttp = (bearer: PlanBearer, request:
  | { method: "GET"; path: "/v1/models" }
  | { method: "POST"; path: "/v1/responses"; body: string }
) => Promise<Response>;
