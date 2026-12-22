// What a helper outside the app receives from a camera link (E78): the
// WhatsApp preview (the page's Open Graph lines, read as a link preview
// fetches them, without cookies) names the band, the day, the place and
// the helper, never the set or the members, and opening it does nothing.
// Written as a family of outside-app checks so O08's buiten.mjs can import
// and run it as is.
// usage: await checkCameraOutside(url, { band, person, place, never }, tag)
import { check } from './cdp.mjs';

export async function checkCameraOutside(url, want, tag = 'camera') {
  // The chat app's crawler fetches the HTML itself, without a session or script.
  const res = await fetch(url, { redirect: 'manual', headers: { 'User-Agent': 'WhatsApp/2.23 (link preview)' } });
  const html = await res.text();
  const meta = (attr, name) => (new RegExp(`<meta ${attr}="${name}" content="([^"]*)"`).exec(html)?.[1] ?? '').replace(/&amp;/g, '&').replace(/&#39;/g, "'").replace(/&quot;/g, '"');
  const head = { status: res.status, cc: res.headers.get('cache-control'), robots: res.headers.get('x-robots-tag'), title: meta('property', 'og:title'), desc: meta('property', 'og:description'), csp: res.headers.get('content-security-policy') };
  check(head.status === 200 && head.title === 'Camera voor ' + want.band && head.desc.includes('voor ' + want.person) && (!want.place || head.desc.includes(want.place)) && head.cc === 'no-store' && head.robots === 'noindex',
    `${tag}: the chat preview names the band, the place and the helper; noindex, not cached`, head);
  check(!want.never.some(w => (head.title + head.desc + html).includes(w)), `${tag}: no set, members or chat in the preview or the page`, { head, never: want.never });
  check(/script-src 'self'/.test(head.csp || '') && !/unsafe-eval/.test(head.csp || ''), `${tag}: the page runs only its own camera script`, head.csp);
  // A preview's GET pairs no device: the helper's first tap does.
  const status = await (await fetch(url.replace(/\/?$/, '/camera/status'), { headers: { 'User-Agent': 'WhatsApp/2.23 (link preview)' } })).json();
  check(status.device === 'none', `${tag}: opening the link in a chat changes nothing`, status);
}
