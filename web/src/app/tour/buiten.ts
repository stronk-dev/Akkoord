// Chapter 13 · Naar buiten (I20 design §3): the band page, how a visitor sees
// it, releasing a take, aanhang, going live. For lids. In an empty band the
// band page and Opnames show examples (bandpage, session; F11). Hard rule 1:
// no step shows lyrics or scat; the page is the band's own editor, which
// never holds song text.
import { register, anchors, hooks } from '../tourbook.ts';
import { api, app, nav, TIER_NAME } from '../core.ts';
import { t } from '../i18n.ts';
import { EX } from '../tourmockdata.ts';
import { afspraakPath } from '../afspraakpure.ts';

const shown = (e: Element) => (e as HTMLElement).getClientRects().length > 0;
const all = (sel: string) => [...document.querySelectorAll<HTMLElement>(sel)].filter(shown);
const pad = (n: number) => String(n).padStart(2, '0');
const iso = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

/** The take for Uitbrengen: the band's newest take shared with the band; the example's when Opnames is empty. */
let take = 0;
/** The gig for Live instellen: the band's next confirmed gig, else the example's. Only asked while live is on. */
let gig = 0;
const liveOff = () => !!app.me?.live_off;
hooks.begin.push(async c => {
  if (c.id !== 'buiten') return;
  gig = EX.gig; take = 0;
  const recs = await api<{ id: number; take?: boolean; visibility?: string; created_at?: number }[]>('GET', '/api/recordings', undefined, true);
  if (recs.ok && Array.isArray(recs.j)) {
    const shared = recs.j.filter(r => r.take && r.visibility === 'band').sort((a, b) => (b.created_at ?? 0) - (a.created_at ?? 0))[0];
    take = shared ? shared.id : recs.j.length ? 0 : EX.take1;
  }
  if (liveOff()) return;
  const from = new Date(), to = new Date(from.getTime() + 180 * 86400e3);
  const r = await api<{ events: { id: number; kind: string; state: string; day: string }[] }>('GET', `/api/planner?from=${iso(from)}&to=${iso(to)}`, undefined, true);
  const next = r.ok ? r.j.events.filter(e => e.kind === 'optreden' && e.state === 'bevestigd').sort((a, b) => a.day.localeCompare(b.day))[0] : undefined;
  if (next) gig = next.id;
});

// The band profile at the top of Band → Bandpagina (the description in it).
anchors['buiten-profiel'] = () => all('#bpEditor #overdeband');
// Bekijken als: Ingelogde bands or Iedereen, and Bekijken als bezoeker when the page is public.
anchors['buiten-bezoeker'] = () => all('#bpEditor .bpbar .seg, #bpEditor .bpbar a[data-band-link]');
// Uitbrengen… on a take's page (Wie hoort dit).
anchors['buiten-uitbrengen'] = () => all('#vRec.active .rladder [data-release-take], #vRec.active .rladder #rReleased').slice(0, 1);
// Uitnodigen als … Aanhang.
anchors['buiten-aanhang'] = () => all('#invTier label').filter(l => l.querySelector('input[value=aanhang]'));
anchors['buiten-live'] = () => all('.view.active .bc-event [data-bc=settings]');

register({
  id: 'buiten',
  name: 'tour.chBuiten',
  roles: ['lid'],
  mock: ['bandpage', 'session'],
  steps: [
    { anchor: 'buiten-profiel', route: '/band/bandpagina', kind: 'kijk', title: 'tour.buiten1Title', lead: 'tour.buiten1Lead', text: 'tour.buiten1Text' },
    { anchor: 'buiten-bezoeker', route: '/band/bandpagina', kind: 'kijk', title: 'tour.buiten2Title', lead: 'tour.buiten2Lead', text: 'tour.buiten2Text',
      vars: () => ({ als: t('uiBand.bekijkenAls'), iedereen: t('firstchannel.everyone'), bands: t('uiBand.ingelogdeBands') }) },
    { anchor: 'buiten-uitbrengen', route: () => take ? '/opnames/' + take : '/opnames', kind: 'kijk', skipIf: () => !take, title: 'tour.buiten3Title', lead: 'tour.buiten3Lead', text: 'tour.buiten3Text',
      vars: () => ({ uitbrengen: t('uiIk.uitbrengen').replace(/…$/, '') }) },
    { anchor: 'buiten-aanhang', route: '/band/leden#uitnodigen', kind: 'kijk', title: 'tour.buiten4Title', lead: 'tour.buiten4Lead', text: 'tour.buiten4Text',
      vars: () => ({ aanhang: TIER_NAME.aanhang }) },
    { anchor: 'buiten-live', route: () => afspraakPath(gig || EX.gig), kind: 'kijk', skipIf: liveOff, title: 'tour.buiten5Title', lead: 'tour.buiten5Lead', text: 'tour.buiten5Text',
      vars: () => ({ live: t('live.settings') }) },
  ],
  end: { label: 'tour.buitenReal', run: () => nav('/band/bandpagina#overdeband') },
});
