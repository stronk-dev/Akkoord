// Chapter 18 · Een avond organiseren (I20 design §3, F15): for a host or
// organiser, with a band or without. The Uitagenda and its Een avond
// organiseren, then the evening seen by its host: Openbaar and Delen, the
// sign-ups and the pool, the night list (tried: Volgende, only on this
// screen), Nog eens spelen?. The host's own next evening when there is one
// (real wins); else the example evening, marked Voorbeeld, never sent.
import { register, anchors } from '../tourbook.ts';
import { nav } from '../core.ts';
import { t } from '../i18n.ts';
import { EX } from '../tourmockdata.ts';
import { facts, els, onTap, wasTapped } from './facts.ts';

const evening = () => '/scene/' + (facts.hostEvent || EX.jam);
anchors['avond-make'] = () => els('#vScene.active #scOrganize');
// Openbaar, and Delen as the second ring: one ring around both stretched from the facts at the
// top to the form below, over the app header on a desk (F23).
anchors['avond-share'] = () => els('#vScene.active .scfacts [data-sc="share"]', '#vScene.active .scfacts [data-share-night]').slice(0, 1);
anchors['avond-public'] = () => { const pub = els('#vScene.active #scPublic').slice(0, 1); return pub.length ? pub : anchors['avond-share']() };
anchors['avond-signups'] = () => els('#vScene.active #scRsvps', '#vScene.active #scPool').slice(0, 2);
anchors['avond-night'] = () => els('#vScene.active #scNight');
anchors['avond-after'] = () => els('#vScene.active #scSamen');

onTap('avond-next', '#scNight [data-step="1"]');

register({
  id: 'avond',
  name: 'tour.chAvond',
  roles: ['lid', 'invaller', 'aanhang', 'geen', 'beheerder'],
  mock: ['jam'],
  steps: [
    { anchor: 'avond-make', route: '/scene/spelen', kind: 'kijk', title: 'tour.avond1Title', lead: 'tour.avond1Lead', text: 'tour.avond1Text',
      vars: () => ({ make: t('uiScene.eenAvondOrganiseren') }) },
    { anchor: 'avond-public', then: 'avond-share', route: evening, kind: 'kijk', title: 'tour.avond2Title', lead: 'tour.avond2Lead', text: 'tour.avond2Text',
      vars: () => ({ delen: t('setlist.share') }) },
    { anchor: 'avond-signups', route: evening, kind: 'kijk', title: 'tour.avond3Title', lead: 'tour.avond3Lead', text: 'tour.avond3Text' },
    { anchor: 'avond-night', route: evening, kind: 'probeer', title: 'tour.avond4Title', lead: 'tour.avond4Lead', text: 'tour.avond4Text',
      try: { anchor: 'avond-night', until: () => wasTapped('avond-next'), say: 'tour.avond4Say', done: 'tour.avond4Done' },
      vars: () => ({ list: t('uiAgenda.avondlijst'), next: t('firstmovie.next') }) },
    { anchor: 'avond-after', route: evening, kind: 'kijk', title: 'tour.avond5Title', lead: 'tour.avond5Lead', text: 'tour.avond5Text',
      vars: () => ({ again: t('chatlabels.play') }) },
  ],
  end: { label: 'tour.avondReal', run: () => nav('/scene/spelen?organiseren=1') },
});
