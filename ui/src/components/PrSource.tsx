// Where a rule from a PR study came from (prstudy.service.ts): the reviewers whose comments it was
// distilled from, and those pull requests, each a link to it on GitHub.
import type { KeptSource } from "../types/camp.ts";

export function PrSource({ source }: { source: KeptSource }) {
  return (
    <span className="pr-source">
      review comments by {source.reviewers.map((r, i) => <span key={r}>{i ? ", " : ""}@{r}</span>)} on{" "}
      {source.prs.map((n, i) => (
        <span key={n}>{i ? ", " : ""}<a href={`https://github.com/${source.repo}/pull/${n}`} target="_blank" rel="noreferrer" title={`${source.repo} #${n} on GitHub`}>#{n}</a></span>
      ))}
    </span>
  );
}
