// Chapter 17 · Aanhang (I20 design §3, F15): for partners and friends. When
// they play, what the band shares with them, where they talk along. Real
// first; only when the band has no gig or shared recording yet is the gap an
// example, marked Voorbeeld. Never an example of a sheet or of Algemeen:
// those places are not theirs (design §4 P10).
import { register, anchors } from '../tourbook.ts';
import { t } from '../i18n.ts';
import { facts, els } from './facts.ts';

const gigs = () => facts.start?.gigs ?? [];
// Vandaag's Optredens with its Kom je? rows (real), or the example gig on the Agenda.
anchors['fan-gigs'] = () => gigs().length
  ? els('#vToday.active #tGigs', '#vToday.active #jdTodo [data-rsvp]').slice(0, 2)
  : els('#vAgenda.active [data-vb], #vPlan.active [data-vb]').slice(0, 1);
anchors['fan-shared'] = () => els('#vRec.active [data-vb]', '#vRec.active .rl-t').slice(0, 1);
// Their channel when the band made one; else the Inbox where their talk lands, else Overleg in the bar.
anchors['fan-talk'] = () => [els('#vTalk.active a.tch[data-conv]:not([data-direct])'), els('#vTalk.active a.tch[href$="/overleg/inbox"]'), els('nav.rail a[data-nav=overleg]')].find(l => l.length)?.slice(0, 1) ?? [];

register({
  id: 'aanhang',
  name: 'tour.chAanhang',
  roles: ['aanhang'],
  mock: ['fan'],
  steps: [
    { anchor: 'fan-gigs', route: () => gigs().length ? '/vandaag' : '/agenda', kind: 'kijk', title: 'tour.fan1Title', lead: 'tour.fan1Lead', text: 'tour.fan1Text',
      vars: () => ({ come: t('firstday.imIn') }) },
    { anchor: 'fan-shared', route: '/opnames', kind: 'kijk', title: 'tour.fan2Title', lead: 'tour.fan2Lead', text: 'tour.fan2Text' },
    { anchor: 'fan-talk', route: '/overleg', kind: 'kijk', title: 'tour.fan3Title', lead: 'tour.fan3Lead', text: 'tour.fan3Text' },
  ],
});
