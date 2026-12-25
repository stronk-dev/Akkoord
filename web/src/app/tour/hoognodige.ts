// Chapter 16 · Het hoognodige (I20 design §3, F15): three steps for whoever
// wants it simple (P7, the quiet member). Large letters, a thick edge, one
// button per step (Chapter.simple). Kom je? is tried on the date itself. On
// the band's real next date the tap answers for real (A2 FT-4: the quiet
// member is not asked twice): the write guard lets that one answer through
// (tourmock.ts passWrites) and the card says it is in. On an example date
// (a band without dates) the answer stays in the browser and the card says so.
import { register, anchors, hooks } from '../tourbook.ts';
import { passWrites } from '../tourmock.ts';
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
      try: { anchor: 'ess-kom-try', until: () => wasTapped('ess-kom'), say: 'tour.ess1Say', get done() { return date() ? 'tour.ess1Done' : 'tour.ess1DoneExample' } }, after: closeKom,
      vars: () => ({ antwoorden: t('onehome.answer'), kan: t('agenda.can'), niet: t('agenda.cannot') }) },
    { anchor: 'ess-print', route: () => { const d = date(); return d?.setlist ? `/b/${d.slug}/setlijsten/${d.setlist}` : '/setlijsten/' + EX.set }, kind: 'kijk', title: 'tour.ess2Title', lead: 'tour.ess2Lead', text: 'tour.ess2Text',
      vars: () => ({ meer: t('rail.more'), print: t('songs.print') }) },
    { anchor: 'ess-feed', route: '/ik/agenda', kind: 'kijk', title: 'tour.ess3Title', lead: 'tour.ess3Lead', text: 'tour.ess3Text',
      vars: () => ({ feed: t('firstday.subscribe') }) },
  ],
  // No Nu echt and no next chapter: one button per step, to the end (Klaar).
});

// The chapter begins: Kom je? on the band's real next date saves (only that date, only your own answer).
hooks.begin.push(c => {
  const d = c.id === 'hoognodige' ? date() : undefined;
  if (d) passWrites((path, method, b) => method === 'PUT' && path === '/api/planner/availability' && b?.day === d.day && b?.part === d.part && !b?.for && !b?.weekly);
});
