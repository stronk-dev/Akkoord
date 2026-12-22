// Chapter 20 · Zonder band (I20 design §3, F15): what someone without a band
// can do here: the Muzikantkaart, the Invallerlijst, jams and the prikbord,
// and the way into a band. The jam is an example where the Uitagenda is
// empty; the card is always the person's own (it stays off until they show it).
import { register, anchors } from '../tourbook.ts';
import { nav } from '../core.ts';
import { t } from '../i18n.ts';
import { els } from './facts.ts';

anchors['zb-card'] = () => els('#vIk.active #mkOn', '#vIk.active #mkTabs').slice(0, 1).map(e => e.closest<HTMLElement>('label') ?? e);
anchors['zb-list'] = () => els('#vIk.active #ivList');
anchors['zb-scene'] = () => els('#vScene.active [data-vb]', '#vScene.active #scTabs [data-tab="prikbord"]').slice(0, 2);
anchors['zb-join'] = () => els('#vToday.active #tErbij [data-code]', '#vToday.active #tErbij a[href="/aanvragen"]');

register({
  id: 'zonder-band',
  name: 'tour.chZonderBand',
  roles: ['geen', 'beheerder'],
  mock: ['jam'],
  steps: [
    { anchor: 'zb-card', route: '/ik/muzikantkaart', kind: 'kijk', title: 'tour.zb1Title', lead: 'tour.zb1Lead', text: 'tour.zb1Text',
      vars: () => ({ card: t('ik.tabCard'), show: t('firstcard.show') }) },
    { anchor: 'zb-list', route: '/ik/muzikantkaart', kind: 'kijk', title: 'tour.zb2Title', lead: 'tour.zb2Lead', text: 'tour.zb2Text',
      vars: () => ({ list: t('firstsub.list'), available: t('firstsub.available').replace(/:$/, ''), forYou: t('firstguide.forYou') }) },
    { anchor: 'zb-scene', route: '/scene/spelen', kind: 'kijk', title: 'tour.zb3Title', lead: 'tour.zb3Lead', text: 'tour.zb3Text',
      vars: () => ({ prikbord: t('landing.ss2H') }) },
    { anchor: 'zb-join', route: '/vandaag', kind: 'kijk', title: 'tour.zb4Title', lead: 'tour.zb4Lead', text: 'tour.zb4Text',
      vars: () => ({ code: t('firstday.code'), request: t('bandStart.title') }) },
  ],
  end: { label: 'tour.zbReal', run: () => nav('/ik/muzikantkaart') },
});
