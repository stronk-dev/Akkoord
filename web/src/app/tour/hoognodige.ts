// Chapter 16 · Het hoognodige (I20 design §3, F15): three steps for whoever
// wants it simple (P7, the quiet member). Large letters, a thick edge, one
// button per step (Chapter.simple). Kom je? is tried on the date itself; on
// an example date only in the browser, and on a real one the tap stays in
// the tour too (the guard refuses it): the card says the answer is not kept,
// and the date's own Kan answers for real once the chapter is over.
import { register, anchors } from '../tourbook.ts';
import { t } from '../i18n.ts';
import { afspraakPath } from '../afspraakpure.ts';
import { commitmentPath } from '../destinations.ts';
import { EX } from '../tourmockdata.ts';
import { nextBandDate, els, onTap, wasTapped } from './facts.ts';
import { komAnchor, closeKom } from './plannen.ts';

const date = () => nextBandDate();
// Kom je?'s one home is the day sheet (I09): the date's page has the line that opens it.
anchors['ess-kom'] = () => { const d = date(); return komAnchor(d ? d.id : EX.rehearsal) };
anchors['ess-kom-try'] = anchors['ess-kom'];
// From 701 px the set's own Meer row; on a phone Meer is the header's ⋯ (objectpage.ts).
anchors['ess-print'] = () => els('#vSets.active #lMain [data-a="options"]', '#vSets.active #lMain [data-a="print"]', '#vSets.active .objhead .objmore');
anchors['ess-feed'] = () => els('#vIk.active #agFeed > summary');

onTap('ess-kom', '.plkom [data-ans]');

register({
  id: 'hoognodige',
  name: 'tour.chHoognodige',
  roles: ['lid'],
  mock: ['events', 'set'],
  simple: true,
  steps: [
    { anchor: 'ess-kom', route: () => { const d = date(); return d ? commitmentPath(d) : afspraakPath(EX.rehearsal) }, kind: 'probeer', title: 'tour.ess1Title', lead: 'tour.ess1Lead', text: 'tour.ess1Text',
      try: { anchor: 'ess-kom-try', until: () => wasTapped('ess-kom'), say: 'tour.ess1Say', done: 'tour.ess1Done' }, after: closeKom,
      vars: () => ({ antwoorden: t('onehome.answer'), kan: t('agenda.can'), niet: t('agenda.cannot') }) },
    { anchor: 'ess-print', route: () => { const d = date(); return d?.setlist ? `/b/${d.slug}/setlijsten/${d.setlist}` : '/setlijsten/' + EX.set }, kind: 'kijk', title: 'tour.ess2Title', lead: 'tour.ess2Lead', text: 'tour.ess2Text',
      vars: () => ({ meer: t('rail.more'), print: t('songs.print') }) },
    { anchor: 'ess-feed', route: '/ik/agenda', kind: 'kijk', title: 'tour.ess3Title', lead: 'tour.ess3Lead', text: 'tour.ess3Text',
      vars: () => ({ feed: t('firstday.subscribe') }) },
  ],
  // No Nu echt and no next chapter: one button per step, to the end (Klaar).
});
