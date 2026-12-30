// The page's data types, taken straight from the server's own code (type-only: none of the
// server's code ends up in the page). If the server changes what it sends, typecheck fails here.

export type { CampEvent, AskKind, JiraWrite } from "../../../src/services/run/events.service.ts";
export type { SseHello, SseReplayDone } from "../../../src/services/run/livefeed.service.ts";
export type { CampState, AgentDetail } from "../../../src/services/outposts/campstate.service.ts";
export type { CalendarWeek, WeekEvent, WeekCalendars } from "../../../src/services/integrations/gcal.service.ts";
export type { ModelInfo } from "../../../src/providers/models.provider.ts";
export type { Link } from "../../../src/services/projects/links.service.ts";
export type { ContextPrompt, ContextResource } from "../../../src/services/integrations/mcpcontext.service.ts";
export type { HeldToolDetail } from "../../../src/services/integrations/mcp.service.ts";
export type { ToolView } from "../../../src/services/integrations/mcppins.service.ts";
export type { Note } from "../../../src/stores/notes.store.ts";
export type { OutpostTicket, TicketDraft, TicketFile, TicketFrom, TicketPriority, TicketStatus } from "../../../src/services/projects/tickets.service.ts";
export type { PickResult } from "../../../src/services/projects/picker.service.ts";
export type { GithubStatus } from "../../../src/services/integrations/github.service.ts";
export type { SessionLine } from "../../../src/services/memory/memory.service.ts";
export type { RepoInfo, WorkspaceStatus } from "../../../src/services/projects/repos.service.ts";
export type { Footprint } from "../../../src/services/projects/cleanup.service.ts";
export type { PrDraft, PrState } from "../../../src/services/projects/pulls.service.ts";
export type { OpenPulls } from "../../../src/routes/repos.routes.ts";
export type { TerminalInfo } from "../../../src/services/outposts/term.service.ts";
export type { Proc } from "../../../src/services/run/procs.service.ts";
export type { TermAction } from "../../../src/services/outposts/settings.service.ts";
export type { MemoryPlace, MemoryLine, Proposal, RuleProposal, RuleChangeKind } from "../../../src/services/memory/keeping.service.ts";
// GET /api/memory/archived?where=: one place's archived notes, newest archived first.
// POST /api/memory/restore { where, text }: the note is back in the place's notes (restored: its words).
export type { ArchivedNote, ArchivedNotes, RestoredNote } from "../../../src/services/memory/notearchive.service.ts";
export type { Rule, RulePlace } from "../../../src/stores/rules.store.ts";
// POST /api/rules/find { where }: what Find duplicates found in one place, and where it went.
export type { FindReport } from "../../../src/services/memory/rules.service.ts";
import type { RuleHealth } from "../../../src/stores/rulehealth.store.ts";
export type { RuleHealth };
// GET /api/memory/rule-health?place=: the health of every rule in force in one place.
export type PlaceHealth = { place: string; rules: RuleHealth[] };
// GET /api/memory/misses: recent recall searches that found nothing, newest first.
import type { RecallMiss } from "../../../src/routes/memory.routes.ts";
export type { RecallMiss };
export type RecallMisses = { total: number; misses: RecallMiss[] };
export type { MemoryGraph, GraphNode, GraphEdge, GraphRun, Why } from "../../../src/services/memory/memgraph.service.ts";
export type { KeptSource } from "../../../src/stores/memlog.store.ts";
export type { ProviderState } from "../../../src/providers/providers.provider.ts";
export type { TicketCard, TicketDetail, TicketRef } from "../../../src/services/integrations/tracker.service.ts";
export type { JiraPull, JiraStatus } from "../../../src/services/integrations/jira.service.ts";
export type { Standup, StandupTicket, StandupBoard, StandupPerson, StandupAssignResult, StandupAssignConflict } from "../../../src/services/integrations/standup.service.ts";
export type { StandupSettings } from "../../../src/services/outposts/settings.service.ts";
export type { LinearStatus, LinearPull } from "../../../src/services/integrations/linear.service.ts";
export type { FigmaStatus } from "../../../src/services/integrations/figma.service.ts";
import type { ReadTicket } from "../../../src/services/integrations/tracker.service.ts";
export type { TreeEntry, Listing, FilePreview } from "../../../src/services/projects/explorer.service.ts";

import type { CampEvent } from "../../../src/services/run/events.service.ts";
import type { CampState } from "../../../src/services/outposts/campstate.service.ts";
import type { listModels } from "../../../src/providers/models.provider.ts";
import type { checkpointDiff, undoCheckpoint } from "../../../src/services/run/checkpoints.service.ts";
import type { attachInPlace, saveUpload, saveZipFolder } from "../../../src/services/run/attachments.service.ts";

