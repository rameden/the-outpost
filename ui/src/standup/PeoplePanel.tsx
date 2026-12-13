// Teams & Team groups popover for the Standup view:
// create/rename/delete/reorder per-board groups (with one-click Engineers/QA/UX/Exec suggestions),
// configure "Lock position" per group via each group's ⋯ overflow menu, drag and drop members
// between teams (or between specific members, including to/from Ungrouped), keep group select
// and ↑/↓ buttons as non-drag fallbacks, hide/show people, and search Jira to add teammates.

import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type DragEvent,
  type FormEvent,
  type KeyboardEvent,
} from "react";
import { Icon } from "../components/bits.tsx";
import { usePopover } from "../hooks/usePopover.ts";
import { errorText } from "../services/api.service.ts";
import { searchStandupPeople } from "../services/standup.service.ts";
import {
  SUGGESTED_STANDUP_GROUPS,
  type StandupGroup,
  type StandupGroupsState,
} from "../stores/standup.store.ts";
import type { StandupPerson } from "../types/camp.ts";
import { cx } from "../utils/format.ts";
import {
  colorSlot,
  hasGroupedPeople,
  personGroup,
  routeGroupRuns,
  UNGROUPED_LABEL,
  type MemberDropTarget,
} from "./standup.ts";

export const STANDUP_MEMBER_DRAG = "application/x-outpost-standup-member";
export const STANDUP_GROUP_DRAG = "application/x-outpost-standup-group";

const UNGROUPED_DROP_KEY = "__ungrouped__";

interface GroupMenuProps {
  group: StandupGroup;
  canMoveUp: boolean;
  canMoveDown: boolean;
  saving: boolean;
  onToggleLock: () => void;
  onMoveUp: () => void;
  onMoveDown: () => void;
  onRename: () => void;
  onDelete: () => void;
}

// Per-group "⋯" overflow menu (same pattern as History.tsx's Menu using usePopover).
// Captures Escape while open so pressing Escape closes only this menu and returns focus
// to its trigger without dismissing the Teams dialog.
function GroupMenu({
  group,
  canMoveUp,
  canMoveDown,
  saving,
  onToggleLock,
  onMoveUp,
  onMoveDown,
  onRename,
  onDelete,
}: GroupMenuProps) {
  const { open, setOpen, box } = usePopover();
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onCaptureKey = (ev: globalThis.KeyboardEvent) => {
      if (ev.key !== "Escape") return;
      ev.preventDefault();
      ev.stopPropagation();
      setOpen(false);
      triggerRef.current?.focus();
    };
    document.addEventListener("keydown", onCaptureKey, true);
    return () => document.removeEventListener("keydown", onCaptureKey, true);
  }, [open, setOpen]);

  const onMenuKeyDown = (ev: KeyboardEvent<HTMLDivElement>) => {
    if (ev.key === "Escape") {
      ev.preventDefault();
      ev.stopPropagation();
      setOpen(false);
      triggerRef.current?.focus();
      return;
    }
    if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(ev.key)) return;
    const items = [...(menuRef.current?.querySelectorAll<HTMLButtonElement>(
      '[role="menuitem"]:not(:disabled), [role="menuitemcheckbox"]:not(:disabled)',
    ) ?? [])];
    if (items.length === 0) return;
    ev.preventDefault();
    const cur = items.indexOf(document.activeElement as HTMLButtonElement);
    const next = ev.key === "Home"
      ? 0
      : ev.key === "End"
        ? items.length - 1
        : ev.key === "ArrowDown"
          ? (cur + 1) % items.length
          : (cur - 1 + items.length) % items.length;
    items[next]?.focus();
  };

  const close = () => setOpen(false);

  return (
    <span className="su-group-menu" ref={box}>
      <button
        ref={triggerRef}
        type="button"
        className="su-group-more"
        aria-label={`Options for ${group.name}`}
        title={`Options for ${group.name}`}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={(ev) => {
          ev.stopPropagation();
          setOpen((v) => !v);
        }}
      >
        ⋯
      </button>
      {open && (
        <div
          ref={menuRef}
          className="su-group-pop"
          role="menu"
          aria-label={`${group.name} options`}
          onClick={(ev) => ev.stopPropagation()}
          onKeyDown={onMenuKeyDown}
        >
          <button
            type="button"
            role="menuitemcheckbox"
            aria-checked={group.pinLast}
            title="Keep this team at its current position when shuffling"
            onClick={() => {
              close();
              onToggleLock();
            }}
          >
            <span className="su-menu-check" aria-hidden="true">{group.pinLast ? "✓" : ""}</span>
            <span>Lock position</span>
          </button>
          <button
            type="button"
            role="menuitem"
            disabled={saving || !canMoveUp}
            onClick={() => {
              close();
              onMoveUp();
            }}
          >
            Move up
          </button>
          <button
            type="button"
            role="menuitem"
            disabled={saving || !canMoveDown}
            onClick={() => {
              close();
              onMoveDown();
            }}
          >
            Move down
          </button>
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              close();
              onRename();
            }}
          >
            Rename…
          </button>
          <div className="su-pop-sep" role="separator" />
          <button
            type="button"
            role="menuitem"
            className="danger"
            onClick={() => {
              close();
              onDelete();
            }}
          >
            Delete
          </button>
        </div>
      )}
    </span>
  );
}

