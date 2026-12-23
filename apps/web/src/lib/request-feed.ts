export type Source = { id: string; name: string; origin?: string };
export type Entry = { id: string; created_at: string };
export type Batch<T> = { items: (T & { source: string })[]; more: boolean };
export type Located<T> = T & { source: Source };

// Office supplies the global order. Keep partially consumed pages across search steps.
export function requestFeed<T extends Entry>(
  sources: Source[],
  fetchPage: (offset: number) => Promise<Batch<T>>,
  matches: (row: Located<T>) => boolean,
  signal: AbortSignal,
) {
  const labels = new Map(sources.map((s) => [s.id, s]));
  const seen = new Set<string>();
  const pending: Located<T>[] = [];
  let offset = 0,
    more = true;
  return async function next() {
    for (let i = 0; i < 6 && more && pending.length < 50; i++) {
      signal.throwIfAborted();
      const page = await fetchPage(offset);
      signal.throwIfAborted();
      for (const item of page.items) {
        const key = item.source + "/" + item.id;
        if (seen.has(key)) continue;
        seen.add(key);
        const row = {
          ...item,
          source: labels.get(item.source) ?? {
            id: item.source,
            name: item.source,
          },
        };
        if (matches(row)) pending.push(row);
      }
      offset += page.items.length;
      more = page.more && page.items.length > 0;
    }
    const items = pending.splice(0, 50);
    return { items, more: more || pending.length > 0 };
  };
}
