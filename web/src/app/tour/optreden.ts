// Chapter 9 · Het optreden (I20 design §3): the Draaiboek, Taken, the stage
// plot for the sound engineer, Spullen, and a gap in the line-up. The next
// gig is the band's own, or in a band without one the example gig (design
// §6.2). Every step is kijk: Taken lives in a dialog behind the day's Meer,
// and its roles are the app's own (no example tasks are made up).
import { register, anchors } from '../tourbook.ts';
import { nav } from '../core.ts';
import { t } from '../i18n.ts';
import { afspraakPath } from '../afspraakpure.ts';
import { look, today, month, shown, first, lid } from './bandlook.ts';

const gig = () => look.gig;
// 9.1 the Draaiboek on the gig's page; 9.5 Invaller zoeken under its Kom je?.
anchors['gig-run'] = () => first('#vAfspraak.active [data-b="draaiboek"]');
anchors['gig-sub'] = () => { const g = gig(); return g ? first(`#vAfspraak.active [data-inval="${g.id}"] [data-iv="open"]`, `#vAfspraak.active [data-inval="${g.id}"]:not([hidden])`) : [] };
// 9.2 Taken: behind the gig's Meer in the day sheet (desk), or the ⋯ of its Kom je? bar (phone).
anchors['gig-tasks'] = () => { const g = gig(); return g ? first(`#inspB .plev[data-ev="${g.id}"] .plmorebtn`, `#inspB .plkom[data-ev="${g.id}"] [data-a="manage"]`) : [] };
anchors['gig-plot'] = () => first('[data-tour~="techniek-link"]');
anchors['gig-gear'] = () => shown(document.querySelectorAll('#vBand.active #bGear .gearCard')).slice(0, 1);

const names = () => ({
  draaiboek: t('firstday.run'), agenda: t('rail.agenda'), meer: t('firstday.more'), taken: t('uiBand.taken'),
  podiumplan: t('bandtab.podium'), link: t('uiOpnames.nieuweLinkVoorDeTechniek'), spullen: t('bandtab.spullen'), nodig: t('daypanel.gear'),
  zoek: t('firstsub.search'),
});

register({
  id: 'optreden',
  name: 'tour.chOptreden',
  roles: ['lid'],
  mock: ['events', 'plot', 'gear'],
  steps: [
    { anchor: 'gig-run', kind: 'kijk', title: 'tour.optreden1Title', lead: 'tour.optreden1Lead', text: 'tour.optreden1Text', vars: names,
      route: () => afspraakPath(gig()?.id ?? 0), skipIf: () => !gig() },
    { anchor: 'gig-tasks', kind: 'kijk', title: 'tour.optreden2Title', lead: 'tour.optreden2Lead', text: 'tour.optreden2Text', vars: names,
      route: () => { const g = gig(); return g ? `/planner/${month(g.day)}?event=${g.id}` : '/planner' }, skipIf: () => !gig() || gig()!.state !== 'bevestigd' },
    { anchor: 'gig-plot', route: '/band/podiumplan', kind: 'kijk', title: 'tour.optreden3Title', lead: 'tour.optreden3Lead', text: 'tour.optreden3Text', vars: names },
    { anchor: 'gig-gear', route: '/band/spullen', kind: 'kijk', title: 'tour.optreden4Title', lead: 'tour.optreden4Lead', text: 'tour.optreden4Text', vars: names },
    { anchor: 'gig-sub', kind: 'kijk', title: 'tour.optreden5Title', lead: 'tour.optreden5Lead', text: 'tour.optreden5Text', vars: names,
      route: () => afspraakPath(gig()?.id ?? 0), skipIf: () => !gig() },
  ],
  end: { label: 'tour.optredenReal', run: () => nav(`/planner?dag=${today()}&plannen=avond`), skipIf: () => !lid() },
});
