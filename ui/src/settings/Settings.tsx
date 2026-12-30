// Settings: one place for how the camp runs. A modal over mission control, the Parts Catalog's
// SettingsFrame (the X, Escape or a press on the dimmed page goes back), with a section list on the left: the runtime and look, each crew member (who they are, their model),
// how much the crew may do without asking, limits, phone approvals, the camp's activity (usage,
// jobs, inbox), and its knowledge (memory, skills, connectors, folders). (The wiki has a page of its own: components/Wiki.tsx.)

import { Connectors } from "../panels/Connectors.tsx";
import { FoldersPage } from "./FoldersPage.tsx";
import { MemoryPage } from "./MemoryPage.tsx";
import { AutomaticPage } from "./DrivePage.tsx";
import type { ActivityTab } from "../feed/conversation.ts";
import { OwnerModels } from "./OwnerModels.tsx";
import { VoicePage } from "./VoicePage.tsx";
import { VelocityPage } from "./VelocityPage.tsx";
import type { CampState, Character, Link } from "../types/camp.ts";
import { SettingsFrame } from "../parts/parts.tsx";
import { VelocitySpot } from "../velocity/spot.tsx";
import { SkillImport } from "./SkillImport.tsx";
import { ArchivedSkills, LearningSettings } from "../components/SkillCare.tsx";
import { TerminalActions } from "./TerminalActions.tsx";
import { General } from "./GeneralPage.tsx";
import { Appearance } from "./AppearancePage.tsx";
import { Notifications } from "./NotificationsPage.tsx";
import { OtherDevices, Uploads } from "./DevicesPage.tsx";
import { Crew } from "./CrewPage.tsx";
import { Approvals } from "./ApprovalsPage.tsx";
import { Limits } from "./LimitsPage.tsx";
import { Phone } from "./PhonePage.tsx";
import { InstalledSkills, SkillProposals } from "./SkillsPage.tsx";

import { settingsGroups as groups, type SettingsSection } from "./sections.ts";
import { StatusLine } from "../components/StatusLine.tsx";
// What only Settings draws, and memory's lines and cards, out of the page's first stylesheet (styles/index.css says why).
import "../styles/settings-view.css";
import "../styles/memory-view.css";
export { isSettingsSection, type SettingsSection } from "./sections.ts";

// ---------- The page ----------
export function Settings({ S, section, at, setSection, refresh, onAttachLink, onClose, onOpenActivity, onAddCrew, onEditCrew }: {
  S: CampState | null; section: SettingsSection; setSection: (s: SettingsSection) => void; refresh: () => void;
  at?: string; // the tile of the section that's open on arrival, for a way in that means one (Connectors' "jira")
  onAttachLink: (link: Link) => void; onClose: () => void;
  // Ways out of Settings to the pages its lines point at: a tab of Activity (the inbox, scheduled jobs), and Memory.
  onOpenActivity?: (tab: ActivityTab) => void; // out of Settings to an Activity tab: the Inbox, Scheduled jobs
  // The crew dialog, over Settings: for someone new, or to change one you added (Settings → Crew).
  onAddCrew?: () => void; onEditCrew?: (c: Character) => void;
}) {
  // The frame is on the page's one modal stack (parts.tsx's useModal hands off to hooks/useModal): Escape
  // closes a menu, a dialog or a question on top first, Tab stays inside, and focus goes back on close.
  const sections = groups().map((g) => ({ title: g.title, items: g.items.map(([id, label, icon]) => ({ id, label, icon })) }));
  return (
    <SettingsFrame groups={sections} section={section} onSection={(id) => setSection(id as SettingsSection)} onClose={onClose}
      tools={<VelocitySpot />/* Velocity's button, while it's on (velocity/spot.tsx) */}>
          {!S ? <div className="meta">Loading…</div>
            : section === "general" ? <General S={S} refresh={refresh} />
            : section === "appearance" ? <Appearance S={S} refresh={refresh} />
            : section === "notifications" ? <Notifications />
            : section === "devices" ? <><OtherDevices S={S} /><Uploads S={S} refresh={refresh} /></>
            : section === "crew" ? <Crew S={S} refresh={refresh} onAdd={onAddCrew} onEdit={onEditCrew} />
            : section === "approvals" ? <Approvals S={S} refresh={refresh} />
            : section === "limits" ? <Limits S={S} refresh={refresh} onOpenModels={() => setSection("models")} />
            : section === "terminal" ? <TerminalActions S={S} refresh={refresh} />
            : section === "models" ? <OwnerModels S={S} refresh={refresh} />
            : section === "voice" ? <VoicePage S={S} refresh={refresh} />
            : section === "velocity" ? <VelocityPage S={S} refresh={refresh} />
            : section === "phone" ? <Phone key={`${S.settings.phone.topicSet}:${S.settings.phone.server}:${S.settings.phone.on}`} S={S} refresh={refresh} />
            : section === "automatic" ? <AutomaticPage S={S} refresh={refresh} onOpenSection={(s) => onOpenActivity?.(s === "jobs" ? "jobs" : "inbox")} />
            : section === "memory" ? <MemoryPage S={S} refresh={refresh} />
            : section === "skills" ? <><SkillProposals S={S} onOpenInbox={onOpenActivity && (() => onOpenActivity("inbox"))} /><LearningSettings S={S} refresh={refresh} /><SkillImport S={S} refresh={refresh} /><InstalledSkills S={S} refresh={refresh} /><ArchivedSkills S={S} refresh={refresh} /></>
            : section === "folders" ? <FoldersPage S={S} refresh={refresh} onAttachLink={(l) => { onAttachLink(l); onClose(); }} onOpenAutomatic={() => setSection("automatic")} />
            : <Connectors S={S} refresh={refresh} at={at} />}
          {/* What a button here couldn't do: the page's own line by the message box is behind this. */}
          <StatusLine />
    </SettingsFrame>
  );
}
