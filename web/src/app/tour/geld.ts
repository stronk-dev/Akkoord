// Chapter 10 · Geld (I20 design §3): the pot, a cost or gage with its
// evening, Verrekenen. In a band whose pot is empty the example lines stand
// in (design §6.2): a gage of € 300 with the example gig, the hall's hire
// with the example rehearsal, strings, and the drummer's € 12 back.
import { register, anchors } from '../tourbook.ts';
import { t } from '../i18n.ts';
import { shown } from './bandlook.ts';

anchors['pot-kas'] = () => shown([document.querySelector('#vBand.active #potBal')]);
anchors['pot-add'] = () => shown(document.querySelectorAll('#vBand.active [data-tour~="pot-nieuw"]'));
anchors['pot-settle'] = () => shown([document.querySelector('#vBand.active #potSettle')]);

const names = () => ({ gage: t('uiBand.gageOfInkomst'), kosten: t('uiLiedjes.kosten'), verrekenen: t('settle.go'), ik: t('rail.ik'), wbw: t('ik.tabMoney') });

register({
  id: 'geld',
  name: 'tour.chGeld',
  roles: ['lid'],
  // The pot's lines name their evening: the example dates come along.
  mock: ['pot', 'events'],
  steps: [
    { anchor: 'pot-kas', route: '/band/pot', kind: 'kijk', title: 'tour.geld1Title', lead: 'tour.geld1Lead', text: 'tour.geld1Text', vars: names },
    { anchor: 'pot-add', route: '/band/pot', kind: 'kijk', title: 'tour.geld2Title', lead: 'tour.geld2Lead', text: 'tour.geld2Text', vars: names },
    { anchor: 'pot-settle', route: '/band/pot', kind: 'kijk', title: 'tour.geld3Title', lead: 'tour.geld3Lead', text: 'tour.geld3Text', vars: names },
  ],
});
