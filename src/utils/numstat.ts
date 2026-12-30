// What `git diff --numstat -z` says of each file: its name, the name it had before (was) when it was
// moved or copied, and the lines added and removed, which git doesn't count in a binary file. A moved
// file has no name on its own line: the old and the new one follow it.
export type FileCount = { path: string; was?: string; added: number; removed: number; binary: boolean };
export function numstat(out: string): FileCount[] {
  const fields = out.split("\0"), counts: FileCount[] = [];
  for (let i = 0; i < fields.length; i++) {
    const m = fields[i].match(/^(\d+|-)\t(\d+|-)\t(.*)$/s);
    if (!m) continue;
    const was = m[3] ? undefined : fields[++i], path = m[3] || fields[++i];
    counts.push({ path, ...(was === undefined ? {} : { was }), added: Number(m[1]) || 0, removed: Number(m[2]) || 0, binary: m[1] === "-" });
  }
  return counts;
}
