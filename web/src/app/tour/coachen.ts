// Chapter 19 · Coachen (I20 design §3 and §4 P6, after E97): for a coach, an
// invaller with the coach label. Their bands on Vandaag (the tile Coaching),
// the band's set, a remark on a take (tried on the screen: Opmerking hier opens
// the remark at that moment, nothing is sent), and the lesbrief. No examples of
// money or conversations: a coach sees neither. The band's own set and take
// when there are any, else the examples (design §6.5, real wins).
import { may, nav } from '../core.ts';
import { register, anchors } from '../tourbook.ts';
import { t } from '../i18n.ts';
import { els } from './facts.ts';
import { forget, pick, tapped } from './music.ts';

const set = () => '/setlijsten/' + pick.set;
const take = () => '/opnames/' + pick.take;

anchors['coach-bands'] = () => els('#vToday.active #tCoach');
// The set the chapter stands on (the band's own first set with songs, or the example), else the first row.
anchors['coach-set'] = () => { const own = els(`#vSets.active #lList [data-id="${pick.set}"]`); return own.length ? own : els('#vSets.active #lList [data-id]').slice(0, 1) };
// The remarks of the take; Opmerking hier is what the person taps.
anchors['coach-remarks'] = () => els('#vRec.active #rCms');
anchors['coach-remark'] = () => els('#vRec.active #rCms [data-a=cmnew]');
// Lesbrief itself when Meer is open, else the set's Meer that holds it (a lid's and a coach's).
anchors['coach-lesbrief'] = () => {
  const own = els('#vSets.active #lOptions [data-a=lesbrief]');
  return own.length ? own : els('#vSets.active .objhead .objmore', '#vSets.active [data-a=options]').slice(0, 1);
};

register({
  id: 'coachen',
  name: 'tour.chCoachen',
  roles: ['coach'],
  mock: ['set', 'session', 'songs'],
  steps: [
    { anchor: 'coach-bands', route: '/vandaag', kind: 'kijk', title: 'tour.coach1Title', lead: 'tour.coach1Lead', text: 'tour.coach1Text' },
    { anchor: 'coach-set', wayfinder: 'setlijsten', route: '/setlijsten', kind: 'kijk', title: 'tour.coach2Title', lead: 'tour.coach2Lead', text: 'tour.coach2Text' },
    { anchor: 'coach-remarks', wayfinder: 'opnames', route: take, kind: 'probeer', title: 'tour.coach3Title', lead: 'tour.coach3Lead', text: 'tour.coach3Text',
      skipIf: () => !pick.take,
      try: { anchor: 'coach-remark', say: 'tour.coach3Try', done: 'tour.coach3Done', until: () => tapped('[data-a=cmnew]') && !!document.querySelector('#vRec.active #rCms textarea') },
      vars: () => ({ hier: t('uiOpnames.opmerkingHier') }),
      // The remark opened on the screen closes with the step; nothing was sent.
      after: () => { document.querySelector<HTMLElement>('#vRec #rCms [data-a=cmcancel]')?.click(); forget() } },
    { anchor: 'coach-lesbrief', route: set, kind: 'kijk', title: 'tour.coach4Title', lead: 'tour.coach4Lead', text: 'tour.coach4Text', skipIf: () => !pick.set,
      // A coach makes the lesbrief (tierrules.go lesbrief: a lid's and a coach's); without the rule the card says who does.
      vars: () => { const w = { meer: t('rail.more'), lesbrief: t('setlist.lesson') }; return { wie: t(may('lesbrief') ? 'tour.coach4You' : 'tour.coach4Lid', w) } } },
  ],
  // Nu echt: his bands on Vandaag, the tile Coaching.
  end: { label: 'tour.coachReal', run: () => nav('/vandaag') },
});
