// What a person receives outside the app (O08): the link preview a chat
// app's crawler builds, the line a share sheet or the clipboard receives,
// a calendar entry, a mail, and a public page fetched without JavaScript.
// Pure helpers (no browser): buiten.mjs uses them, and every build that
// names something outside the app adds its case there with these.
// Unit tests: buiten.test.mjs (go test ./test/e2e/ runs them).

// The User-Agents the crawlers send when someone pastes a link. Instagram
// (like Facebook and Messenger) previews with facebookexternalhit; Signal
// fetches previews itself and presents itself as WhatsApp.
export const CRAWLERS = {
  whatsapp: 'WhatsApp/2.23.20.0 A',
  instagram: 'facebookexternalhit/1.1 (+http://www.facebook.com/externalhit_uatext.php)',
  telegram: 'TelegramBot (like TwitterBot)',
  signal: 'WhatsApp/2',
};

// In-app browsers: a link tapped inside Instagram on an iPhone, and inside
// WhatsApp or Facebook on Android (a WebView, marked "; wv").
export const IN_APP = {
  'instagram-ios': 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Instagram 330.0.0.40.92 (iPhone14,5; iOS 17_5; nl_NL; nl; scale=3.00; 1170x2532; 604392030)',
  'android-webview': 'Mozilla/5.0 (Linux; Android 14; Pixel 7 Build/AP2A.240705.005; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/126.0.6478.71 Mobile Safari/537.36 [FB_IAB/FB4A;FBAV/470.0.0.43.108;]',
};

// The limits a preview image must meet to show as a card in every app above.
export const IMAGE = { minWidth: 600, minHeight: 315, maxBytes: 600 * 1024 };

/** Fetch as a crawler or a signed-out reader: no cookies, no JavaScript,
 * redirects not followed. → {status, type, location, text, bytes} */
export async function fetchAs(base, path, ua, headers = {}) {
  const r = await fetch(new URL(path, base), { headers: { 'User-Agent': ua, ...headers }, redirect: 'manual' });
  const bytes = Buffer.from(await r.arrayBuffer());
  return { status: r.status, type: r.headers.get('content-type') || '', location: r.headers.get('location') || '', headers: r.headers, bytes, text: bytes.toString('utf8') };
}

const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
const decode = s => s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e) => e[0] === '#' ? String.fromCodePoint(e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : +e.slice(1)) : ENT[e.toLowerCase()] ?? m);

/** The <meta> tags of a page by property or name (the first of each), and the <title>. */
export function metaTags(html) {
  const out = {};
  for (const [tag] of html.matchAll(/<meta\b[^>]*>/gi)) {
    const attr = k => { const m = tag.match(new RegExp(`\\b${k}\\s*=\\s*("([^"]*)"|'([^']*)')`, 'i')); return m ? decode(m[2] ?? m[3]) : undefined };
    const key = attr('property') || attr('name');
    if (key && !(key in out)) out[key] = attr('content') ?? '';
  }
  const t = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  if (t) out.title = decode(t[1].trim());
  return out;
}

/** The text a reader (or a crawler) sees: no script, style or tags. */
export function visibleText(html) {
  return decode(html.replace(/<(script|style|template)\b[\s\S]*?<\/\1>/gi, ' ').replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();
}

/** The type and size of a PNG, JPEG, GIF or WebP from its bytes. */
export function imageInfo(b) {
  if (b.length > 24 && b.readUInt32BE(0) === 0x89504e47) return { type: 'png', width: b.readUInt32BE(16), height: b.readUInt32BE(20) };
  if (b.length > 10 && b.toString('latin1', 0, 6).match(/^GIF8[79]a$/)) return { type: 'gif', width: b.readUInt16LE(6), height: b.readUInt16LE(8) };
  if (b.length > 30 && b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WEBP') return { type: 'webp' };
  if (b.length > 4 && b[0] === 0xff && b[1] === 0xd8) {
    for (let i = 2; i + 9 < b.length;) {
      if (b[i] !== 0xff) { i++; continue }
      const marker = b[i + 1];
      if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) { i += 2; continue }
      const len = b.readUInt16BE(i + 2);
      // Start of frame (baseline, progressive, …), not DHT, JPG or DAC.
      if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) return { type: 'jpeg', width: b.readUInt16BE(i + 7), height: b.readUInt16BE(i + 5) };
      i += 2 + len;
    }
    return { type: 'jpeg' };
  }
  return { type: '' };
}

