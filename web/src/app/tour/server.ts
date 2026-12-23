// Chapter 21 · Een server beheren (I20 design §3, F15): for the admin. No
// examples, ever: an admin always sees the real state (an example of "back-up
// gelukt" would be a lie, builder rule 7). Beheer's own cards and tabs; on a
// phone its Onderdeel list stands for the tabs.
import { register, anchors } from '../tourbook.ts';
import { t } from '../i18n.ts';
import { els } from './facts.ts';

// The tab itself from 701 px; on a phone Beheer's Onderdeel list (the tab is chosen there).
const tab = (k: string) => () => [els(`#vAdmin.active #admTab-${k}`), els('#vAdmin.active .admSelect')].find(l => l.length)?.slice(0, 1) ?? [];
// The tabs by the names Beheer shows (beheer.ts adminTab).
const names = () => ({ admit: t('copy.admit'), watch: t('journeyAdmin.watch'), moderate: t('journeyAdmin.moderate') });
// Server inrichten: its head and the Basis card, the list to set the server right. Not the
// whole section: the Uitbreidingen below are for later, and a ring around all of it stood on them at 1440.
// The first element is the one scrolled into view. A desk: the whole Basis card in the middle, its
// head above it. A phone, where the card is taller than the room: the head and the card's own head
// with "3 van 5", so the card stays below the ring.
anchors['srv-setup'] = () => {
  const head = els('#vAdmin.active #admSetup > details > summary'), basis = els('#vAdmin.active #admSetup > details > [data-basis]');
  if (!matchMedia('(max-width:700px)').matches) return [...basis, ...head];
  const top = els('#vAdmin.active #admSetup [data-journey=basis] .admrow', '#vAdmin.active #admSetup [data-journey=basis] .bgprog', '#vAdmin.active #admSetup [data-basis-hidden]');
  return [...head, ...(top.length ? top : basis)];
};
anchors['srv-backup'] = () => els('#vAdmin.active #admBackup');
anchors['srv-admit'] = tab('toelaten');
anchors['srv-watch'] = tab('bewaken');
anchors['srv-moderate'] = tab('moderatie');

register({
  id: 'server',
  name: 'tour.chServer',
  roles: ['beheerder'],
  steps: [
    { anchor: 'srv-setup', route: '/beheer', wait: 8000, kind: 'kijk', title: 'tour.srv1Title', lead: 'tour.srv1Lead', text: 'tour.srv1Text' },
    { anchor: 'srv-backup', route: '/beheer?tab=bewaken', kind: 'kijk', title: 'tour.srv2Title', lead: 'tour.srv2Lead', text: 'tour.srv2Text' },
    { anchor: 'srv-admit', route: '/beheer?tab=toelaten', kind: 'kijk', title: 'tour.srv3Title', lead: 'tour.srv3Lead', text: 'tour.srv3Text', vars: names },
    { anchor: 'srv-watch', route: '/beheer?tab=bewaken', kind: 'kijk', title: 'tour.srv4Title', lead: 'tour.srv4Lead', text: 'tour.srv4Text', vars: names },
    { anchor: 'srv-moderate', route: '/beheer?tab=moderatie', kind: 'kijk', title: 'tour.srv5Title', lead: 'tour.srv5Lead', text: 'tour.srv5Text', vars: names },
  ],
});
