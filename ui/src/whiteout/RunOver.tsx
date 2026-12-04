// The card over the slope when a run's over (caught), in either of Whiteout's games: the look's
// words for it, how the run went, "New best!" if it was, and a way to go again (its button, or
// Enter or Space: keys.ts). Its styles are whiteout.css's .whiteout-over.

export function RunOver({ heading, rows, record, onAgain }: { heading: string; rows: [label: string, value: string | number][]; record: boolean; onAgain: () => void }) {
  return (
    <section className="whiteout-over" role="dialog" aria-label="Run over">
      <h2>{heading}</h2>
      <dl>
        {rows.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}
      </dl>
      {record && <p className="whiteout-record">New best!</p>}
      <button type="button" onClick={onAgain}>Go again</button>
      <p>or press Enter</p>
    </section>
  );
}
