// Bound independent reads so a large library leaves room for interactive work.
// Preserve input order. An obsolete view never receives partial results.
export async function batch<T, U>(rows: readonly T[], read: (item: T) => Promise<U>, current: () => boolean, width = 4): Promise<U[] | null> {
  const out: U[] = [];
  let next = 0;
  async function worker() {
    while (next < rows.length && current()) {
      const i = next++;
      out[i] = await read(rows[i]);
    }
  }
  await Promise.all(Array.from({ length: Math.min(width, rows.length) }, worker));
  return current() && next === rows.length ? out : null;
}
