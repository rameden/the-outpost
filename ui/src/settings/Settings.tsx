// Settings: one place for how the camp runs. A modal over mission control (the camp stays in
// view behind it; click outside or press Escape to close), with a section list on the left: the runtime and look, each crew member (who they are, their model),
// how much the crew may do without asking, limits, phone approvals, the camp's activity (usage,
// jobs, inbox), and its knowledge (memory, skills, connectors, folders). (The wiki has a page of its own: components/Wiki.tsx.)

import { useRef } from "react";
import { Connectors } from "../panels/Connectors.tsx";
import { FoldersPage } from "./FoldersPage.tsx";
import { MemoryPage } from "./MemoryPage.tsx";
import { AutomaticPage } from "./DrivePage.tsx";
import type { ActivityTab } from "../feed/conversation.ts";
import { OwnerModels } from "./PlanPilot.tsx";
import { VoicePage } from "./VoicePage.tsx";
import type { CampState, Link } from "../types/camp.ts";
import { Icon } from "../components/bits.tsx";
import { useModal } from "../hooks/useModal.ts";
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
export { isSettingsSection, type SettingsSection } from "./sections.ts";

// ---------- The page ----------
export function Settings({ S, section, setSection, refresh, onAttachLink, onClose, onOpenActivity }: {
  S: CampState | null; section: SettingsSection; setSection: (s: SettingsSection) => void; refresh: () => void;
  onAttachLink: (link: Link) => void; onClose: () => void;
  // Ways out of Settings to the pages its lines point at: a tab of Activity (the inbox, scheduled jobs), and Memory.
  onOpenActivity?: (tab: ActivityTab) => void; // out of Settings to an Activity tab: the Inbox, Scheduled jobs
}) {
  const box = useRef<HTMLDivElement>(null);
  const pressedOutside = useRef(false);
  useModal(box, { onClose }); // Escape (a menu, a dialog or a question on top closes first), Tab kept inside, focus back on close
  const GROUPS = groups();
  const title = GROUPS.flatMap((g) => g.items).find(([id]) => id === section)?.[1] ?? "";
  return (
    // A press that starts and ends on the dimmed backdrop closes it; a drag that began inside
    // (selecting text in a field, say) doesn't.
    <div className="settings-backdrop" onMouseDown={(ev) => { pressedOutside.current = ev.target === ev.currentTarget; }}
      onClick={(ev) => { if (pressedOutside.current && ev.target === ev.currentTarget) onClose(); pressedOutside.current = false; }}>
    <div className="settings" ref={box} role="dialog" aria-modal="true" aria-label="Settings" tabIndex={-1}>
      <nav className="set-nav" aria-label="Settings sections">
        <div className="set-nav-head">Settings</div>
        {/* Under ~640px the list becomes one select: every section is one pick away, none scrolled out of sight. */}
        <select className="set-nav-select" aria-label="Settings section" value={section} onChange={(ev) => setSection(ev.target.value as SettingsSection)}>
          {GROUPS.map((g) => (
            <optgroup key={g.title} label={g.title}>
              {g.items.map(([id, label]) => <option key={id} value={id}>{label}</option>)}
            </optgroup>
          ))}
        </select>
        {GROUPS.map((g) => (
          <div key={g.title} className="set-group">
            <div className="set-group-title">{g.title}</div>
            {g.items.map(([id, label, icon]) => (
              <button key={id} type="button" className="set-nav-item" aria-current={section === id ? "page" : undefined}
                onClick={() => setSection(id)}>
                <Icon name={icon} />{label}
              </button>
            ))}
          </div>
        ))}
      </nav>
      <div className="set-main">
        <header className="set-head">
          <div className="crumbs">Settings <span>›</span> <b>{title}</b></div>
          <button data-autofocus className="icon-btn" type="button" aria-label="Close settings" onClick={onClose}><Icon name="x" /></button>
        </header>
        <div className="set-body">
          {!S ? <div className="meta">Loading…</div>
            : section === "general" ? <General S={S} refresh={refresh} />
            : section === "appearance" ? <Appearance S={S} refresh={refresh} />
            : section === "notifications" ? <Notifications />
            : section === "devices" ? <><OtherDevices S={S} /><Uploads S={S} refresh={refresh} /></>
            : section === "crew" ? <Crew S={S} refresh={refresh} />
            : section === "approvals" ? <Approvals S={S} refresh={refresh} />
            : section === "limits" ? <Limits S={S} refresh={refresh} onOpenModels={() => setSection("models")} />
            : section === "terminal" ? <TerminalActions S={S} refresh={refresh} />
            : section === "models" ? <OwnerModels S={S} refresh={refresh} />
            : section === "voice" ? <VoicePage S={S} refresh={refresh} />
            : section === "phone" ? <Phone key={`${S.settings.phone.topicSet}:${S.settings.phone.server}:${S.settings.phone.on}`} S={S} refresh={refresh} />
            : section === "automatic" ? <AutomaticPage S={S} refresh={refresh} onOpenSection={(s) => onOpenActivity?.(s === "jobs" ? "jobs" : "inbox")} />
            : section === "memory" ? <MemoryPage S={S} refresh={refresh} />
            : section === "skills" ? <><SkillProposals S={S} onOpenInbox={onOpenActivity && (() => onOpenActivity("inbox"))} /><LearningSettings S={S} refresh={refresh} /><SkillImport S={S} refresh={refresh} /><InstalledSkills S={S} refresh={refresh} /><ArchivedSkills S={S} refresh={refresh} /></>
            : section === "folders" ? <FoldersPage S={S} refresh={refresh} onAttachLink={(l) => { onAttachLink(l); onClose(); }} />
            : <Connectors S={S} refresh={refresh} />}
        </div>
        {/* What a button here couldn't do: the page's own line by the message box is behind this. */}
        <StatusLine />
      </div>
    </div>
    </div>
  );
}