/** What a chat app would miss in the preview of a page: the title, the
 * description, an absolute image on this server that is a PNG or JPEG of at
 * least 600×315 and under 600 KB, and a twitter:card. Fetches the image
 * itself as the crawler would. → a list of problems (empty: a full card). */
export async function previewProblems(base, html, ua = CRAWLERS.whatsapp) {
  const m = metaTags(html), out = [];
  if (!m['og:title']?.trim()) out.push('no og:title');
  if (!m['og:description']?.trim()) out.push('no og:description');
  if (!m['twitter:card']) out.push('no twitter:card');
  const src = m['og:image'];
  if (!src) return [...out, 'no og:image'];
  let url;
  try { url = new URL(src) } catch { return [...out, 'og:image is not absolute: ' + src] }
  if (url.origin !== new URL(base).origin) out.push('og:image on another host: ' + src);
  const r = await fetchAs(base, url.pathname + url.search, ua);
  if (r.status !== 200) return [...out, `og:image answers ${r.status}`];
  const info = imageInfo(r.bytes);
  if (!['png', 'jpeg'].includes(info.type)) out.push(`og:image is ${info.type || 'not an image'} (${r.type})`);
  if (!(info.width >= IMAGE.minWidth && info.height >= IMAGE.minHeight)) out.push(`og:image is ${info.width}×${info.height}, under ${IMAGE.minWidth}×${IMAGE.minHeight}`);
  if (r.bytes.length >= IMAGE.maxBytes) out.push(`og:image is ${Math.round(r.bytes.length / 1024)} KB`);
  return out;
}

/** The private words that appear in a text: lyric markers (rule 1), member
 * names, notes. Case-insensitive, whole words. */
export function leaks(text, words) {
  return words.filter(w => new RegExp(`(^|[^\\p{L}])${w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}($|[^\\p{L}])`, 'iu').test(text));
}

/** The meta tags and the visible text together: everything a preview can show. */
export const previewText = html => Object.values(metaTags(html)).join(' ') + ' ' + visibleText(html);

// ---------- iCalendar (RFC 5545) ----------

/** Unfold the lines of an .ics file. */
export const icsLines = raw => raw.replace(/\r\n[ \t]/g, '').split('\r\n').filter(l => l !== '');

function icsProp(line) {
  // NAME;PARAM=V;PARAM="V:x":value  (a colon inside a quoted parameter is not the separator)
  let i = 0, q = false;
  for (; i < line.length; i++) { const c = line[i]; if (c === '"') q = !q; else if (c === ':' && !q) break }
  const [name, ...ps] = line.slice(0, i).split(';');
  const params = {};
  for (const p of ps) { const j = p.indexOf('='); params[p.slice(0, j).toUpperCase()] = p.slice(j + 1).replace(/^"|"$/g, '') }
  return { name: name.toUpperCase(), params, value: line.slice(i + 1) };
}

/** The components of a calendar: [{type, props: {NAME: {params, value}}}]. */
export function parseIcs(raw) {
  const stack = [], all = [];
  for (const l of icsLines(raw)) {
    const p = icsProp(l);
    if (p.name === 'BEGIN') { const c = { type: p.value.toUpperCase(), props: {} }; stack.push(c); all.push(c) }
    else if (p.name === 'END') stack.pop();
    else if (stack.length && !(p.name in stack.at(-1).props)) stack.at(-1).props[p.name] = p;
  }
  return all;
}

const unescapeText = v => v.replace(/\\n/gi, '\n').replace(/\\([,;\\])/g, '$1');
/** A TEXT value as a calendar shows it. */
export const icsText = p => p ? unescapeText(p.value) : '';

/** RFC 5545 problems a strict calendar (Outlook, Google import) may refuse:
 * CRLF line ends, lines of at most 75 octets, balanced BEGIN/END, VERSION
 * and PRODID, and per VEVENT one UID, DTSTAMP and DTSTART, not both DTEND
 * and DURATION, and a VTIMEZONE for every TZID used. */
