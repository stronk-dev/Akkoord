// Chapter 11 · De band erin (I20 design §3): inviting with one link, who
// waits for the band, your own instruments, how the band stands. In 11.3 the
// person sets a real setting (Vast, Kan ook, Niet) in the browser only: the
// example layer holds the write (tourmock.ts holdWrites) and Nu echt sends
// it for real, after the chapter ended; Klaar or Later verder drop it, and
// the page shows the saved roles again.
import { register, anchors, hooks } from '../tourbook.ts';
import { api, app, emit, nav, setBandInstrument, toast } from '../core.ts';
import { t } from '../i18n.ts';
import { holdWrites, takeHeld } from '../tourmock.ts';
import { shown, first, lid } from './bandlook.ts';

const ROLES = /^\/api\/planner\/roles$/;
let tried = false, saved: { roles?: string[]; usual?: string[] } | null = null;
addEventListener('akkoord-tour-local', e => { if (ROLES.test((e as CustomEvent).detail?.path ?? '')) tried = true });

anchors['band-invite'] = () => first('#vBand.active [data-tour~="uitnodigen"]');
// Only when someone waits: with nobody waiting the section is hidden, and the words about a waiting
// list would describe a screen that is not there (F22), so the step is left out.
anchors['band-wait'] = () => first('#vBand.active [data-tour~="wacht"]');
// 11.3: the roles of Jij in {band}; the try is the row for singing (else the first row).
anchors['band-roles'] = () => first('#vIk.active [data-tour~="rollen"]');
const roleRow = () => {
  const rows = shown(document.querySelectorAll('#vIk.active #prRoles .prRole'));
  return rows.find(r => r.querySelector('[data-instrument="zang"]')) ?? rows[0];
};
anchors['band-role'] = () => { const r = roleRow(); return r ? shown([r.querySelector('.seg')]) : [] };
anchors['band-state'] = () => shown(document.querySelectorAll('#vBand.active #bReadyTop, #vBand.active #kroniekH'));

const names = () => {
  const row = roleRow();
  return {
    als: t('uiBand.uitnodigenAls'), lid: t('landing.whoLid'), invaller: t('firstday.sub'), aanhang: t('gigsub.fan'),
    wacht: t('bandset.waiting'), toegang: t('bandset.access'), tweede: t('bandset.second'), links: t('bandset.links'),
    vast: t('uiIk.vast2'), kanook: t('set.rolesSome'), niet: t('live.none'),
    rol: (row?.querySelector('span[id^="prLabel"]')?.textContent ?? '').trim() || t('uiIk.zangEigenPartij'),
    band: t('rail.band'), overzicht: t('ik.tabOverzicht'), kroniek: t('bandset.history'), statistiek: t('bandset.stats'),
  };
};

register({
  id: 'band',
  name: 'tour.chBand',
  roles: ['lid'],
  steps: [
    { anchor: 'band-invite', route: '/band/leden', kind: 'kijk', title: 'tour.band1Title', lead: 'tour.band1Lead', text: 'tour.band1Text', vars: names },
    { anchor: 'band-wait', route: '/band/leden', kind: 'kijk', title: 'tour.band2Title', lead: 'tour.band2Lead', text: 'tour.band2Text', vars: names },
    { anchor: 'band-roles', route: '/ik/profiel#prRoles', kind: 'probeer', title: 'tour.band3Title', lead: 'tour.band3Lead', text: 'tour.band3Text', vars: names,
      try: { anchor: 'band-role', until: () => tried, say: 'tour.band3Say', done: 'tour.band3Done' } },
    { anchor: 'band-state', route: '/band', kind: 'kijk', title: 'tour.band4Title', lead: 'tour.band4Lead', text: 'tour.band4Text', vars: names },
  ],
  // Nu echt: what was set in 11.3 is saved now, then the invite link is made.
  end: {
    label: 'tour.bandReal',
    run: async () => {
      for (const w of takeHeld()) {
        if (w.method !== 'PUT' || !ROLES.test(w.path) || !app.me) continue;
        const body = w.body as { roles: string[]; usual: string[] };
        const r = await api<{ roles: string[]; usual: string[] }>('PUT', '/api/planner/roles',
          { roles: body.roles, usual: body.usual, base_roles: app.me.roles ?? [], base_usual: app.me.usual ?? app.me.roles ?? [] }, true);
        if (r.ok && app.me) { app.me = { ...app.me, roles: r.j.roles, usual: r.j.usual }; setBandInstrument(app.me.instrument ?? ''); emit('profile'); toast(t('tour.band3Saved'), 3000, 'nod') }
        else toast(t('uiIk.jeRollenZijnNietOpgeslagen'), 5000, 'shake');
      }
      nav('/band/leden#uitnodigen');
    },
    skipIf: () => !lid(),
  },
});

// The chapter begins: hold the roles write; it ends: the page shows the saved roles again.
hooks.begin.push(c => {
  if (c.id !== 'band') return;
  tried = false;
  saved = app.me ? { roles: app.me.roles, usual: app.me.usual } : null;
  holdWrites(ROLES);
});
hooks.end.push(c => {
  if (c.id !== 'band' || !saved || !app.me) return;
  app.me = { ...app.me, roles: saved.roles, usual: saved.usual };
  saved = null;
  setBandInstrument(app.me.instrument ?? '');
  emit('profile');
});
