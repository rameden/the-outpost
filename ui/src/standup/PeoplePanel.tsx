// People & Team groups popover for the Standup view:
// create/rename/delete per-board groups (with one-click Engineers/QA/UX/Exec suggestions),
// configure "Keep last on shuffle" per group, assign each member to one group, reorder within
// groups (or reorder whole groups), hide/show people, and search Jira to add assignable teammates.

import { useEffect, useMemo, useState, type FormEvent } from "react";
import { errorText } from "../services/api.service.ts";
import { searchStandupPeople } from "../services/standup.service.ts";
import {
  SUGGESTED_STANDUP_GROUPS,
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
  type RouteGroupRun,
} from "./standup.ts";

export interface PeoplePanelProps {
  people: readonly StandupPerson[];
  hiddenIds: readonly string[];
  knownNames: ReadonlyMap<string, string>;
  groupsState: StandupGroupsState;
  saving: boolean;
  error: string | null;
  onMove: (index: number, delta: -1 | 1) => void;
  onMoveGroup: (groupId: string, delta: -1 | 1) => void;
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
  const namedRunIds = useMemo(
    () => runs.filter((r): r is RouteGroupRun & { id: string } => r.id !== null).map((r) => r.id),
    [runs],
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
    return (
      <li key={person.id}>
        <span className="su-people-id">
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
    <div className="popover su-people" role="dialog" aria-label="People on the route">
      <div className="su-people-head">
        <h3>People on the route</h3>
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
            {groupsState.groups.map((group) => {
              const count = visibleMemberCounts.get(group.id) ?? 0;
              const isRenaming = renamingId === group.id;
              return (
                <li key={group.id} className={cx("su-group-row", `su-g${group.color}`)}>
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
                      <span className="su-group-count" title={`${count} visible on route`}>{count}</span>
                      <span className="su-people-actions">
                        <button
                          type="button"
                          className="su-btn su-btn-sm su-group-pin"
                          aria-pressed={group.pinLast}
                          aria-label={`Keep ${group.name} last on shuffle`}
                          title="Keep last on shuffle"
                          onClick={() => onToggleGroupPinLast(group.id, !group.pinLast)}
                        >
                          <span className="su-pin-mark" aria-hidden="true">{group.pinLast ? "✓" : ""}</span>
                          Keep last
                        </button>
                        <button
                          type="button"
                          className="su-btn su-btn-sm"
                          aria-label={`Rename group ${group.name}`}
                          onClick={() => {
                            setGroupError(null);
                            setRenamingId(group.id);
                            setRenameText(group.name);
                          }}
                        >
                          Rename
                        </button>
                        <button
                          type="button"
                          className="su-btn su-btn-sm"
                          aria-label={`Delete group ${group.name}`}
                          onClick={() => {
                            setGroupError(null);
                            if (renamingId === group.id) setRenamingId(null);
                            onDeleteGroup(group.id);
                          }}
                        >
                          Delete
                        </button>
                      </span>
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
              const namedIdx = groupId !== null ? namedRunIds.indexOf(groupId) : -1;
              const groupClass = run.color !== null ? `su-g${run.color}` : "su-g-none";
              return (
                <div key={`${groupId ?? "ungrouped"}-${run.start}`} className={cx("su-people-group-block", groupClass)}>
                  <div className="su-people-group-head">
                    <span className="su-group-dot" aria-hidden="true" />
                    <span className="su-people-group-name">{run.name}</span>
                    {groupId !== null && namedRunIds.length > 1 && (
                      <span className="su-people-actions">
                        <button
                          type="button"
                          className="su-btn su-btn-sm"
                          aria-label={`Move group ${run.name} up`}
                          title="Move group up"
                          disabled={saving || namedIdx <= 0}
                          onClick={() => onMoveGroup(groupId, -1)}
                        >
                          ↑
                        </button>
                        <button
                          type="button"
                          className="su-btn su-btn-sm"
                          aria-label={`Move group ${run.name} down`}
                          title="Move group down"
                          disabled={saving || namedIdx >= namedRunIds.length - 1}
                          onClick={() => onMoveGroup(groupId, 1)}
                        >
                          ↓
                        </button>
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
