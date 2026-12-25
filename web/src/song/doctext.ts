// The text of a Word (.docx) or OpenDocument (.odt) file, for the importer
// (M48). Pure: the caller unzips and hands over the one XML entry that holds
// the body. Paragraphs become lines; runs join; tabs and repeated spaces stay,
// so chords typed over lyrics in a monospaced font keep their columns. Only
// text: no styles, images, comments, headers or footers.

/** The zip entry that holds the document body, by file name; null for another format. */
export function docEntry(name: string): string | null {
  if (/\.docx$/i.test(name)) return 'word/document.xml';
  if (/\.odt$/i.test(name)) return 'content.xml';
  return null;
}

/** Which format a file name is, for the importer's row ("Word", "ODT"). */
export const docFormat = (name: string) => /\.odt$/i.test(name) ? 'ODT' : 'Word';

const ENT: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
function unescape(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e: string) => {
    if (e[0] === '#') { const n = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10); return n > 0 && n < 0x110000 ? String.fromCodePoint(n) : '' }
    return ENT[e.toLowerCase()] ?? m;
  });
}

/** Tags and text of an XML document, in order (no DTD, no entities beyond the five). */
function* tokens(xml: string): Generator<{ tag?: string; close?: boolean; empty?: boolean; attrs?: string; text?: string }> {
  const re = /<(\/?)([A-Za-z_][\w.:-]*)([^>]*?)(\/?)>|<!\[CDATA\[([\s\S]*?)\]\]>|<!--[\s\S]*?-->|<\?[\s\S]*?\?>|<!DOCTYPE[^>]*>|([^<]+)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(xml))) {
    if (m[2]) yield { tag: m[2], close: m[1] === '/', empty: m[4] === '/', attrs: m[3] };
    else if (m[5] !== undefined) yield { text: m[5] };
    else if (m[6] !== undefined) yield { text: unescape(m[6]) };
  }
}
const attr = (attrs: string | undefined, name: string) => new RegExp(`\\b${name.replace(':', '\\:')}\\s*=\\s*"([^"]*)"`).exec(attrs ?? '')?.[1];

/** Expand tabs to the next multiple of 8, as a monospaced editor would. */
function expand(line: string): string {
  let out = '';
  for (const ch of line) out += ch === '\t' ? ' '.repeat(8 - (out.length % 8)) : ch;
  return out.replace(/\s+$/, '');
}

/** word/document.xml → text: w:p paragraphs, w:t text, w:tab, w:br/w:cr breaks. */
export function docxText(xml: string): string {
  const lines: string[] = [];
  let cur = '', inText = false, depthDel = 0;
  for (const t of tokens(xml)) {
    if (t.tag) {
      const n = t.tag;
      if (n === 'w:del' || n === 'w:instrText' || n === 'w:delText') { if (!t.empty) depthDel += t.close ? -1 : 1; continue } // tracked deletions and field codes are not text
      if (n === 'w:t') { inText = !t.close && !t.empty; continue }
      if (t.close) { if (n === 'w:p') { lines.push(cur); cur = '' } continue }
      if (depthDel > 0) continue;
      if (n === 'w:tab') cur += '\t';
      else if (n === 'w:br' || n === 'w:cr') { if (attr(t.attrs, 'w:type') !== 'page') { lines.push(cur); cur = '' } }
      else if (n === 'w:p' && t.empty) lines.push('');
      continue;
    }
    if (inText && depthDel <= 0 && t.text) cur += t.text;
  }
  if (cur) lines.push(cur);
  return tidy(lines);
}

/** content.xml → text: text:p and text:h paragraphs, text:s spaces, text:tab, text:line-break. */
export function odtText(xml: string): string {
  const lines: string[] = [];
  let cur = '', depth = 0, inBody = false, skip = 0;
  for (const t of tokens(xml)) {
    if (t.tag) {
      const n = t.tag;
      if (n === 'office:text') { inBody = !t.close && !t.empty; continue }
      if (!inBody) continue;
      // Notes, annotations and tracked changes are not the song.
      if (n === 'text:note' || n === 'office:annotation' || n === 'text:tracked-changes') { if (!t.empty) skip += t.close ? -1 : 1; continue }
      if (skip > 0) continue;
      if (n === 'text:p' || n === 'text:h') {
        if (t.empty) { lines.push(''); continue }
        if (t.close) { depth--; if (!depth) { lines.push(cur); cur = '' } } else depth++;
        continue;
      }
      if (t.close) continue;
      if (n === 'text:s') cur += ' '.repeat(Math.min(200, Math.max(1, +(attr(t.attrs, 'text:c') ?? 1) || 1)));
      else if (n === 'text:tab') cur += '\t';
      else if (n === 'text:line-break') { lines.push(cur); cur = '' }
      continue;
    }
    if (inBody && depth > 0 && skip <= 0 && t.text) cur += t.text.replace(/\s+/g, ' '); // ODF collapses white space; text:s carries the rest
  }
  return tidy(lines);
}

function tidy(lines: string[]): string {
  const out = lines.map(l => expand(l.replace(/\u00a0/g, ' ').replace(/[\u200b\ufeff]/g, '')));
  while (out.length && !out[0].trim()) out.shift();
  while (out.length && !out[out.length - 1].trim()) out.pop();
  return out.join('\n').replace(/\n{3,}/g, '\n\n') + (out.length ? '\n' : '');
}

/**
 * A document's first lines as the song's head: a typed sheet starts with its
 * title, often the artist under it. Only when the text has no metadata of its
 * own, and only plain short lines (never chords, a [Section] or a lyric that
 * runs on without a break after it).
 */
export function withHead(text: string, isChordLine: (l: string) => boolean): string {
  if (/^\s*(?:title|titel)\s*:/im.test(text) || /^\s*\{\s*(?:t|title)\s*:/im.test(text)) return text;
  const lines = text.split('\n');
  let i = 0;
  while (i < lines.length && !lines[i].trim()) i++;
  const plain = (l: string | undefined) => !!l && !!l.trim() && l.trim().length <= 80 && !isChordLine(l) && !/^\s*\[[^\]]+\]\s*$/.test(l) && !/^\s*[\w ]{1,20}:\s*$/.test(l);
  const t = lines[i];
  if (!plain(t)) return text;
  const a = lines[i + 1], after = lines[i + 2];
  const meta = (l: string | undefined) => !!l && /^\s*\p{L}[\p{L} ]{0,20}:\s*\S/u.test(l); // "Toonsoort: G  Tempo: 96"
  const breakAfter = (l: string | undefined) => l === undefined || !l.trim() || /^\s*\[[^\]]+\]\s*$/.test(l) || isChordLine(l) || meta(l);
  // The title must stand apart: a blank line, a section or chords after it (or after the artist).
  if (plain(a) && !meta(a) && a.trim().length <= 60 && breakAfter(after)) return `Title: ${t.trim()}\nArtist: ${a.trim()}\n\n${lines.slice(i + 2).join('\n').replace(/^\n+/, '')}`;
  if (breakAfter(a)) return `Title: ${t.trim()}\n\n${lines.slice(i + 1).join('\n').replace(/^\n+/, '')}`;
  return text;
}
