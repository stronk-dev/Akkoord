// Visible song units, independent of screen, notation and layout. Never
// transmit DOM keys: some are made from lyrics. Ranges are half-open.
export function ranges(rows: Iterable<number>): string {
  const values = [...new Set(rows)].sort((a,b) => a - b), out: string[] = [];
  for (let i=0; i<values.length;) {
    const first = values[i++];
    while (i < values.length && values[i] === values[i-1]+1) i++;
    out.push(first + '-' + (values[i-1]+1));
  }
  return out.join(',');
}

// Intersect with what the leader can actually mark. No bridged gaps when
// someone's part omits a run of rows or a clipped chord pair.
export function together(here: Iterable<number>, views: string[]): Set<number> {
  const shared = new Set(here);
  for (const view of views) {
    if (!view) return new Set();
    const seen = new Set<number>();
    for (const span of view.split(',')) {
      const [a,b] = span.split('-').map(Number);
      for (let i=a; i<b; i++) seen.add(i);
    }
    for (const i of shared) if (!seen.has(i)) shared.delete(i);
    if (!shared.size) break;
  }
  return shared;
}

export type Box = { left: number; top: number; right: number; bottom: number };

// One continuous outline, even if a run starts halfway down a column and
// ends near the top of the next. Cross only the gap between columns.
export function outline(rows: Box[]): string {
  const cols: Box[] = [];
  for (const r of [...rows].sort((a,b) => a.left - b.left)) {
    const prev = cols.at(-1);
    if (!prev || r.left >= prev.right) cols.push({ left:r.left, top:r.top, right:r.right, bottom:r.bottom });
    else {
      prev.right = Math.max(prev.right, r.right);
      prev.top = Math.min(prev.top, r.top);
      prev.bottom = Math.max(prev.bottom, r.bottom);
    }
  }
  if (!cols.length) return '';
  const point = (x:number,y:number) => Math.round(x) + ',' + Math.round(y);
  const top = cols.flatMap(c => [point(c.left-4,c.top), point(c.right+4,c.top)]);
  const bottom = cols.reverse().flatMap(c => [point(c.right+4,c.bottom), point(c.left-4,c.bottom)]);
  return 'M' + [...top, ...bottom].join(' L') + ' Z';
}
