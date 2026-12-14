# ChatGPT plan: dispatch and recovery contracts

**Step 1 · source audit at `c86773b` · contracts only.** No routes, OAuth client, provider, flag reader or run changes are installed. The 14 December 2026 Outpost ChatGPT Plan Integration brief (§§0–6 and release tests) is the proposed preview contract, not proof that a deployment or account is eligible. Live access and Astra verification are pending. No Codex CLI.

## Deployment and decision

Target one personal local web installation. The local Node server process (`src/server.ts`) owns the installation identity, temporary callback listener, protected credentials and all model HTTP. The browser runs on that machine and gets display data only. The Electron shell is not a credential owner. Do not enable this for remote mode, port-forwarded clients, shared servers, public links or hosted offerings. A local socket check alone does not prove the owner is at the keyboard. Require authenticated owner access at settings **and** run entry points, including follow-ups. If that cannot be established, deny it. No cross-user delegation. Recheck [deployment eligibility](https://developers.openai.com/siwc/token-sharing-open-source) and preview rules before live use; [partner access](https://openai.com/form/sign-in-with-chatgpt-interest/) for paid/hosted deployment.

Reserve server flag **`CAMP_CHATGPT_PLAN=1`**, off if absent or any other value. This is necessary, not sufficient: require local eligibility and the relevant permissions. Off means no plan discovery, auth, selection or dispatch; existing settings and routing stay intact. On rollback cancel active plan work, preserve paused records, never reinterpret their model as a legacy selection. Preserve a way to clear local credentials even when dispatch is disabled.

**Why a separate provider:** the existing OpenAI preset retrieves a Platform key, chooses between two APIs, and can adapt/retry requests. The same URL and slug prove nothing about billing. Keep `openai` metered; `chatgpt_plan` is not a key preset, Auto candidate, global small model or runner. Use a separate selection and a mandatory policy on the plan branch. No translation by model name.

## Offline baseline

From the repo root, Node v26.14.0 with installed dependencies (Bash brace expansion):

```bash
npm run typecheck
node_modules/.bin/tsx --test --test-reporter=spec --test-force-exit src/providers/providers-stream.test.ts src/services/run/{retry,turntools,compaction,transcript}.service.test.ts src/services/routing/routing.service.test.ts src/stores/runstore.store.test.ts
npm run test:ui -- ModelsPage.test.tsx ChatModel.test.tsx
```

Baseline: root, UI, extension and desktop `tsc --noEmit` passed; backend **102/102**; UI **14/14**. With the three new TS files: `npm run typecheck` passed again on a local clone of that commit; root `tsc --listFilesOnly` included all three. No live requests, smoke grid, evals or full suite. These are regression baselines, not tests of any new feature.

## Current run trace and required boundaries

Paths below are repo-relative. Inside `src/services/`, `run/foo` means `src/services/run/foo.service.ts`; analogous shorthand applies to the other service areas. File names in braces denote separate files.

1. **Select and enqueue.** `ui/src/settings/ModelsPage.tsx` manages key connection, provider approval, Auto exclusions and small jobs. `ui/src/hooks/useModelList.ts` loads `/api/models`; `ui/src/components/ChatModel.tsx` → `Composer.tsx:671–674,800` sends the optional string/null `model` to `POST /api/send`. `src/routes/run.routes.ts:35` → `run/send:179–186` inherits the thread model, validates manual choices with `listModels`, and can clear the model for asides/takeover. Validate a separate `planSelection: PlanSelection` **before** this logic. Reject mixed fields and untrusted policy overrides. Store the server snapshot on the first durable `SentRequest` before enqueue, not when a worker starts.
2. **Start and delegate.** `run/queue:214–231` invokes `runChat`, `runDirect` or `runExpedition` in `run/quartermaster:833,1036,1075`; each records a turn and sets `withExpedition` context. `run/context:82,101,111` exposes `conversationModel()` but `withQuest` clears `model` for non-leads. `run/quartermaster:563–566` launches children with their own specs and checks. Carry policy independently through explicit parameters and async context, including delegated retries, stand-ins, approval waits and abort signals.
3. **Resolve and send.** `run/agent:322–327,542–586` resolves conversation/spec/default, manual vs Auto, then `otherModel`. At `714–742` a recognized key preset goes to `providerChat`; otherwise the API path uses `anthropicClient().beta.messages.stream`. Runner/Claude Code branches also exist (`776–844,1194`). An unknown prefix is not a safe rejection mechanism. Handle plan first, before any legacy lookup or client creation. Keep workspace privacy/approval checks; lack of approval pauses rather than switching to Claude.
4. **Stream and execute.** `src/providers/providers.provider.ts:452–493,579,727–838` uses `openCall`, `eachEvent`, `respond`, text deltas and normalized blocks. `run/agent:959,1017,1107` emits `text_delta`, traces usage and calls `runTurnTools` in `run/turntools`. `run/oplog` wraps side effects (`journaled` at `agent:438`); `run/ask` handles approvals. Preserve this supervision, not the paid serializer, retry behavior or permissive incomplete-response handling.
5. **Persist, retry, resume.** `run/agent:447–460,604,959–987` uses `resumeMessages`, `RunStore`, trace sync, `saveRun`, `run/retry` waits and Auto failure switches. `run/transcript` adapts history across routes. `src/stores/{threads,questlog,runstore,trace,runchain,planboard,queuefile}.store.ts` cover turns, quests, message checkpoints, traces, carried run IDs, plan and durable requests. `run/{kept,expedition}` govern recovery; `run/queue` restores via `planRestore`/`followResume` and `pickUp` → `run/send:65` (`onPickUp`). Preserve plan identity in queue, thread, job and checkpoint records including successor run IDs. Reload the original snapshot, not today's active account. Checkpoint an interrupted stream separately from committed history; do not rely on `saveRun` after abort (it returns early). `src/stores/{pause,limits}.store.ts` are not a per-registration usage lock.

## Paid-request inventory

These are the built-in model/credential paths and entry points to guard. Not every path charges money: catalog reads can touch a key, subscription runners may use their own credentials, and independent services have their own billing. The invariant is **no paid credential lookup or alternate inference for plan work**, not a global shutdown of unrelated existing tasks.

### Dispatch and discovery

**Import boundary:** `src/providers/providers.provider.ts:133` eagerly calls `load()` at module evaluation, even before a request. Keep all plan modules independent of that runtime import. Existing server startup and unrelated settings may still read legacy credentials. If the requirement is that the *entire process* must never read a Platform key, run the personal installation with no legacy keys provisioned and isolate it from keyed installations. Request-level isolation alone cannot promise process-wide isolation.

| Path today | Risk and plan rule |
| --- | --- |
| `src/providers/providers.provider.ts:63–71,134–142,213–238,371,452–493,752–757,843` | `otherModel` parses preset IDs; `keyOf` reads env first (`OPENAI_API_KEY` for `openai`), then `camp/providers.json`. `providerAsk` → `providerChat` → bearer `openCall` to `/chat/completions` or tool-dependent `/responses` with e.g. `max_output_tokens`. Includes DeepSeek, Gemini, Groq, OpenAI and OpenRouter. Block entry before key or cache access, including retries and picture/model checks. |
| `src/providers/{anthropic,providers,small}.provider.ts`, `run/agent` | Anthropic stored key or `ANTHROPIC_API_KEY`, cached streaming client and direct nonstreaming SDK calls. Block all, including SDK default credentials. |
| `src/providers/{runners,acp,claude-code}.provider.ts` | ACP may inject OpenAI/Anthropic keys or use runner auth; Claude Code strips Anthropic variables but is a different subscription and has short-query and usage paths. No runner, CLI, account probing or subscription fallback under plan policy. |
| `src/providers/models.provider.ts:38–68`, `providers.provider.ts:158–167,283–344`; `src/routes/{settings,crew}.routes.ts`; `outposts/campstate`, `routing/modelguide` | `listModels` aggregates provider catalogs and Claude; key validation, model guide, state, crew/settings validation, ordinary send validation and Auto inspect credentials or make authenticated requests. Keep existing unrelated settings independent. Plan status, picker validation and refresh must not call these; isolate their cache and avoid triggering legacy fetches as a side effect. |
| `routing/{autoroute,routing,crossreview,routing-summary}`, `run/agent:558–586,683,820,844,946–975`, `run/quartermaster:683–691` | `snapshot` inspects keys/approvals/runners. `selectRoute` is local but picks primary/fallback; health, capacity, failure, resume and cross-provider reviewer selection can change them. Routing reports are not inference. Bypass Auto and cross-provider review for pinned work, including recovery. |

### Indirect inference, scheduled work and tools

`src/providers/small.provider.ts:20–66` is an independent router. `askSmall` uses selected provider, Claude Code or a direct Anthropic SDK request. Auto economy can try three routes and the default if none is selected. Explicitly bind each helper to the originating policy, even after the parent returns. Skip optional paid helpers; for required work use the same approved plan transport or pause. Do not silently pass plan content to later batch jobs. Track provenance or exclude mixed/unknown records.

| Entry or consumer | What to cover |
| --- | --- |
| `run/{titles,adhdversion,explain,goals,reviewer,compaction}`, `run/queue:215,221,231,409–418`, `run/agent:656,759–781` | Fire-and-forget titles, short summaries, explanations, goal judging/continuation, review and context summaries. Compaction injects `askSmall`; review can also call the main `send` or Claude Code directly. Local trimming is not inference. |
| `src/routes/side.routes.ts` → `run/side:54–56,120` | `/btw` uses `/api/side`, a separate `runAgent` with read-only tools and `sideModel` (including `auto:economy`). Bind by originating thread, including promotion to a normal conversation, or disable for the pilot. |
| `memory/{learning,autorate,keeping,rulecheck,ruleopt,rules}`; `projects/{handedits,ideas,prstudy,prvoice,pulls,tickets}`; `outposts/releases`; `jobs/nightshift` | Learning, ratings, memory proposals/rule work, edit and PR analysis, idea/ticket summaries, release notes and nightly tidy use short or injected ask functions. `pulls` uses an injected ask type. Guard inputs as well as the final provider. |
| `reports/{reports,briefnews}` | Report generation uses `askSmall`; `briefnews:73–86` **bypasses it**, using Claude Code or `new Anthropic().messages.create` with web tools. No implicit news/research for plan runs. |
| `src/routes/{jobs,projects,notes}.routes.ts`; `jobs/{ticks,scheduler,trigger-work,nightshift}`; `src/{watch,camp,headless}.ts` | Manual/scheduled `runJob`, claims, carried jobs, scripts, trigger expeditions, follow-up Scribe work, Scout tickets, chronicles, terminal goals and headless runs can bypass `/api/send`. Snapshot before scheduling, inherit for linked work, enforce at dequeue. Initially reject unsupported plan initiators, never discard a referenced plan. Independent legacy jobs retain their settings. Offline-excluded `evals/{run,replay,judge}.ts` and `bench/harbor/outpost_agent.py` are separate potential paid entry points, not verification commands. |
| `src/tools/imagegen.tool.ts:68`; `integrations/{voice,mcp}`; `run/{shell,sandbox}` | Image generation reads `providerKey("openai")` directly; voice uses ElevenLabs. Block preview image/audio and any Platform-key tool for plan work. External connectors, web, scripts, shell and arbitrary MCP services may bill independently. Keep separate consent, sandbox and network controls; never inject OAuth into tools or children. A model policy cannot guarantee prices for arbitrary external programs. Pilot allows only a local fixture read. |
| `memory/{meaning,embedder}`, `src/stores/vectors.store.ts` | Embedding inference is local, not a Platform embeddings call. `embedder:237` may download model files from Hugging Face on cache miss. Use fixtures or cached assets offline. Do not add a remote embedding fallback. |

## Frozen interfaces for parallel work

Canonical declarations: [server contracts](../src/services/chatgpt/contracts.ts), [wire DTOs](../src/shared/chatgpt-plan.ts), [offline doubles](../tests/helpers/chatgpt-plan.ts). Import types directly, not through a barrel. No runtime feature code in this step.

```ts
interface ProviderPolicy {
  readonly provider: "chatgpt_plan";
  readonly registrationRef: string;
  readonly model: string;
  readonly allowedProviders: readonly ["chatgpt_plan"];
  readonly allowPaidFallback: false;
  readonly onUsageLimit: "pause";
}
```

Server builds and deep-freezes this from a validated selection; parse and revalidate untrusted JSON and persisted records at every boundary. A plan marker with absent, malformed or inconsistent policy is an error, never a legacy run. Compare provider, registration, verified identity mapping, slug, grant, state and OAuth source again immediately before every dispatch. No token in the snapshot. No mutable selected-profile resolution during a task. Require an exact current listing and successful explicit test before enabling a model for runs; testing itself requires only permission and listing.

### A — account and session

- `RegistrationStore` creates one stable `ext_agent_host_id` (`urn:uuid:<v4>`) per installation. `register` maps `(issuer, verified subject, issued client ID)` to a non-recycled local ref and initial signed-out `Session`. Email is display only. Selection is for new work. `session`/`transition` guard state and epoch; advance the epoch on replacement/sign-out, not ordinary token rotation. Store no tokens here.
- `PlanAccount` supplies account operations. One owner attempt at a time. Bind `127.0.0.1` before opening the system browser, exact `http://127.0.0.1:<port>/auth/callback`, fresh expiring state, nonce, PKCE S256 verifier and bound ref. Check single-use state before errors/codes. Close on success, failure, timeout or cancel. No public callback on the Outpost router. Use `https://auth.openai.com/api/accounts/authorize`, first `client_id=dynamic_agent_client` with `agent_name_hint=The Outpost`, issued ID on return and form exchange at `/api/accounts/oauth/token` (no secret). Require resource `https://api.openai.com/v1`, request `openid profile email offline_access resource.invoke chatgpt.tokens.use.direct`. Verify signature, issuer, audience, expiry, nonce, selected identity and **granted** resource/direct scopes. Never replace a good session on mismatch.
- `TokenStore.exclusive(ref, work)` serializes across workers. OS Keychain/Secret Service or equivalent protected storage only; if inaccessible, disable, no plaintext fallback. Re-read session and `TokenSet` under lock; refresh near expiry using issued ID, refresh token, resource, no scope. Check epoch before atomic `replace`; fail closed on torn state. Never hold the refresh lock across inference. Mark signed out and abort streams before remote revocation; serialize deletion, revoke via discovery, clear locally even if remote fails, retain registration and warn. No late refresh may restore a session.
- `PlanAuthorization.withBearer(ref, signal, dispatch)` is B's only credential source. Supply a short-lived callback view with matching `source`, ref, epoch, nonblank bearer and composed cancellation. No ambient key fallback. `pause(ref)` durably blocks all dispatch for that ref, including queued workers. Never serialize tokens, auth URLs, callbacks, raw headers or OAuth payloads into logs, crash reports, prompts, traces, browser state or agent-readable files.

### B — models, transport and errors

- `PlanTransport.models(ref, signal)` → `DispatchResult<PlanModelList>`. `GET https://api.openai.com/v1/models` with OAuth. Parse `models[]` only, retain `visibility === "list"` in server order. Show `display_name`, submit exact `slug`. Scope cache and test results by ref and session epoch; invalidate on switch, reconnect, sign-out or changed listing. Missing `gpt-6.3-astra` means **Astra unavailable for this account**, not a substitution.
- `PlanDiscovery.test(PlanSelection)` is explicit and consumes usage. Single streamed `POST https://api.openai.com/v1/responses` per click with `{model, input:[{role:"user",content:"Reply with exactly OUTPOST_OK"}], store:false, stream:true}`. Require terminal `response.completed` and exact expected text with no calls. No automatic test on sign-in, no silent retry. B supplies discovery/test evidence to integration; integration combines it with A's account state for `PlanSettings` replies. Ignore stale completions.
- `PlanTransport.respond(PlanTurn)` → `DispatchResult<CompletedTurn>`. `PlanHttp` is an injected two-path seam. Fix HTTPS origin, reject redirects, no SDK retries, no inherited key, base URL, project, organization or paid headers. Build an allowlist: selected slug, array input, developer instructions, approved `outpost` functions, `stream:true`, `store:false`. Standard speed. No `previous_response_id`, `conversation`, `background`, `metadata`, `temperature`, `max_output_tokens` or tier override. Preflight required tools, policy, context, time, turns and concurrency. No hosted MCP, file search, native computer use, Code Interpreter, image generation or audio/video; pause before sending if required.
- Stream provisional `onDelta` text; assemble arguments per output item. Only a validated completed terminal can yield calls. Failure, incomplete, malformed SSE, EOF, timeout or abort marks partial text and discards pending calls. On success persist ordered validated output including opaque reasoning. Check names, schemas, permissions and approvals. Persist call ID and execution state **before** side effects; reuse recorded results and reconcile uncertain operations. Append matching `function_call_output` per `call_id`; keep pairs together through compaction. Replay local history and instructions on the next step. Completed with calls is not a finished task.

`ErrorMapper` consumes unknown HTTP or stream payloads and returns `PlanFailure {issue, action, shape, status?, code?, parameter?, requestId?}`. Allowlist and bound diagnostics. Do not classify from free-text `detail`. Apply the same structured-code rules to `response.failed` even after deltas. `DispatchResult` never mixes failed partial output with executable calls.

| Signal (`subscription_sharing_` prefix on short codes below) | Action |
| --- | --- |
| `usage_limit_exceeded` | `usage_limit / pause_registration`; persist progress, block the entire registration, show Manage usage, no guessed reset. |
| `usage_unavailable`, `user_unavailable` | `unavailable`; preserve credentials, bounded `retry_pre_stream` only for provably safe operations before stream start, otherwise `pause_run`. |
| `user_not_eligible`, policy denial | `ineligible` or `policy / stop`; explain, no login loop. |
| `unsupported_capability`, `route_not_supported` | `unsupported / pause_run`; surface sanitized parameter or route, correct before retrying. |
| 401, invalid identity, missing grant | `identity` or `permission / check_auth`; check registration, refresh once only when appropriate and safe; terminal revocation clears tokens, missing grant needs explicit consent. |
| Generic 429, timeout, interruption, cancellation, invalid or unknown response | Distinct `throttled`, `timeout`, `interrupted`, `cancelled`, `invalid_response`, `unknown`; preserve checkpoints, pause or stop, no ambiguous replay or billing switch. |

### C — local settings API and presentation

`src/routes/chatgpt.routes.ts` will accept injected `PlanSettings`. Use authenticated `localOnly` routes (`src/routes/router.ts`) plus owner checks, strict body validation and no caching. Prefix **`/api/chatgpt-plan`**. `GET /status` → `PlanStatus`; POSTs → `PlanResult<PlanStatus>` except models → `PlanResult<PlanModelList>`. Invalid/unauthorized requests use router rejection. Never return authorization URLs or tokens.

| Method and suffix | Body / behavior |
| --- | --- |
| GET `/status` | No body. Poll while pending. Disabled returns only `{enabled:false}`. |
| POST `/connect`, `/cancel` | `{registrationRef?:string}` for initial/returning login, `{}` to cancel current attempt. Server opens the browser. |
| POST `/select`, `/signout` | `{registrationRef:string}`. Selection does not rebind existing work. |
| POST `/models` | `{registrationRef:string, refresh:boolean}`. No inference. |
| POST `/test` | `{provider:"chatgpt_plan",registrationRef:string,model:string}`. Explicit usage warning first. |

`PlanStatus` separates attempt state from the active connection. Signed out → permission unknown, unverified. Signed in without grants → **Plan access disabled**, reauthorize. Granted → listing unknown/missing/present, tested selections, usage open/paused. Only an exact successful Astra test on that registration makes `astraVerified` true. Another model's test never qualifies. Show account, reconnect, sign out, revocation warning, **Using ChatGPT plan** vs **OpenAI API · metered**, and [Manage usage](https://chatgpt.com/settings/usage). Confirm first use; shared allowance and external app credits can cost money. Recommend disabling app credit use and automatic credit purchases; no invented quota or zero-cost guarantee.

## Ownership: no concurrent edits to wiring

| Owner | Exclusive write scope and handoff |
| --- | --- |
| A | New `src/services/chatgpt/auth*.service.ts` and `token-store.service.ts`, adjacent tests only. Provide `PlanAccount`, `PlanAuthorization`, `RegistrationStore`, `TokenStore`. Mock issuer and protected store. |
| B | New `src/providers/chatgpt-plan.provider.ts`, `src/services/chatgpt/{policy,transport,errors,models}.service.ts`, adjacent tests only. Provide `PlanTransport`, `PlanDiscovery`, `ErrorMapper` and policy validation. Use `fakeAuthorization` and intercepted `PlanHttp`. |
| C | New `src/routes/chatgpt.routes.ts`, `ui/src/settings/ChatGPTPlan*.tsx`, `ui/src/services/chatgpt-plan.service.ts`, `ui/src/styles/chatgpt-plan.css`, adjacent tests; existing `ui/src/settings/ModelsPage.tsx` and its test only. Use `stubSettings` and disabled-by-default injection; route group tested in isolation, not mounted. |
| Later integration only | All other files. In particular `src/server.ts`, `src/routes/{table.ts,run.routes.ts,settings.routes.ts,side.routes.ts}`, `tests/fixtures/routes.json`, existing provider registry/list/small/runner files, `run/{agent,context,send,queue,quartermaster,side,transcript,compaction,oplog,turntools,retry}`, routing, helpers/jobs and stores above, `ui/src/{components/Composer.tsx,components/ChatModel.tsx,hooks/useModelList.ts,types/camp.ts,styles/index.css}` and run/feed labels. Own composition, flag, dispatch barriers, schema migration, route inventory and end-to-end tests. |

The two type modules, `tests/helpers/chatgpt-plan.ts` and this document are frozen inputs to A/B/C. No dependency, lockfile, barrel, configuration or shared-fixture changes in parallel; coordinate any OAuth library addition centrally before A needs it. `fixturePolicy`, `fakeAuthorization`, `denyHttp`, `stubTransport` and `stubSettings` are test-only, not production defaults.

## Integration gates, not completed tests

1. Offline first: signed mock issuer, wrong state/nonce/audience/expiry/client/identity, duplicate callbacks, missing grant, overlapping six-way refresh, sign-out race, restart and account switch. Flag off preserves old profiles; absent auth means **zero inference HTTP**.
2. Intercept all HTTP and client factories. Set a sentinel Platform key, fail on paid lookup/dispatch, verify exact synthetic OAuth source and registration on **every** list/test/turn/helper/child/retry/resume request, including same-slug collisions. Simulate a delta followed by a usage-limit failure; require no execution or hidden retry. Test disabled routes and remote rejection.
3. After eligibility and explicit opt-in, verify one profile, list and test before orchestration. Pilot Scout reading a randomized fixture, restart, follow up, verify one execution. Exercise denied approval, duplicates and crash recovery, then six agents with fixtures before writes. Never exhaust a live allowance for testing.
4. Keep only provider, slug, opaque ref, run/parent IDs, latency, reported usage, terminal state and sanitized error code in billing diagnostics. Separate plan activity from API dollars. Capture redacted success/limit traces during integration, not fabricated here. Resume only after an explicit safe decision; Claude Code transfer requires confirmation and a new context disclosure. Paid API use requires a separate deliberate run.