export function icsLint(raw) {
  const out = [];
  if (!raw.startsWith('BEGIN:VCALENDAR\r\n')) out.push('does not start with BEGIN:VCALENDAR and CRLF');
  if (/[^\r]\n/.test(raw)) out.push('a line ends without CR');
  if (!raw.endsWith('END:VCALENDAR\r\n')) out.push('does not end with END:VCALENDAR and CRLF');
  raw.split('\r\n').forEach((l, i) => { if (Buffer.byteLength(l) > 75) out.push(`line ${i + 1} is ${Buffer.byteLength(l)} octets`) });
  const depth = [];
  for (const l of icsLines(raw)) {
    const p = icsProp(l);
    if (p.name === 'BEGIN') depth.push(p.value);
    else if (p.name === 'END' && depth.pop() !== p.value) out.push('END:' + p.value + ' does not close its BEGIN');
  }
  if (depth.length) out.push('unclosed ' + depth.join(', '));
  const comps = parseIcs(raw), cal = comps.find(c => c.type === 'VCALENDAR');
  if (cal?.props.VERSION?.value !== '2.0') out.push('no VERSION:2.0');
  if (!cal?.props.PRODID) out.push('no PRODID');
  const zones = new Set(comps.filter(c => c.type === 'VTIMEZONE').map(c => c.props.TZID?.value));
  for (const e of comps.filter(c => c.type === 'VEVENT')) {
    const id = e.props.UID?.value || '(no UID)';
    for (const k of ['UID', 'DTSTAMP', 'DTSTART']) if (!e.props[k]) out.push(`${id}: no ${k}`);
    if (e.props.DTEND && e.props.DURATION) out.push(`${id}: both DTEND and DURATION`);
    for (const p of Object.values(e.props)) if (p.params.TZID && !zones.has(p.params.TZID)) out.push(`${id}: ${p.name} TZID=${p.params.TZID} without a VTIMEZONE`);
  }
  return out;
}

/** The events of a calendar. */
export const icsEvents = raw => parseIcs(raw).filter(c => c.type === 'VEVENT');

/** What a calendar entry needs so the person knows when and where without
 * opening the app: SUMMARY, DTSTART and DTEND in a named time zone (a
 * floating time shifts on a phone in another zone), LOCATION and a URL
 * back to the page. → problems */
export function icsEntryProblems(ev, { place, url } = {}) {
  const p = ev.props, out = [];
  if (!p.SUMMARY?.value) out.push('no SUMMARY');
  for (const k of ['DTSTART', 'DTEND']) {
    if (!p[k]) out.push(`no ${k}` + (k === 'DTEND' && p.DURATION ? ' (only DURATION)' : ''));
    else if (p[k].params.VALUE !== 'DATE' && !p[k].params.TZID && !p[k].value.endsWith('Z')) out.push(`${k} ${p[k].value} has no TZID (floating time)`);
  }
  if (!p.LOCATION?.value) out.push('no LOCATION');
  else if (place && !icsText(p.LOCATION).includes(place)) out.push(`LOCATION is ${icsText(p.LOCATION)}, not ${place}`);
  if (!p.URL?.value) out.push('no URL');
  else if (url && !p.URL.value.startsWith(url)) out.push(`URL is ${p.URL.value}, not ${url}`);
  return out;
}

// ---------- mail (DESIGN §10.15) ----------

/** The headers a mail client needs to offer Afmelden at the top (RFC 2369,
 * RFC 8058), a subject and a text part with a link to this server. Combine
 * with eml.mjs brandProblems for the HTML part. → problems */
export function mailHeaderProblems(m, base) {
  const out = [], lu = m.hdr('List-Unsubscribe');
  if (!m.subject) out.push('no Subject');
  if (!/^<https?:\/\/[^>]+>$/.test(lu)) out.push('List-Unsubscribe is not one <URL>: ' + lu);
  else if (!lu.slice(1, -1).startsWith(base + '/')) out.push('List-Unsubscribe on another host: ' + lu);
  if (m.hdr('List-Unsubscribe-Post') !== 'List-Unsubscribe=One-Click') out.push('no List-Unsubscribe-Post: List-Unsubscribe=One-Click');
  if (!m.text.trim()) out.push('no text part');
  if (!m.text.includes(base + '/')) out.push('no link to this server in the text part');
  return out;
}

