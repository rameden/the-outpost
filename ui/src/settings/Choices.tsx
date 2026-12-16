import { Toggle } from "../parts/parts.tsx";

// A group of choices, each a radio with a line of explanation under its name.
export function Choices<T extends string>({ name, value, options, onChange }: {
  name: string; value: T; options: { id: T; label: string; help: string; disabled?: string }[]; onChange: (v: T) => void;
}) {
  return (
    <div className="choices" role="radiogroup" aria-label={name}>
      {options.map((o) => (
        <Toggle key={o.id} kind="radio" className="choice" name={name} checked={value === o.id} disabled={!!o.disabled} title={o.disabled}
          onChange={() => onChange(o.id)}
          label={<span className="choice-text"><span className="choice-name">{o.label}</span><span className="pc-hint">{o.disabled ?? o.help}</span></span>} />
      ))}
    </div>
  );
}
