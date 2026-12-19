// Which e2e scripts a change can affect: map.txt per file, narrowed for the
// shared files that map to ALL when the diff shows what really changed.
// Pure apart from the git/fs readers at the bottom; select.test.mjs covers it
// (run by go test ./test/e2e). See test/e2e/README.md, "Choosing by changes".
import { execFileSync } from 'node:child_process';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

// ---------------------------------------------------------------------------
// The change map (map.txt).
// ---------------------------------------------------------------------------
export function globRe(g) {
  let re = '';
  for (let i = 0; i < g.length; i++) {
    const ch = g[i];
    if (ch === '*' && g[i + 1] === '*') { i++; if (g[i + 1] === '/') { i++; re += '(?:.*/)?' } else re += '.*' }
    else if (ch === '*') re += '[^/]*';
    else if (ch === '?') re += '[^/]';
    else re += ch.replace(/[.+^${}()|[\]\\]/g, '\\$&');
  }
  return new RegExp('^' + re + '$');
}
export function parseMap(text) {
  return text.split('\n').map((l, i) => [l.replace(/#.*/, '').trim(), i + 1]).filter(([l]) => l)
    .map(([l, line]) => { const [glob, ...names] = l.split(/\s+/); return { glob, re: globRe(glob), names, line } });
}
export function readMap(file) { return parseMap(readFileSync(file, 'utf8')) }

/** The map's names for one file: { names: Set, all, unknown }. */
export function mapFile(f, map, scripts) {
  // Unit tests are never in the binary or the bundle, whatever broader glob matches them.
  if (/(_test\.go|\.test\.ts)$/.test(f)) return { names: new Set(), all: false, unknown: false };
  const hits = map.filter(m => m.re.test(f));
  if (!hits.length) return { names: new Set(), all: true, unknown: true };
  const names = new Set();
  let all = false;
  for (const h of hits) for (const n of h.names) {
    if (n === 'ALL') all = true;
    else if (n === 'NONE') { /* nothing */ }
    else if (n === 'SELF') { const s = f.match(/^test\/e2e\/([^/]+)\.mjs$/)?.[1]; if (s && scripts.includes(s)) names.add(s) }
    else names.add(n);
  }
  return { names, all, unknown: false };
}

/**
 * files → { scripts, why: [[file, names]], unknown: [file], all }.
 * opts.ctx (see workTree/atRef) lets the rules below narrow a shared file by
 * its diff; without it every file goes by map.txt alone.
 */
export function select(files, { map, scripts, ctx } = {}) {
  const picked = new Set(), why = [], unknown = [];
  let all = false;
  for (const f of files) {
    const r = ctx && refine(f, ctx, map, scripts);
    if (r) {
      if (r.all) { all = true; why.push([f, ['ALL (' + r.rule + ')']]); continue }
      r.names.forEach(n => picked.add(n));
      why.push([f, [...(r.names.size ? [...r.names] : ['none']), '(' + r.rule + ')']]);
      continue;
    }
    const m = mapFile(f, map, scripts);
    if (m.unknown) { unknown.push(f); all = true; why.push([f, ['ALL (not in map.txt)']]); continue }
    m.names.forEach(n => picked.add(n));
    if (m.all) all = true;
    why.push([f, m.all ? ['ALL', ...m.names] : m.names.size ? [...m.names] : ['none']]);
  }
  if (all) scripts.forEach(s => picked.add(s));
  if (picked.size) picked.add('band'); // the smoke set
  return { scripts: scripts.filter(s => picked.has(s)), why, unknown, all };
}

// ---------------------------------------------------------------------------
// Line diff (Myers): which old lines went, which new lines came.
// ---------------------------------------------------------------------------
const MAX_EDITS = 1500;
/** → { removed: Set<old line no>, added: Set<new line no> } (1-based), or null when too different. */
export function lineDiff(oldText, newText) {
  const a = oldText.split('\n'), b = newText.split('\n');
  let pre = 0;
  while (pre < a.length && pre < b.length && a[pre] === b[pre]) pre++;
  let suf = 0;
  while (suf < a.length - pre && suf < b.length - pre && a[a.length - 1 - suf] === b[b.length - 1 - suf]) suf++;
  const A = a.slice(pre, a.length - suf), B = b.slice(pre, b.length - suf), N = A.length, M = B.length;
  const removed = new Set(), added = new Set();
  if (!N || !M) {
    for (let i = 0; i < N; i++) removed.add(pre + i + 1);
    for (let j = 0; j < M; j++) added.add(pre + j + 1);
    return { removed, added };
  }
  const max = Math.min(N + M, MAX_EDITS), off = max + 1, trace = [];
  let v = new Int32Array(2 * max + 3), found = -1;
  for (let d = 0; d <= max && found < 0; d++) {
    trace.push(v.slice());
    for (let k = -d; k <= d; k += 2) {
      let x = k === -d || (k !== d && v[off + k - 1] < v[off + k + 1]) ? v[off + k + 1] : v[off + k - 1] + 1;
      let y = x - k;
      while (x < N && y < M && A[x] === B[y]) { x++; y++ }
      v[off + k] = x;
      if (x >= N && y >= M) { found = d; break }
    }
  }
  if (found < 0) return null;
  let x = N, y = M;
  for (let d = found; d > 0; d--) {
    const pv = trace[d], k = x - y;
    const down = k === -d || (k !== d && pv[off + k - 1] < pv[off + k + 1]);
    const pk = down ? k + 1 : k - 1, px = pv[off + pk], py = px - pk;
    while (x > px && y > py) { x--; y-- }
    if (down) { y--; added.add(pre + y + 1) } else { x--; removed.add(pre + x + 1) }
  }
  return { removed, added };
}

// ---------------------------------------------------------------------------
// The rules. Each returns null (map.txt decides), or { rule, all } or
// { rule, names: Set }. Any doubt returns ALL or null.
// ---------------------------------------------------------------------------
const RULES = [
  { re: /^test\/e2e\/runner\.mjs$/, fn: runnerRule },
  { re: /^web\/i18n\/nl\.json$/, fn: i18nRule },
  { re: /^internal\/db\/migrations\/\d+_[\w-]+\.sql$/, fn: migrationRule },
  { re: /^web\/app\.html$/, fn: cssRule },
  { re: /^web\/src\/app\/icons\.ts$/, fn: iconsRule },
];
function refine(f, ctx, map, scripts) {
  const rule = RULES.find(r => r.re.test(f));
  if (!rule) return null;
  return rule.fn(f, { ctx, users: (re, opts) => users(re, ctx, map, scripts, f, opts) });
}
const ALL = rule => ({ rule, all: true });
const blankOrComment = l => !l.trim() || l.trim().startsWith('//');

/** Script names for the source files whose text matches re (not the changed file itself). */
function users(re, ctx, map, scripts, self, { files = isSource, skipAll = false } = {}) {
  const names = new Set();
  let n = 0;
  for (const [path, text] of ctx.sources()) {
    if (path === self || !files(path) || !re.test(text)) continue;
    const m = mapFile(path, map, scripts);
    if (m.all && skipAll) continue;
    n++;
    if (m.all) return { all: true, n, names };
    m.names.forEach(s => names.add(s));
  }
  return { all: false, n, names };
}
export const isSource = p => /^(web\/src\/.*\.ts|web\/[^/]*\.html|(internal|cmd)\/.*\.go)$/.test(p) && !/(_test\.go|\.test\.ts)$|\/testdata\//.test(p);
const isTS = p => /^web\/src\/.*\.ts$/.test(p) && !p.endsWith('.test.ts');
const esc = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

function diffOf(f, ctx) {
  const o = ctx.oldText(f), n = ctx.newText(f);
  if (o == null || n == null) return null;
  const d = lineDiff(o, n);
  return d && { ...d, a: o.split('\n'), b: n.split('\n') };
}

// runner.mjs: adding (or changing) lines of the JOBS table runs those scripts.
const JOB_LINE = /^\s+(\w+):\s+\{\s*est:/;
function runnerRule(f, { ctx }) {
  const d = diffOf(f, ctx);
  if (!d) return null;
  const start = d.b.findIndex(l => /^const JOBS = \{/.test(l)), end = d.b.findIndex((l, i) => i > start && /^\};/.test(l));
  if (start < 0 || end < 0) return null;
  const jobs = new Set(d.b.slice(start, end).map(l => l.match(JOB_LINE)?.[1]).filter(Boolean));
  const names = new Set();
  for (const i of d.added) {
    const l = d.b[i - 1], m = l.match(JOB_LINE);
    if (m && i - 1 > start && i - 1 < end) names.add(m[1]);
    else if (!blankOrComment(l)) return null;
  }
  for (const i of d.removed) {
    const l = d.a[i - 1], m = l.match(JOB_LINE);
    if (m) { if (jobs.has(m[1])) names.add(m[1]) } // a removed job runs nothing
    else if (!blankOrComment(l)) return null;
  }
  return { rule: 'job list', names };
}

// nl.json: only added keys run i18n plus the scripts of the files that use them.
function i18nRule(f, { ctx, users }) {
  let o, n;
  try { o = JSON.parse(ctx.oldText(f) ?? ''); n = JSON.parse(ctx.newText(f) ?? '') } catch { return null }
  const flat = x => x && typeof x === 'object' && !Array.isArray(x) && Object.values(x).every(v => typeof v === 'string');
  if (!flat(o) || !flat(n)) return null;
  for (const k of Object.keys(o)) if (n[k] !== o[k]) return null; // changed or removed: map.txt
  const added = Object.keys(n).filter(k => !(k in o));
  const names = new Set(['i18n']);
  for (const k of added) {
    // The key as a string, or a prefix that code completes ('rail.' + view).
    const parts = k.split('.'), prefixes = parts.slice(1).map((_, i) => parts.slice(0, i + 1).join('.') + '.');
    const re = new RegExp(`['"\`]${esc(k)}['"\`]` + prefixes.map(p => `|['"\`]${esc(p)}['"\`]\\s*\\+|\`${esc(p)}\\$\\{`).join(''));
    const u = users(re);
    if (u.all) return ALL('added i18n key ' + k);
    u.names.forEach(s => names.add(s));
  }
  return { rule: 'added i18n keys', names };
}

// A new migration: the scripts of the Go files that use the tables it touches.
// Tables written or indexed; a table only read (FROM, JOIN) or referenced is unchanged.
const TABLE_RE = /\b(?:CREATE\s+(?:TEMP\s+|TEMPORARY\s+)?TABLE(?:\s+IF\s+NOT\s+EXISTS)?|ALTER\s+TABLE|DROP\s+TABLE(?:\s+IF\s+EXISTS)?|INSERT(?:\s+OR\s+\w+)?\s+INTO|REPLACE\s+INTO|UPDATE(?:\s+OR\s+\w+)?|DELETE\s+FROM|ON)\s+["`]?(\w+)/gi;
export function migrationTables(sql) {
  const s = sql.replace(/--.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '').replace(/'(?:[^']|'')*'/g, "''");
  const t = new Set();
  for (const m of s.matchAll(TABLE_RE)) if (!/^(CONFLICT|DELETE|UPDATE|INSERT|SELECT|NULL|ON|OF|SET)$/i.test(m[1])) t.add(m[1]);
  return t;
}
function migrationRule(f, { ctx, users }) {
  if (ctx.oldText(f) != null) return null; // an edited migration: map.txt (ALL)
  const sql = ctx.newText(f);
  if (sql == null) return null;
  const tables = migrationTables(sql);
  const statements = sql.replace(/--.*$/gm, '').split(';').map(x => x.trim()).filter(Boolean);
  if (statements.every(x => /^SELECT\b/i.test(x))) return { rule: 'migration without a change', names: new Set() };
  if (!tables.size) return ALL('migration without a table');
  const names = new Set();
  for (const t of tables) {
    const u = users(new RegExp(`\\b${esc(t)}\\b`), { files: p => /^internal\/(?!db\/).*\.go$/.test(p) && !p.endsWith('_test.go') });
    if (u.all) return ALL('new migration: table ' + t);
    u.names.forEach(s => names.add(s));
  }
  return { rule: 'new migration: ' + [...tables].join(' '), names };
}

// icons.ts: a new icon runs the scripts of the files that name it.
const ICON_LINE = /^\s+(\w+):\s*'[^']*',?\s*$/;
function iconsRule(f, { ctx, users }) {
  const d = diffOf(f, ctx);
  if (!d) return null;
  for (const i of d.removed) if (!blankOrComment(d.a[i - 1])) return null; // a changed icon: map.txt
  const names = new Set(), icons = [];
  for (const i of d.added) {
    const l = d.b[i - 1], m = l.match(ICON_LINE);
    if (m) icons.push(m[1]);
    else if (!blankOrComment(l)) return null;
  }
  for (const n of icons) {
    const u = users(new RegExp(`(['"\`])${esc(n)}\\1`));
    if (u.all) return ALL('new icon ' + n);
    u.names.forEach(s => names.add(s));
  }
  return { rule: 'new icons ' + icons.join(' '), names };
}

// app.html: a changed CSS rule runs the scripts of the files that use its
// rarest class or id; a changed markup line those of the rarest id on it or
// around it. The head, inline scripts, the shell around the views, :root,
// @font-face, @keyframes and element-only selectors still run everything.
/** The <style> blocks' rules: [{ sel, start, end, kids, at }] with 1-based lines. */
export function cssRules(html) {
  const blocks = [], top = [], code = new Set();
  for (const m of html.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/g)) {
    const from = m.index + m[0].indexOf('>') + 1;
    blocks.push([from, from + m[1].length]);
  }
  const lineAt = []; // char offset → line, computed incrementally
  let line = 1;
  for (let i = 0; i < html.length; i++) { lineAt[i] = line; if (html[i] === '\n') line++ }
  lineAt[html.length] = line;
  for (const [from, to] of blocks) {
    const stack = [{ kids: top }];
    let pre = '', preStart = -1;
    for (let i = from; i < to; i++) {
      const c = html[i];
      if (c === '/' && html[i + 1] === '*') { const e = html.indexOf('*/', i + 2); i = e < 0 ? to : e + 1; continue }
      if (!/\s/.test(c)) code.add(lineAt[i]);
      if (c === '"' || c === "'") { const e = html.indexOf(c, i + 1); if (preStart < 0) preStart = i; pre += html.slice(i, e + 1); i = e; continue }
      if (c === '{') {
        const node = { sel: pre.trim(), start: lineAt[preStart < 0 ? i : preStart], end: 0, kids: [] };
        node.at = node.sel.startsWith('@');
        stack[stack.length - 1].kids.push(node); stack.push(node); pre = ''; preStart = -1;
      } else if (c === '}') {
        const node = stack.pop();
        if (node.start) node.end = lineAt[i];
        if (!stack.length) return null; // unbalanced
        pre = ''; preStart = -1;
      } else if (c === ';' && stack.length === 1) { pre = ''; preStart = -1 } // @import …;
      else { if (preStart < 0 && !/\s/.test(c)) preStart = i; if (preStart >= 0) pre += c }
    }
    if (stack.length !== 1) return null;
  }
  return { rules: top, code, blocks: blocks.map(([a, b]) => [lineAt[a], lineAt[b]]) };
}
/** The class and id tokens a matching element must carry, per selector in a list. */
export function selectorTokens(sel) {
  const parts = [];
  let depth = 0, cur = '';
  for (const c of sel) { if (c === '(' || c === '[') depth++; if (c === ')' || c === ']') depth--; if (c === ',' && !depth) { parts.push(cur); cur = '' } else cur += c }
  parts.push(cur);
  return parts.map(p => {
    let s = p.replace(/\[[^\]]*\]/g, '');
    for (let prev; prev !== s;) { prev = s; s = s.replace(/:[\w-]+\([^()]*\)/g, '') } // :not(…), :is(…), :has(…): not required
    return [...s.matchAll(/[.#]-?[A-Za-z_][\w-]*/g)].map(m => m[0]);
  });
}
const CONTAINER = /^@(media|supports|container|layer)\b/;
/**
 * The ids that place a changed markup line (1-based) in the page: its own
 * when the line holds one element, then those of the elements around it by
 * indentation. null in the head or an inline script.
 */
export function markupIds(lines, ln) {
  const body = lines.findIndex(l => /<body\b/.test(l)) + 1;
  if (!body || ln <= body) return null;
  let script = false;
  for (let i = body; i < ln; i++) { if (/<script\b/.test(lines[i - 1])) script = true; if (/<\/script>/.test(lines[i - 1])) script = false }
  if (script || /<\/?script\b/.test(lines[ln - 1])) return null;
  const ids = l => [...l.matchAll(/\bid="([\w-]+)"/g)].map(m => m[1]);
  const indent = l => l.match(/^ */)[0].length;
  const own = (lines[ln - 1].match(/<[a-zA-Z]/g) || []).length <= 1 ? ids(lines[ln - 1]) : [];
  const around = [];
  let cur = lines[ln - 1].trim() ? indent(lines[ln - 1]) : Infinity;
  for (let i = ln - 1; i > body && cur > 0; i--) {
    const l = lines[i - 1];
    if (!l.trim() || indent(l) >= cur) continue;
    cur = indent(l);
    if (/^\s*<\//.test(l)) continue; // a closing tag: keep climbing
    around.push(...ids(l));
  }
  return [...own, ...around];
}
function cssRule(f, { ctx, users }) {
  const d = diffOf(f, ctx);
  if (!d) return null;
  const parsed = [cssRules(d.a.join('\n')), cssRules(d.b.join('\n'))];
  if (!parsed[0] || !parsed[1]) return null;
  // Groups of tokens: an affected element carries (or sits in) every token of
  // a group, so the rarest token's scripts cover it.
  const groups = new Map(); // label → tokens
  const leaves = nodes => nodes.flatMap(n => n.kids.length ? (n.at && CONTAINER.test(n.sel) ? leaves(n.kids) : [null]) : n.at ? [null] : [n]);
  const visit = (lines, text, { rules, blocks, code }) => {
    for (const ln of lines) {
      if (!blocks.some(([a, b]) => ln > a && ln < b)) {
        if (!text[ln - 1].trim()) continue;
        const ids = markupIds(text, ln);
        if (!ids?.length) return 'markup';
        groups.set('markup ' + ids.join(','), ids.map(i => '#' + i));
        continue;
      }
      const hit = [];
      const walk = nodes => {
        for (const n of nodes) {
          if (ln < n.start || ln > n.end) continue;
          if (n.at) {
            if (!CONTAINER.test(n.sel)) return hit.push(null);
            const inKid = n.kids.some(k => ln >= k.start && ln <= k.end);
            if (!inKid || ln === n.start || ln === n.end) hit.push(...leaves(n.kids));
            walk(n.kids);
          } else if (n.kids.length) hit.push(null); // nested CSS: not worth reading
          else hit.push(n);
        }
      };
      walk(rules);
      if (hit.includes(null)) return 'at-rule';
      if (!hit.length && code.has(ln)) return 'outside a rule';
      for (const n of hit) selectorTokens(n.sel).forEach((t, i) => groups.set(n.sel + '#' + i, t));
    }
  };
  const bad = visit(d.removed, d.a, parsed[0]) || visit(d.added, d.b, parsed[1]);
  if (bad) return ALL('app.html ' + bad);
  // A view (<div class="view" id="vSongs">) shows only on its own page: the
  // shell that switches views (main.ts) does not widen what is inside it.
  const views = new Set([...d.b.join('\n').matchAll(/<\w+ class="view" id="([\w-]+)"/g)].map(m => '#' + m[1]));
  const cache = new Map();
  // Classes and ids are strings in the sources: the token inside quotes on one line.
  const inTS = t => cache.get(t) ?? cache.set(t, users(new RegExp(`['"\`][^'"\`\\n]*(?<![\\w-])${esc(t.slice(1))}(?![\\w-])[^'"\`\\n]*['"\`]`), { files: isTS, skipAll: views.has(t) })).get(t);
  const rarest = (ts, fn) => ts.map(fn).filter(u => u && !u.all && u.names.size).sort((x, y) => x.names.size - y.names.size)[0] ?? null;
  // An id in the markup, or a class only the markup carries: the elements
  // that carry it, placed by markupIds (a class a source names may be built
  // elsewhere too).
  const inMarkup = t => {
    if (t[0] === '.' && inTS(t).n) return null;
    const re = t[0] === '#' ? new RegExp(`\\bid="${esc(t.slice(1))}"`) : new RegExp(`\\bclass="[^"]*(?<![\\w-])${esc(t.slice(1))}(?![\\w-])[^"]*"`);
    const lines = d.b.map((l, i) => re.test(l) ? i + 1 : 0).filter(Boolean);
    if (!lines.length) return null;
    const names = new Set();
    for (const ln of lines) {
      const u = rarest((markupIds(d.b, ln) ?? []).map(x => '#' + x).filter(x => x !== t), inTS);
      if (!u) return null;
      u.names.forEach(n => names.add(n));
    }
    return { all: false, names };
  };
  const names = new Set();
  for (const [label, tokens] of groups) {
    const best = rarest([...tokens.map(inTS), ...tokens.map(inMarkup)], u => u);
    if (!best) return ALL((label.startsWith('markup') ? '' : 'CSS ') + label.replace(/#\d+$/, '') + (tokens.length ? '' : ' (no class or id)'));
    best.names.forEach(s => names.add(s));
  }
  return { rule: 'app.html ' + [...groups.keys()].map(k => k.replace(/#\d+$/, '')).filter((k, i, a) => a.indexOf(k) === i).join(' | ').slice(0, 80), names };
}

// ---------------------------------------------------------------------------
// Readers: the working tree against a base, or a committed ref.
// ---------------------------------------------------------------------------
const git = (args, opts = {}) => execFileSync('git', args, { encoding: 'utf8', maxBuffer: 1 << 28, ...opts });
const gitShow = (ref, f) => { try { return git(['show', `${ref}:${f}`], { stdio: ['ignore', 'pipe', 'ignore'] }) } catch { return null } };
const SOURCE_DIRS = ['web', 'internal', 'cmd'];

/** Changed files between base's merge base and head (a ref, or the working tree when head is empty). */
export function changedFiles(base, head = '') {
  const lines = a => git(a).split('\n').filter(Boolean);
  const mb = lines(['merge-base', base, head || 'HEAD'])[0];
  if (head) return { mb, files: lines(['diff', '--name-only', mb, head]).sort() };
  return { mb, files: [...new Set([...lines(['diff', '--name-only', mb]), ...lines(['ls-files', '--others', '--exclude-standard'])])].sort() };
}
function memo(fn) { let v; return () => v ??= fn() }
export function workTree(root, mb) {
  return {
    oldText: f => gitShow(mb, f),
    newText: f => { try { return readFileSync(join(root, f), 'utf8') } catch { return null } },
    sources: memo(() => {
      const out = [];
      const walk = dir => {
        let ents; try { ents = readdirSync(join(root, dir)) } catch { return }
        for (const e of ents) {
          const p = dir + '/' + e;
          if (e === 'node_modules' || e === 'dist' || e.startsWith('.')) continue;
          const st = statSync(join(root, p));
          if (st.isDirectory()) { if (dir !== 'web' || e === 'src') walk(p) } // web: only src and the html pages
          else if (isSource(p)) out.push([p, readFileSync(join(root, p), 'utf8')]);
        }
      };
      for (const d of ['web', 'internal', 'cmd']) walk(d);
      return out;
    }),
  };
}
export function atRef(mb, head) {
  return {
    oldText: f => gitShow(mb, f),
    newText: f => gitShow(head, f),
    sources: memo(() => {
      const paths = git(['ls-tree', '-r', '--name-only', head, '--', ...SOURCE_DIRS]).split('\n').filter(isSource);
      const out = execFileSync('git', ['cat-file', '--batch'], { input: paths.map(p => `${head}:${p}`).join('\n') + '\n', maxBuffer: 1 << 28 });
      const res = [];
      let at = 0;
      for (const p of paths) {
        const nl = out.indexOf(10, at), hdr = out.subarray(at, nl).toString(), size = +hdr.split(' ')[2];
        res.push([p, out.subarray(nl + 1, nl + 1 + size).toString('utf8')]);
        at = nl + 1 + size + 1;
      }
      return res;
    }),
  };
}
/** The job names in a runner.mjs text. */
export function jobNames(runnerText) {
  const s = runnerText.slice(runnerText.indexOf('const JOBS = {'));
  return [...s.slice(0, s.search(/^\};/m)).matchAll(/^\s+(\w+):\s+\{\s*est:/gm)].map(m => m[1]);
}
