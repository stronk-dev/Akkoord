// Chapter 14 · Jij en je account (I20 design §3): a second way in and the
// recovery code, what reaches you where, Akkoord as an app and offline,
// Zoeken and Weergave. For everyone, with or without a band: every step is
// on Ik and the top bar, never in a band. No examples: it is the person's own.
import { register, anchors, hooks } from '../tourbook.ts';
import { api, app, nav } from '../core.ts';
import { t } from '../i18n.ts';

const shown = (e: Element) => (e as HTMLElement).getClientRects().length > 0;
const all = (sel: string) => [...document.querySelectorAll<HTMLElement>(sel)].filter(shown);
/** Zoeken sits in the top bar for whoever is in a band (search.ts). */
const search = () => !!app.me && app.me.tier !== 'geen';

/** Whether the account already has a second way in (Nu echt is then not offered). */
let secondOk = false;
hooks.begin.push(async c => {
  if (c.id !== 'account') return;
  const r = await api<{ second_way?: { ok: boolean } }>('GET', '/api/account', undefined, true);
  secondOk = !!(r.ok && r.j.second_way?.ok);
});

// The account's tuner: Herstelcode and Tweede manier.
anchors['account-tweede'] = () => all('#vIk.active #accountTuner .tuneString[data-string=recovery], #vIk.active #accountTuner .tuneString[data-string=signin]');
// Wat komt waar: the kinds per place (this device, e-mail); the bell is always on (its line under the grid).
// The grid's head: what comes where (this device, e-mail); the rows below are long on a phone.
// With Zoals standaard and the first kind below it, so the ring shows the grid's shape, not an empty head (F23).
anchors['account-meldingen'] = () => all('#vIk.active #ntGrid thead, #vIk.active #ntGrid .ntdef, #vIk.active #ntGrid tr[data-ntrow]').slice(0, 3);
// Akkoord installeren (only where the browser offers it) and Wat er komt offline.
anchors['account-app'] = () => all('#vIk.active .srow[data-row=install], #vIk.active .srow[data-row=offline]');
anchors['account-zoeken'] = () => all('#srchBtn');
anchors['account-weergave'] = () => all('#vIk.active .sgroup[data-group=weergave] .sgh');

const names = () => ({
  herstelcode: t('ov.recovery'), tweede: t('tune.signin'), waar: t('set.whereRow'), apparaat: t('set.device'),
  installeren: t('set.install'), offline: t('set.offline'), weergave: t('set.gWeergave'), zoeken: t('search.label'), mail: t('set.mailRow'),
});

register({
  id: 'account',
  name: 'tour.chAccount',
  roles: ['lid', 'invaller', 'aanhang', 'coach', 'geen', 'beheerder'],
  steps: [
    { anchor: 'account-tweede', route: '/ik/account', kind: 'kijk', title: 'tour.account1Title', lead: 'tour.account1Lead', text: 'tour.account1Text', vars: names },
    { anchor: 'account-meldingen', route: '/ik/instellingen#meldingen', kind: 'kijk', title: 'tour.account2Title', lead: 'tour.account2Lead', text: 'tour.account2Text', vars: names },
    { anchor: 'account-app', route: '/ik/instellingen#dit-apparaat', kind: 'kijk', title: 'tour.account3Title', lead: 'tour.account3Lead', text: 'tour.account3Text', vars: names },
    // In a band: Zoeken in the top bar, then Weergave. Without a band there is no Zoeken: Weergave alone.
    { anchor: 'account-zoeken', then: 'account-weergave', route: '/ik/instellingen#weergave', kind: 'kijk', skipIf: () => !search(),
      title: 'tour.account4Title', lead: 'tour.account4Lead', text: 'tour.account4Text', vars: names },
    { anchor: 'account-weergave', route: '/ik/instellingen#weergave', kind: 'kijk', skipIf: () => search(),
      title: 'tour.account4bTitle', lead: 'tour.account4bLead', text: 'tour.account4bText', vars: names },
  ],
  // Nu echt: the sheet about a second way in (Ik → Account, as Vandaag's row opens it).
  end: { label: 'tour.accountReal', skipIf: () => secondOk, run: () => nav('/ik/account?tweede=1') },
});
