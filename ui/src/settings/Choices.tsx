import { cx } from "../utils/format.ts";

// A group of choices, each with a line of explanation.
export function Choices<T extends string>({ name, value, options, onChange }: {
  name: string; value: T; options: { id: T; label: string; help: string; disabled?: string }[]; onChange: (v: T) => void;
}) {
  return (
    <div className="choices" role="radiogroup" aria-label={name}>
      {options.map((o) => (
        <label key={o.id} className={cx("choice", value === o.id && "on", o.disabled && "off")} title={o.disabled}>
          <input type="radio" name={name} checked={value === o.id} disabled={!!o.disabled} onChange={() => onChange(o.id)} />
          <span><b>{o.label}</b><span>{o.disabled ?? o.help}</span></span>
        </label>
      ))}
    </div>
  );
}