export type EventOf<T extends CampEvent["type"]> = Extract<CampEvent, { type: T }>;
export type Character = CampState["characters"][number];
export type Quest = CampState["quests"][number];
export type ModelList = Awaited<ReturnType<typeof listModels>>;
export type CheckpointDiff = ReturnType<typeof checkpointDiff>;
export type UndoResult = { ok: true } & ReturnType<typeof undoCheckpoint>;
export type Uploaded = ReturnType<typeof saveUpload>;
// A ticket attached to a message: its text as a file, and (a Jira ticket's) screenshots saved beside it.
export type TicketAttached = Uploaded & { images?: ReadTicket["images"] };
export type UploadedZip = ReturnType<typeof saveZipFolder>;
// A file or folder attached where it is, by its own path (the desktop app).
export type InPlace = ReturnType<typeof attachInPlace>;
// The worktrees a finished expedition worked in, and where each stood when it ended.
export type Workspaces = NonNullable<EventOf<"expedition_end">["workspaces"]>;
// thread: the conversation the request landed in (a new one is named after its first run).
// after: it's a chained request, waiting for that run to finish before it starts.
export type SendResult = { ok: true; id: string; position: number; attached: number; thread: string; after?: string };
export type { History, Project, Conversation, ProjectSettings } from "../../../src/services/projects/conversations.service.ts";
export type { RemoteServer } from "../../../src/services/integrations/mcp.service.ts";
import type { ProjectPageData as PageData } from "../../../src/services/projects/projects.service.ts";
import type { WorkspaceStatus as Standing } from "../../../src/services/projects/repos.service.ts";
// A project's page, as the server sends it (each worktree with where it stands now).
export type ProjectPageData = Omit<PageData, "workspaces"> & { workspaces: (Standing & { conversation: string })[] };

// A run's saved transcript (camp/agents/<id>/sessions/*.json): the messages as the API saw them.
export type TranscriptPart = { type: string; text?: string; name?: string; input?: unknown; content?: string | { type: string; text?: string }[] };
export type Transcript = { messages?: { role: string; content: string | TranscriptPart[] }[] };

// Something attached to a message: waiting in the composer, or shown on an expedition.
export type Attached = { kind: string; name: string; path?: string; url?: string; count?: number; image?: boolean };
// resource: one of a connector's, read only when the message is sent (Composer.tsx).
// slack: a Slack thread (ts: the message it hangs from) or one message, read then too. name: its
// channel's; replies: how many the thread had when it was attached. since: only its replies after
// that ts go (a linked thread's new ones, brought in). link: it isn't read at all: the thread is
// tied to the conversation when the message is sent; text: the message it hangs from, for its title.
export type SlackRef = { channel: string; ts: string; permalink?: string; name?: string; replies?: number; since?: string; link?: true; text?: string };
export type { SlackLinked } from "../../../src/services/projects/conversations.service.ts";
export type PendingAttachment = Attached & { key: number; status: "uploading" | "ready" | "error"; resource?: { server: string; uri: string }; slack?: SlackRef };
export type { SlackChannel, SlackHit, SlackMessage, SlackStatus } from "../../../src/services/integrations/slackmcp.service.ts";
export type { CanWrite as SlackCanWrite, Drafted as SlackDrafted, Posted as SlackPosted, Posting as SlackPosting } from "../../../src/services/integrations/slackpost.service.ts";

import type { chroniclePage } from "../../../src/services/reports/reports.service.ts";
export type ChroniclePage = NonNullable<ReturnType<typeof chroniclePage>>;
export type { PackPreview, SkillDetail, SkillFile } from "../../../src/services/skills/skillpacks.service.ts";
// Velocity: what an ask answers with, the read-back that may wait in it, and the actions the page carries out.
export type { VelocityReply } from "../../../src/services/run/velocity.service.ts";
export type { PageAction as VelocityAction, ReadBack as VelocityReadBack } from "../../../src/tools/velocity.tool.ts";
export type { Payoff } from "../../../src/services/reports/reports.service.ts";
export type { Brief, BriefLine } from "../../../src/services/reports/brief.service.ts";
export type { Kind, WeekScore, Offer } from "../../../src/services/reports/reports.service.ts";
export type { HomePage } from "../../../src/services/reports/home.service.ts";
export type { ThreadStats, ContextPart } from "../../../src/services/reports/threadstats.service.ts";