/** The links to this server in a mail's text part. */
export const mailLinks = (m, base) => [...m.text.matchAll(/https?:\/\/[^\s<>"]+/g)].map(x => x[0]).filter(u => u.startsWith(base + '/'));

// ---------- share lines ----------

/** A script for Page.addScriptToEvaluateOnNewDocument that keeps what the
 * page hands the OS share sheet or the clipboard in window.__shared, as
 * {share: {title, text, url}} or {copied: text}, and opens no sheet. */
export const SHARE_CAPTURE = `window.__shared=[];
  Object.defineProperty(navigator,'share',{configurable:true,value:async d=>{window.__shared.push({share:{title:d?.title??'',text:d?.text??'',url:d?.url??''}})}});
  Object.defineProperty(navigator,'canShare',{configurable:true,value:()=>true});
  try{const c=navigator.clipboard;if(c)Object.defineProperty(c,'writeText',{configurable:true,value:async t=>{window.__shared.push({copied:String(t)})}})}catch(e){}`;

/** The one line a share produces: text and URL joined as the receiving app shows them. */
export const shareLine = s => s.share ? [s.share.title, s.share.text, s.share.url].filter(Boolean).join(' ') : s.copied ?? '';

/** What a share line for a date must carry so the group app reader knows
 * without opening anything: the day in the reader's locale (weekday and
 * day of the month, never an ISO date), the time, the place and a link to
 * the page on this server. day 'YYYY-MM-DD', time 'HH:MM'. → problems */
export function shareLineProblems(line, { locale = 'nl', day, time, place, base, path } = {}) {
  const out = [], plain = line.toLowerCase().replace(/\./g, '');
  if (/\b\d{4}-\d{2}-\d{2}\b/.test(line)) out.push('an ISO date');
  if (day) {
    const d = new Date(day + 'T12:00:00');
    const wd = new Intl.DateTimeFormat(locale, { weekday: 'short' }).format(d).toLowerCase().replace(/\./g, '');
    const long = new Intl.DateTimeFormat(locale, { weekday: 'long' }).format(d).toLowerCase();
    if (!plain.includes(wd) && !plain.includes(long)) out.push(`no weekday (${wd}) in ${locale}`);
    if (!new RegExp(`(^|\\D)${d.getDate()}(\\D|$)`).test(line)) out.push(`no day of the month (${d.getDate()})`);
  }
  if (time) {
    const [h, mi] = time.split(':').map(Number);
    const local = new Intl.DateTimeFormat(locale, { hour: 'numeric', minute: '2-digit' }).format(new Date(2000, 0, 1, h, mi));
    if (!line.includes(time) && !line.includes(local)) out.push(`no time (${local})`);
  }
  if (place && !line.includes(place)) out.push(`no place (${place})`);
  const url = (line.match(/https?:\/\/\S+/) || [])[0];
  if (!url) out.push('no link');
  else if (base && !url.startsWith(base + '/')) out.push('a link to another host: ' + url);
  else if (path && !new URL(url).pathname.endsWith(path)) out.push(`the link opens ${new URL(url).pathname}, not ${path}`);
  return out;
}

// ---------- known gaps ----------

const open = [];
/** A check whose failure is a known gap, owned by the item that closes it.
 * Red as GAP (the run stays green) while it fails; once it passes it FAILs
 * until the closing build turns it into check(). BUITEN_STRICT=1 makes every
 * open gap a FAIL. Returns ok. */
export function gap(check, ok, msg, owner, extra) {
  if (ok) check(false, `gap closed, turn it into check(): ${msg} (${owner})`);
  else if (process.env.BUITEN_STRICT) check(false, `${msg} (gap, ${owner})`, extra);
  else { const l = `GAP  ${msg} (open: ${owner})${extra === undefined ? '' : ' :: ' + JSON.stringify(extra)}`; open.push(l); console.log(l) }
  return ok;
}
/** The GAP lines printed so far. */
export const openGaps = () => [...open];
