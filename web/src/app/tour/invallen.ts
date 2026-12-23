// Chapter 15 · Invallen (I20 design §3, F15): for the stand-in. Everything
// on her real leerlijst and her real gig; never an example (design §4 P4: an
// example leerlijst would make her think she has to learn it). An empty set
// is said honestly instead.
import { register, anchors } from '../tourbook.ts';
import { nav, pagePath } from '../core.ts';
import { t } from '../i18n.ts';
import { commitmentPath } from '../destinations.ts';
import { facts, els, onTap, wasTapped } from './facts.ts';

const learn = () => facts.start?.learn;
const gig = () => facts.start?.next?.find(e => (!e.source || e.source === 'band') && e.tier === 'invaller') ?? facts.start?.next?.find(e => !e.source || e.source === 'band');
const firstSong = () => { const l = learn(); return l ? (l.items.find(i => !i.done) ?? l.items[0])?.song : undefined };

anchors['inv-learn'] = () => els('#vToday.active #tLeren');
// No leerlijst yet: the date itself, with the honest line.
anchors['inv-learn-none'] = () => learn() ? [] : els('#vToday.active #tStraks');
anchors['inv-gig'] = () => els('#vAfspraak.active .afhead', '#vAfspraak.active [data-b="draaiboek"]').slice(0, 2);
anchors['inv-song'] = () => els('#vSongs.active #sKeyT', '#vSongs.active #sLinks [data-tour~="along"]');
anchors['inv-stage'] = () => els('#vSets.active #lMain [data-a="playall"]', '#vSets.active #lMain [data-a="options"]', '#vSets.active .objhead .objmore').slice(0, 2);

onTap('inv-along', '#sLinks [data-play]');

register({
  id: 'invallen',
  name: 'tour.chInvallen',
  roles: ['invaller'],
  steps: [
    { anchor: 'inv-learn', route: '/vandaag', kind: 'kijk', title: 'tour.inv1Title', lead: 'tour.inv1Lead', text: 'tour.inv1Text' },
    { anchor: 'inv-learn-none', route: '/vandaag', kind: 'kijk', title: 'tour.inv1Title', lead: 'tour.inv1NoneLead', text: 'tour.inv1NoneText', skipIf: () => !!learn() },
    { anchor: 'inv-gig', route: () => { const g = gig(); return g ? commitmentPath(g) : '/agenda' }, kind: 'kijk', title: 'tour.inv2Title', lead: 'tour.inv2Lead', text: 'tour.inv2Text', skipIf: () => !gig() },
    { anchor: 'inv-song', route: () => `/b/${learn()?.slug}/liedjes/${firstSong()}`, kind: 'probeer', title: 'tour.inv3Title', lead: 'tour.inv3Lead', text: 'tour.inv3Text', skipIf: () => !firstSong(),
      try: { anchor: 'along', until: () => wasTapped('inv-along'), say: 'tour.inv3Say', done: 'tour.inv3Done' },
      vars: () => ({ along: t('firstchannel.listen') }) },
    { anchor: 'inv-stage', route: () => `/b/${gig()?.slug}/setlijsten/${gig()?.setlist}`, kind: 'kijk', title: 'tour.inv4Title', lead: 'tour.inv4Lead', text: 'tour.inv4Text', skipIf: () => !gig()?.setlist,
      vars: () => ({ podium: t('songs.stage'), meer: t('rail.more'), print: t('songs.print'), invalwerk: `${t('rail.ik')} → ${t('dep.title')}` }) },
  ],
  end: { label: 'tour.invReal', run: () => nav(pagePath('/oefenen?lijst=1#prLearnG')), skipIf: () => !learn() },
});
