// Every page of a list an MCP server gives in pages (its tools, resources or prompts), read to an
// end whatever the server does: one that never stops paging, hands back a page marker it has given
// before, or stops answering part way, is left with what it had sent by then, and `cut` says why.
// Only the first page's failure is the list's own.

export type Paged<T> = { items: T[]; cut?: string }; // cut: why there may be more than these, to go after "because"
const PAGES_MOST = 100; // pages asked for, however few things are on each

// most: the things kept. within: ms from the start after which no other page is asked for.
// fatal: a later page's failure that means the server is lost, or wants a sign-in: thrown on.
export async function pages<T>(
  next: (cursor?: string) => Promise<{ items: T[]; nextCursor?: string }>,
  o: { most: number; within: number; fatal?: (e: unknown) => boolean; now?: () => number },
): Promise<Paged<T>> {
  const now = o.now ?? (() => performance.now());
  const from = now();
  const first = await next();
  const items = [...first.items];
  const seen = new Set<string>();
  let cursor = first.nextCursor;
  const cut = (why: string): Paged<T> => ({ items: items.slice(0, o.most), cut: why });
  for (let asked = 1; cursor; asked++) {
    if (items.length > o.most) break;
    // (Another page was offered, not seen: it may be an empty one.)
    if (items.length === o.most) return cut(`it said there was more after the first ${o.most.toLocaleString("en-US")}, the most that are read`);
    if (seen.has(cursor)) return cut("it went round in a circle, handing back a page it had already given");
    if (asked >= PAGES_MOST) return cut(`it was still going after ${PAGES_MOST} pages`);
    if (now() - from > o.within) return cut("it was taking too long to send the rest");
    seen.add(cursor);
    try {
      const page = await next(cursor);
      const more = [...page.items]; // all of it or none: a page that isn't a list is one that failed
      for (const item of more) items.push(item);
      cursor = page.nextCursor;
    } catch (e) {
      if (o.fatal?.(e)) throw e;
      return cut("it didn't give the next page when asked");
    }
  }
  return items.length > o.most ? cut(`it has more than ${o.most.toLocaleString("en-US")}`) : { items };
}
