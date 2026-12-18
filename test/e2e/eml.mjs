// Reads an .eml file from the test-only mail sink (-fake-smtp-dir): headers,
// the MIME tree, the text/plain part, the text/html part and inline images
// by Content-ID. Enough MIME for the server's own mails (DESIGN §10.15).

const qp = s => Buffer.from(s.replace(/=\r\n/g, '').replace(/=([0-9A-F]{2})/g, (_, h) => String.fromCharCode(parseInt(h, 16))), 'latin1').toString('utf8');

function headers(block) {
  const lines = block.replace(/\r\n[ \t]+/g, ' ').split('\r\n'), h = {};
  for (const l of lines) { const i = l.indexOf(':'); if (i > 0) h[l.slice(0, i).toLowerCase()] = l.slice(i + 1).trim() }
  return h;
}

function entity(raw) {
  const at = raw.indexOf('\r\n\r\n'), head = at < 0 ? raw : raw.slice(0, at), body = at < 0 ? '' : raw.slice(at + 4);
  const h = headers(head), ctype = (h['content-type'] || 'text/plain').split(';')[0].trim().toLowerCase();
  const e = { head, h, ctype, parts: [], body };
  if (ctype.startsWith('multipart/')) {
    const b = (h['content-type'].match(/boundary="?([^";]+)"?/) || [])[1];
    const chunks = body.split('--' + b);
    for (const c of chunks.slice(1)) {
      if (c.startsWith('--')) break;
      e.parts.push(entity(c.replace(/^\r\n/, '').replace(/\r\n$/, '')));
    }
  } else if ((h['content-transfer-encoding'] || '').toLowerCase() === 'quoted-printable') {
    e.body = qp(body);
  } else if ((h['content-transfer-encoding'] || '').toLowerCase() === 'base64') {
    e.bytes = Buffer.from(body.replace(/\s+/g, ''), 'base64');
  }
  return e;
}

/** parseEml(raw) → { head, hdr(k), tree, text, html, images: {cid: Buffer} } */
export function parseEml(raw) {
  const tree = entity(raw), flat = [];
  const walk = e => { flat.push(e); e.parts.forEach(walk) };
  walk(tree);
  const head = tree.head.replace(/\r\n[ \t]+/g, ' ');
  const hdr = k => (head.match(new RegExp('^' + k + ': (.*)$', 'mi')) || [])[1] || '';
  const images = {};
  for (const e of flat) if (e.h['content-id']) images[e.h['content-id'].replace(/[<>]/g, '')] = { type: e.ctype, bytes: e.bytes };
  return {
    head, hdr, tree, to: hdr('To'), subject: hdr('Subject'),
    text: flat.find(e => e.ctype === 'text/plain')?.body ?? '',
    html: flat.find(e => e.ctype === 'text/html')?.body ?? '',
    images,
  };
}

/** The HTML with every cid: image as a data: URL, to render it in a page. */
export function htmlWithImages(m) {
  return m.html.replace(/src="cid:([^"]+)"/g, (_, id) => { const i = m.images[id]; return i ? `src="data:${i.type};base64,${i.bytes.toString('base64')}"` : 'src=""' });
}

/** The checks every branded mail passes: multipart/alternative with the
 * text first, the HTML in multipart/related with the logo it refers to, and
 * no URL that is not this server's. Returns a list of problems. */
export function brandProblems(m, base) {
  const out = [], t = m.tree;
  if (t.ctype !== 'multipart/alternative' || t.parts[0]?.ctype !== 'text/plain') out.push('not multipart/alternative with text first: ' + t.ctype);
  const rel = t.parts[1];
  if (rel?.ctype !== 'multipart/related' || rel.parts[0]?.ctype !== 'text/html' || rel.parts[1]?.ctype !== 'image/png') out.push('no multipart/related HTML with a PNG');
  const cids = [...m.html.matchAll(/src="cid:([^"]+)"/g)].map(x => x[1]);
  if (!cids.length || cids.some(c => !m.images[c]?.bytes?.length)) out.push('a cid: image that does not resolve');
  if (/<script|<link|@import|@font-face|url\(/i.test(m.html)) out.push('remote or active content in the HTML');
  for (let u of m.html.match(/https?:\/\/[^\s"'<>]+/g) || []) { u = u.replace(/[.,]$/, ''); if (u !== base && !u.startsWith(base + '/')) out.push('a link to another host: ' + u) }
  for (const s of m.html.match(/src="[^"]*"/g) || []) if (!s.startsWith('src="cid:')) out.push('an image that is not inline: ' + s);
  return out;
}

/** Renders the mail's HTML in page p at width (light or dark; images
 * blocked drops the logo; the page grows to the mail's height) and returns what a reader sees: overflow, the
 * button, and the number of network requests the page made. */
export async function renderMail(p, m, { width, dark = false, blocked = false }) {
  await p.size(width, 900);
  await p.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: dark ? 'dark' : 'light' }] });
  await p.send('Page.navigate', { url: 'about:blank' });
  await p.until(`return location.href==='about:blank'&&document.readyState==='complete'`);
  const html = blocked ? m.html.replace(/ src="cid:[^"]+"/g, '') : htmlWithImages(m);
  await p.ev(`document.open();document.write(${JSON.stringify(html)});document.close();return true`);
  await p.until(`return document.readyState==='complete'&&[...document.images].every(i=>i.complete)`);
  const h = await p.ev(`return document.documentElement.scrollHeight`);
  await p.size(width, Math.min(Math.max(h, 600), 2400));
  return p.ev(`const b=[...document.querySelectorAll('a')].find(a=>a.closest('td[bgcolor="#c84d28"]'));
    const r=b&&b.getBoundingClientRect(), card=document.querySelector('.ak-card').getBoundingClientRect();
    return {overflow:document.documentElement.scrollWidth>innerWidth, button:b&&b.textContent.trim(), buttonVisible:!!r&&r.width>40&&r.height>30,
      card:Math.round(card.width), requests:performance.getEntriesByType('resource').length, bg:getComputedStyle(document.querySelector('.ak-card')).backgroundColor}`);
}
