// Standup board picker (Settings → Connectors, under Jira): chooses which Jira board Standup
// reads its active sprint and columns from.

import { useCallback, useEffect, useState } from "react";
import { api, errorText } from "../services/api.service.ts";
import type { CampState, StandupBoard, StandupSettings } from "../types/camp.ts";
import { Button, Select } from "../parts/parts.tsx";

export function JiraStandupBoard({ S, refresh }: { S: CampState; refresh: () => void }) {
  const savedId = S.settings?.standup?.boardId ?? null;
  const [boards, setBoards] = useState<StandupBoard[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [kept, setKept] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const r = await api<{ boards?: StandupBoard[] }>("/api/jira/boards");
      setBoards(Array.isArray(r?.boards) ? r.boards : []);
    } catch (e) {
      setBoards([]);
      setError(errorText(e));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError("");
    api<{ boards?: StandupBoard[] }>("/api/jira/boards").then(
      (r) => {
        if (!active) return;
        setBoards(Array.isArray(r?.boards) ? r.boards : []);
        setLoading(false);
      },
      (e) => {
        if (!active) return;
        setBoards([]);
        setError(errorText(e));
        setLoading(false);
      },
    );
    return () => { active = false; };
  }, []);

  async function pick(raw: string) {
    const boardId = raw ? Number(raw) : null;
    setSaving(true);
    setError("");
    setKept(false);
    try {
      await api<StandupSettings>("/api/jira/standup/settings", { boardId });
      setKept(true);
      refresh();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setSaving(false);
    }
  }

  const missing = savedId !== null && !boards.some((b) => b.id === savedId);

  return (
    <div className="jira-filter">
      <div className="section-label">Standup board</div>
      <div className="jira-filter-row">
        <Select
          aria-label="Standup board"
          value={savedId !== null ? String(savedId) : ""}
          disabled={loading || saving}
          onChange={(ev) => void pick(ev.target.value)}
        >
          <option value="">{loading ? "Loading boards…" : "No board picked"}</option>
          {missing && (
            <option value={String(savedId)}>
              {loading ? `Board #${savedId}` : `Board #${savedId} (not in list)`}
            </option>
          )}
          {boards.map((b) => (
            <option key={b.id} value={String(b.id)}>
              {b.name}{b.projectKey ? ` (${b.projectKey})` : ""}
            </option>
          ))}
        </Select>
        <Button small disabled={loading || saving} onClick={() => void load()}>
          {loading ? "Loading…" : "Reload boards"}
        </Button>
        {kept && !saving && !error && <span className="meta" role="status">Kept.</span>}
      </div>
      <div className="field-hint">The Jira board Standup reads its active sprint and columns from.</div>
      {error && <div className="form-error" role="alert">{error}</div>}
    </div>
  );
}
