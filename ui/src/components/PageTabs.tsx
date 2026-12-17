// The tabs along the top of a page of its own (Memory, Activity): the catalog's Tabs, a tab list
// you move along with the arrow keys, one tab in the tab order at a time. The page shows the panel.
// A count on a tab is what waits on you there.

import { Tabs } from "../parts/parts.tsx";

export type PageTab<T extends string> = { id: T; label: string; count?: number; title?: string };

export function PageTabs<T extends string>({ label, tabs, value, onChange }: { label: string; tabs: PageTab<T>[]; value: T; onChange: (id: T) => void }) {
  return (
    <Tabs label={label} value={value} onChange={(id) => onChange(id as T)}
      tabs={tabs.map((t) => ({ id: t.id, label: t.title ? <span title={t.title}>{t.label}</span> : t.label, count: t.count || undefined, needs: true }))} />
  );
}