export interface PeoplePanelProps {
  people: readonly StandupPerson[];
  hiddenIds: readonly string[];
  knownNames: ReadonlyMap<string, string>;
  groupsState: StandupGroupsState;
  saving: boolean;
  error: string | null;
  onMove: (index: number, delta: -1 | 1) => void;
  onMoveGroup: (groupId: string, delta: -1 | 1) => void;
  onReorderGroup: (groupId: string, targetGroupId: string, after: boolean) => void;
  onDropMember: (memberId: string, target: MemberDropTarget) => void;
  onHide: (person: StandupPerson) => void;
  onUnhide: (id: string) => void;
  onAdd: (person: StandupPerson) => void;
  onCreateGroup: (name: string) => boolean;
  onRenameGroup: (groupId: string, name: string) => boolean;
  onDeleteGroup: (groupId: string) => void;
  onToggleGroupPinLast: (groupId: string, pinLast: boolean) => void;
  onAssignGroup: (personId: string, groupId: string | null) => void;
  onClose: () => void;
}

export function PeoplePanel({
  people,
  hiddenIds,
  knownNames,
  groupsState,
  saving,
  error,
  onMove,
  onMoveGroup,
  onReorderGroup,
  onDropMember,
  onHide,
  onUnhide,
  onAdd,
  onCreateGroup,
  onRenameGroup,
  onDeleteGroup,
  onToggleGroupPinLast,
  onAssignGroup,
  onClose,
}: PeoplePanelProps) {
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<StandupPerson[]>([]);
  const [searching, setSearching] = useState(true);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [newGroupName, setNewGroupName] = useState("");
  const [groupError, setGroupError] = useState<string | null>(null);
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameText, setRenameText] = useState("");

  // Drag-and-drop state (same model as History.tsx: separate group reorder vs member carry).
  const [draggingGroup, setDraggingGroup] = useState<string | null>(null);
  const [groupDropAt, setGroupDropAt] = useState<{
    id: string;
    after: boolean;
    area: "groups" | "order";
  } | null>(null);
  const [draggingMember, setDraggingMember] = useState<string | null>(null);
  const [memberDropAt, setMemberDropAt] = useState<{ id: string; after: boolean } | null>(null);
  const [memberDropGroup, setMemberDropGroup] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    setSearching(true);
    setSearchError(null);
    const timer = setTimeout(() => {
      searchStandupPeople(query).then(
        (list) => {
          if (!active) return;
          setResults(list);
          setSearching(false);
        },
        (err) => {
          if (!active) return;
          setResults([]);
          setSearchError(errorText(err));
          setSearching(false);
        },
      );
    }, query ? 200 : 0);
    return () => { active = false; clearTimeout(timer); };
  }, [query]);

  const onRoute = useMemo(() => new Set(people.map((p) => p.id)), [people]);
  const addable = useMemo(() => results.filter((p) => !onRoute.has(p.id)), [results, onRoute]);

  const existingNames = useMemo(
    () => new Set(groupsState.groups.map((g) => g.name.toLowerCase())),
    [groupsState.groups],
  );
  const remainingSuggestions = useMemo(
    () => SUGGESTED_STANDUP_GROUPS.filter((name) => !existingNames.has(name.toLowerCase())),
    [existingNames],
  );

  const visibleMemberCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const p of people) {
      const g = personGroup(p.id, groupsState);
      if (g) counts.set(g.id, (counts.get(g.id) ?? 0) + 1);
    }
    return counts;
  }, [people, groupsState]);

  const groupedOrder = hasGroupedPeople(people, groupsState);
  const runs = useMemo(
    () => (groupedOrder ? routeGroupRuns(people, groupsState) : []),
    [groupedOrder, people, groupsState],
  );
  const hasUngroupedRun = runs.some((r) => r.id === null);

  const clearMemberDrag = () => {
    setDraggingMember(null);
    setMemberDropAt(null);
    setMemberDropGroup(null);
  };

  const clearGroupDrag = () => {
    setDraggingGroup(null);
    setGroupDropAt(null);
  };

  const draggingMemberGroupKey = draggingMember
    ? (personGroup(draggingMember, groupsState)?.id ?? UNGROUPED_DROP_KEY)
    : null;

  const canTakeMemberIntoGroup = (ev: DragEvent, targetKey: string): boolean =>
    Boolean(
      draggingMember
      && draggingMemberGroupKey !== targetKey
      && ev.dataTransfer.types.includes(STANDUP_MEMBER_DRAG),
    );

  const canDropMemberOnPerson = (ev: DragEvent, targetPersonId: string): boolean =>
    Boolean(
      draggingMember
      && draggingMember !== targetPersonId
      && ev.dataTransfer.types.includes(STANDUP_MEMBER_DRAG),
    );

  const canDropGroup = (ev: DragEvent, targetGroupId: string): boolean =>
    Boolean(
      draggingGroup
      && draggingGroup !== targetGroupId
      && ev.dataTransfer.types.includes(STANDUP_GROUP_DRAG),
    );

  const submitNewGroup = (ev: FormEvent) => {
    ev.preventDefault();
    const trimmed = newGroupName.trim();
    if (!trimmed) {
      setGroupError("Enter a group name.");
      return;
    }
    if (!onCreateGroup(trimmed)) {
      setGroupError(`A group named "${trimmed}" already exists.`);
      return;
    }
    setGroupError(null);
    setNewGroupName("");
  };

  const commitRename = (groupId: string) => {
    const trimmed = renameText.trim();
    if (!trimmed) {
      setGroupError("Group name can't be empty.");
      return;
    }
    if (!onRenameGroup(groupId, trimmed)) {
      setGroupError(`A group named "${trimmed}" already exists.`);
      return;
    }
    setGroupError(null);
    setRenamingId(null);
    setRenameText("");
  };

  const renderPersonRow = (person: StandupPerson, idx: number, canMoveUp: boolean, canMoveDown: boolean) => {
    const assigned = personGroup(person.id, groupsState)?.id ?? "";
    const rowGroupKey = assigned || UNGROUPED_DROP_KEY;
    const isDropTarget = memberDropAt?.id === person.id;

    return (
      <li
        key={person.id}
        className={cx(
          "su-member-row",
          draggingMember === person.id && "dragging",
          isDropTarget && (memberDropAt.after ? "drop-after" : "drop-before"),
        )}
        draggable={!saving}
        title="Drag to reorder or move to another team"
        onDragStart={(ev) => {
          ev.stopPropagation();
          ev.dataTransfer.effectAllowed = "move";
          ev.dataTransfer.setData(STANDUP_MEMBER_DRAG, person.id);
          setDraggingMember(person.id);
        }}
        onDragEnd={clearMemberDrag}
        onDragOver={(ev) => {
          if (!canDropMemberOnPerson(ev, person.id)) return;
          ev.preventDefault();
          ev.stopPropagation();
          ev.dataTransfer.dropEffect = "move";
          const rect = ev.currentTarget.getBoundingClientRect();
          const after = ev.clientY > rect.top + rect.height / 2;
          if (memberDropAt?.id !== person.id || memberDropAt.after !== after) {
            setMemberDropAt({ id: person.id, after });
          }
          const nextGroupHighlight = draggingMemberGroupKey !== rowGroupKey ? rowGroupKey : null;
          if (memberDropGroup !== nextGroupHighlight) setMemberDropGroup(nextGroupHighlight);
        }}
        onDragLeave={(ev) => {
          if (ev.currentTarget.contains(ev.relatedTarget as Node | null)) return;
          setMemberDropAt((d) => (d?.id === person.id ? null : d));
        }}
        onDrop={(ev) => {
          if (!canDropMemberOnPerson(ev, person.id) || !draggingMember) return;
          ev.preventDefault();
          ev.stopPropagation();
          const rect = ev.currentTarget.getBoundingClientRect();
          const after = memberDropAt?.id === person.id
            ? memberDropAt.after
            : ev.clientY > rect.top + rect.height / 2;
          const carried = draggingMember;
          clearMemberDrag();
          onDropMember(carried, { kind: "member", personId: person.id, after });
        }}
      >
        <span className="su-people-id">
          <span className="su-drag-handle" aria-hidden="true">⋮⋮</span>
          <span className={cx("su-mini-badge", `su-c${colorSlot(idx)}`)} aria-hidden="true">{person.initials}</span>
          <span className="su-people-name" title={person.name}>{person.name}</span>
        </span>
        <span className="su-people-controls">
          {groupsState.groups.length > 0 && (
            <select
              className="su-people-group-select"
              aria-label={`Group for ${person.name}`}
              value={assigned}
              onChange={(ev) => onAssignGroup(person.id, ev.target.value || null)}
            >
              <option value="">{UNGROUPED_LABEL}</option>
              {groupsState.groups.map((g) => (
                <option key={g.id} value={g.id}>{g.name}</option>
              ))}
            </select>
          )}
          <span className="su-people-actions">
            <button
              type="button"
              className="su-btn su-btn-sm"
              aria-label={`Move ${person.name} up`}
              title="Move up"
              disabled={saving || !canMoveUp}
              onClick={() => onMove(idx, -1)}
            >
              ↑
            </button>
            <button
              type="button"
              className="su-btn su-btn-sm"
              aria-label={`Move ${person.name} down`}
              title="Move down"
              disabled={saving || !canMoveDown}
              onClick={() => onMove(idx, 1)}
            >
              ↓
            </button>
            <button
              type="button"
              className="su-btn su-btn-sm"
              aria-label={`Hide ${person.name}`}
              disabled={saving}
              onClick={() => onHide(person)}
            >
              Hide
            </button>
          </span>
        </span>
      </li>
    );
  };

  return (
    <div className="popover su-people" role="dialog" aria-label="Teams on the route">
      <div className="su-people-head">
        <h3>Teams on the route</h3>
        <button type="button" className="su-btn su-btn-sm" onClick={onClose}>Done</button>
      </div>
      {error && <p className="su-people-err" role="alert">{error}</p>}

      <div className="su-people-sec" aria-label="Team groups">
        <div className="su-people-label">Team groups ({groupsState.groups.length})</div>
        {remainingSuggestions.length > 0 && (
          <div className="su-group-seeds" role="group" aria-label="Suggested team groups">
            <span className="su-people-note">Suggestions:</span>
            {remainingSuggestions.map((name) => (
              <button
                key={name}
                type="button"
                className="su-btn su-btn-sm su-group-seed"
                onClick={() => {
                  setGroupError(null);
                  onCreateGroup(name);
                }}
              >
                + {name}
              </button>
            ))}
          </div>
        )}
        <form className="su-group-add" onSubmit={submitNewGroup}>
          <input
            className="su-people-input"
            type="text"
            aria-label="New group name"
            value={newGroupName}
            maxLength={40}
            placeholder="New group name…"
            onChange={(ev) => {
              setNewGroupName(ev.target.value);
              if (groupError) setGroupError(null);
            }}
          />
          <button type="submit" className="su-btn su-btn-sm">Add group</button>
        </form>
        {groupError && <p className="su-people-err" role="alert">{groupError}</p>}
        {groupsState.groups.length === 0 ? (
          <p className="su-people-note">No groups yet. Groups keep teammates together on the route and when shuffling.</p>
        ) : (
          <ul className="su-people-list su-group-list">
            {groupsState.groups.map((group, groupIdx) => {
              const count = visibleMemberCounts.get(group.id) ?? 0;
              const isRenaming = renamingId === group.id;
              const isGroupDrop = groupDropAt?.area === "groups" && groupDropAt.id === group.id;
              return (
                <li
                  key={group.id}
                  data-group-id={group.id}
                  className={cx(
                    "su-group-row",
                    `su-g${group.color}`,
                    group.pinLast && "su-group-locked",
                    draggingGroup === group.id && "dragging",
                    isGroupDrop && (groupDropAt.after ? "drop-after" : "drop-before"),
                    memberDropGroup === group.id && "drop-into",
                  )}
                  draggable={!isRenaming && !saving}
                  title={isRenaming ? undefined : "Drag to reorder team, or drop a teammate here"}
                  onDragStart={(ev) => {
                    if (isRenaming) return;
                    ev.stopPropagation();
                    ev.dataTransfer.effectAllowed = "move";
                    ev.dataTransfer.setData(STANDUP_GROUP_DRAG, group.id);
                    setDraggingGroup(group.id);
                  }}
                  onDragEnd={clearGroupDrag}
                  onDragOver={(ev) => {
                    if (canTakeMemberIntoGroup(ev, group.id)) {
                      ev.preventDefault();
                      ev.dataTransfer.dropEffect = "move";
                      if (memberDropGroup !== group.id) setMemberDropGroup(group.id);
                      if (memberDropAt) setMemberDropAt(null);
                      return;
                    }
                    if (!canDropGroup(ev, group.id)) return;
                    ev.preventDefault();
                    ev.dataTransfer.dropEffect = "move";
                    const rect = ev.currentTarget.getBoundingClientRect();
                    const after = ev.clientY > rect.top + rect.height / 2;
                    if (groupDropAt?.area !== "groups" || groupDropAt.id !== group.id || groupDropAt.after !== after) {
                      setGroupDropAt({ id: group.id, after, area: "groups" });
                    }
                  }}
                  onDragLeave={(ev) => {
                    if (ev.currentTarget.contains(ev.relatedTarget as Node | null)) return;
                    setGroupDropAt((d) => (d?.area === "groups" && d.id === group.id ? null : d));
                    setMemberDropGroup((d) => (d === group.id ? null : d));
                  }}
                  onDrop={(ev) => {
                    if (canTakeMemberIntoGroup(ev, group.id) && draggingMember) {
                      ev.preventDefault();
                      const carried = draggingMember;
                      clearMemberDrag();
                      onDropMember(carried, { kind: "group", groupId: group.id });
                      return;
                    }
                    if (!canDropGroup(ev, group.id) || !draggingGroup) return;
                    ev.preventDefault();
                    const rect = ev.currentTarget.getBoundingClientRect();
                    const after = groupDropAt?.area === "groups" && groupDropAt.id === group.id
                      ? groupDropAt.after
                      : ev.clientY > rect.top + rect.height / 2;
                    const dragged = draggingGroup;
                    clearGroupDrag();
                    onReorderGroup(dragged, group.id, after);
                  }}
                >
                  {!isRenaming && <span className="su-drag-handle" aria-hidden="true">⋮⋮</span>}
                  <span className="su-group-dot" aria-hidden="true" />
                  {isRenaming ? (
                    <>
                      <input
                        className="su-people-input su-group-rename-input"
                        type="text"
                        aria-label={`Rename ${group.name}`}
                        value={renameText}
                        maxLength={40}
                        autoFocus
                        onChange={(ev) => {
                          setRenameText(ev.target.value);
                          if (groupError) setGroupError(null);
                        }}
                        onKeyDown={(ev) => {
                          if (ev.key === "Enter") {
                            ev.preventDefault();
                            commitRename(group.id);
                          } else if (ev.key === "Escape") {
                            ev.preventDefault();
                            ev.stopPropagation();
                            setRenamingId(null);
                            setGroupError(null);
                          }
                        }}
                      />
                      <span className="su-people-actions">
                        <button
                          type="button"
                          className="su-btn su-btn-sm"
                          onClick={() => commitRename(group.id)}
                        >
                          Save
                        </button>
                        <button
                          type="button"
                          className="su-btn su-btn-sm"
                          onClick={() => { setRenamingId(null); setGroupError(null); }}
                        >
                          Cancel
                        </button>
                      </span>
                    </>
                  ) : (
                    <>
                      <span className="su-people-name" title={group.name}>{group.name}</span>
                      {group.pinLast && (
                        <span className="su-lock-icon" title="Position locked on shuffle" aria-label="Position locked">
                          <Icon name="lock" />
                        </span>
                      )}
                      <span className="su-group-count" title={`${count} visible on route`}>{count}</span>
                      <GroupMenu
                        group={group}
                        canMoveUp={groupIdx > 0}
                        canMoveDown={groupIdx < groupsState.groups.length - 1}
                        saving={saving}
                        onToggleLock={() => onToggleGroupPinLast(group.id, !group.pinLast)}
                        onMoveUp={() => onMoveGroup(group.id, -1)}
                        onMoveDown={() => onMoveGroup(group.id, 1)}
                        onRename={() => {
                          setGroupError(null);
                          setRenamingId(group.id);
                          setRenameText(group.name);
                        }}
                        onDelete={() => {
                          setGroupError(null);
                          if (renamingId === group.id) setRenamingId(null);
                          onDeleteGroup(group.id);
                        }}
                      />
                    </>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </div>

      <div className="su-people-sec">
        <div className="su-people-label">Order ({people.length})</div>
        {people.length === 0 ? (
          <p className="su-people-note">Nobody on the route yet. Add someone below or unhide someone hidden.</p>
        ) : groupedOrder ? (
          <div className="su-people-grouped">
            {runs.map((run) => {
              const groupId = run.id;
              const targetKey = groupId ?? UNGROUPED_DROP_KEY;
              const groupClass = run.color !== null ? `su-g${run.color}` : "su-g-none";
              const isBlockGroupDrop = groupId !== null && groupDropAt?.area === "order" && groupDropAt.id === groupId;
              return (
                <div
                  key={groupId ?? "ungrouped"}
                  data-group-id={groupId ?? "ungrouped"}
                  className={cx(
                    "su-people-group-block",
                    groupClass,
                    run.locked && "su-group-locked",
                    groupId !== null && draggingGroup === groupId && "dragging",
                    isBlockGroupDrop && (groupDropAt.after ? "drop-after" : "drop-before"),
                    memberDropGroup === targetKey && "drop-into",
                  )}
                  onDragOver={(ev) => {
                    if (canTakeMemberIntoGroup(ev, targetKey)) {
                      ev.preventDefault();
                      ev.dataTransfer.dropEffect = "move";
                      if (memberDropGroup !== targetKey) setMemberDropGroup(targetKey);
                      return;
                    }
                    if (groupId === null || !canDropGroup(ev, groupId)) return;
                    ev.preventDefault();
                    ev.dataTransfer.dropEffect = "move";
                    const head = ev.currentTarget.querySelector(".su-people-group-head")?.getBoundingClientRect()
                      ?? ev.currentTarget.getBoundingClientRect();
                    const after = ev.clientY > head.top + head.height / 2;
                    if (groupDropAt?.area !== "order" || groupDropAt.id !== groupId || groupDropAt.after !== after) {
                      setGroupDropAt({ id: groupId, after, area: "order" });
                    }
                  }}
                  onDragLeave={(ev) => {
                    if (ev.currentTarget.contains(ev.relatedTarget as Node | null)) return;
                    if (groupId !== null) {
                      setGroupDropAt((d) => (d?.area === "order" && d.id === groupId ? null : d));
                    }
                    setMemberDropGroup((d) => (d === targetKey ? null : d));
                  }}
                  onDrop={(ev) => {
                    if (canTakeMemberIntoGroup(ev, targetKey) && draggingMember) {
                      ev.preventDefault();
                      const carried = draggingMember;
                      clearMemberDrag();
                      onDropMember(carried, { kind: "group", groupId });
                      return;
                    }
                    if (groupId === null || !canDropGroup(ev, groupId) || !draggingGroup) return;
                    ev.preventDefault();
                    const head = ev.currentTarget.querySelector(".su-people-group-head")?.getBoundingClientRect()
                      ?? ev.currentTarget.getBoundingClientRect();
                    const after = groupDropAt?.area === "order" && groupDropAt.id === groupId
                      ? groupDropAt.after
                      : ev.clientY > head.top + head.height / 2;
                    const dragged = draggingGroup;
                    clearGroupDrag();
                    onReorderGroup(dragged, groupId, after);
                  }}
                >
                  <div
                    className={cx("su-people-group-head", groupId !== null && "su-group-draggable")}
                    draggable={groupId !== null && !saving}
                    title={groupId !== null ? "Drag to reorder team" : undefined}
                    onDragStart={groupId !== null ? (ev) => {
                      ev.stopPropagation();
                      ev.dataTransfer.effectAllowed = "move";
                      ev.dataTransfer.setData(STANDUP_GROUP_DRAG, groupId);
                      setDraggingGroup(groupId);
                    } : undefined}
                    onDragEnd={groupId !== null ? clearGroupDrag : undefined}
                  >
                    {groupId !== null && <span className="su-drag-handle" aria-hidden="true">⋮⋮</span>}
                    <span className="su-group-dot" aria-hidden="true" />
                    <span className="su-people-group-name">{run.name}</span>
                    {run.locked && (
                      <span className="su-lock-icon" title="Position locked on shuffle" aria-label="Position locked">
                        <Icon name="lock" />
                      </span>
                    )}
                  </div>
                  <ul className="su-people-list">
                    {run.people.map((person, offset) =>
                      renderPersonRow(person, run.start + offset, offset > 0, offset < run.people.length - 1),
                    )}
                  </ul>
                </div>
              );
            })}
            {!hasUngroupedRun && (
              <div
                data-group-id="ungrouped"
                className={cx(
                  "su-people-group-block",
                  "su-g-none",
                  "su-people-group-empty",
                  memberDropGroup === UNGROUPED_DROP_KEY && "drop-into",
                )}
                onDragOver={(ev) => {
                  if (!canTakeMemberIntoGroup(ev, UNGROUPED_DROP_KEY)) return;
                  ev.preventDefault();
                  ev.dataTransfer.dropEffect = "move";
                  if (memberDropGroup !== UNGROUPED_DROP_KEY) setMemberDropGroup(UNGROUPED_DROP_KEY);
                }}
                onDragLeave={(ev) => {
                  if (ev.currentTarget.contains(ev.relatedTarget as Node | null)) return;
                  setMemberDropGroup((d) => (d === UNGROUPED_DROP_KEY ? null : d));
                }}
                onDrop={(ev) => {
                  if (!canTakeMemberIntoGroup(ev, UNGROUPED_DROP_KEY) || !draggingMember) return;
                  ev.preventDefault();
                  const carried = draggingMember;
                  clearMemberDrag();
                  onDropMember(carried, { kind: "group", groupId: null });
                }}
              >
                <div className="su-people-group-head">
                  <span className="su-group-dot" aria-hidden="true" />
                  <span className="su-people-group-name">{UNGROUPED_LABEL}</span>
                </div>
                <p className="su-people-note su-drop-empty">Drag a teammate here to ungroup.</p>
              </div>
            )}
          </div>
        ) : (
          <ul className="su-people-list">
            {people.map((person, idx) =>
              renderPersonRow(person, idx, idx > 0, idx < people.length - 1),
            )}
          </ul>
        )}
      </div>

      {hiddenIds.length > 0 && (
        <div className="su-people-sec">
          <div className="su-people-label">Hidden ({hiddenIds.length})</div>
          <ul className="su-people-list">
            {hiddenIds.map((id) => {
              const name = knownNames.get(id) ?? id;
              return (
                <li key={id}>
                  <span className="su-people-name su-people-muted" title={name}>{name}</span>
                  <button
                    type="button"
                    className="su-btn su-btn-sm"
                    aria-label={`Show ${name}`}
                    disabled={saving}
                    onClick={() => onUnhide(id)}
                  >
                    Show
                  </button>
                </li>
              );
            })}
          </ul>
        </div>
      )}

      <div className="su-people-sec">
        <label className="su-people-label" htmlFor="su-add-person">Add someone from Jira</label>
        <input
          id="su-add-person"
          className="su-people-input"
          type="search"
          value={query}
          placeholder="Search assignable people…"
          onChange={(ev) => setQuery(ev.target.value)}
        />
        {searchError && <p className="su-people-err" role="alert">{searchError}</p>}
        {searching ? (
          <p className="su-people-note">Searching Jira…</p>
        ) : addable.length === 0 ? (
          <p className="su-people-note">
            {query.trim() ? "No matching people to add." : "Everyone assignable here is already on the route."}
          </p>
        ) : (
          <ul className="su-people-list su-people-add">
            {addable.slice(0, 8).map((person) => (
              <li key={person.id}>
                <span className="su-mini-badge" aria-hidden="true">{person.initials}</span>
                <span className="su-people-name" title={person.name}>{person.name}</span>
                <button
                  type="button"
                  className="su-btn su-btn-sm"
                  aria-label={`Add ${person.name}`}
                  disabled={saving}
                  onClick={() => onAdd(person)}
                >
                  Add
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
