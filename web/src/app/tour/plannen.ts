// Chapter 8 · Plannen (I20 design §3): the band's agenda, picking a date,
// Kom je?, what the evening holds, many days at once. In an empty band the
// example rehearsal and gig stand in (design §6.2); Kom je? on an example is
// answered in the browser only (tourmock.ts), on a real date it is a kijk
// step and Nu echt answers it for real. Button names are read from the app's
// own keys, so a renamed button renames the text (builder rule 5).
import { register, anchors, hooks } from '../tourbook.ts';
import { closeInspector, nav } from '../core.ts';
import { t } from '../i18n.ts';
import { afspraakPath } from '../afspraakpure.ts';
import { look, example, phone, today, month, shown, first, lid } from './bandlook.ts';

const komDate = () => look.rehearsal ?? look.gig;
/** Kom je? of date id (I09): the day sheet's answers when it is open on that date, else the page's line that opens it. */
export const komAnchor = (id: number) => first(`#insp:not([hidden]) #inspB .plkom[data-ev="${id}"] [data-tour~="komje"]`, '#vAfspraak.active [data-b="kom"] .afkomline');
/** Leaving the step: the day sheet the try opened closes. */
export const closeKom = () => { if (!document.getElementById('insp')?.hidden) closeInspector() };
let answered = false;
addEventListener('akkoord-tour-local', e => { if ((e as CustomEvent).detail?.path === '/api/planner/availability') answered = true });

// 8.1: the next date in Komend (phone) or its day in Maand (desk).
anchors['plan-date'] = () => {
  const e = komDate();
  if (!e) return [];
  return phone() ? shown(document.querySelectorAll(`#vAgenda.active #agList li.agrow[data-gig="${e.id}"]`)).slice(0, 1)
    : shown(document.querySelectorAll(`#vPlan.active #plGrid .pday[data-day="${e.day}"]`));
};
// 8.3: Kom je? on the date's own page. Its one home is the day sheet (I09): the
// page's Kom je? line opens it over the page, and the answer is given there.
// The ring stands on the line, and on the sheet's answers once it is open.
anchors['plan-kom'] = () => komAnchor(komDate()?.id ?? 0);
// 8.4: the Repetitieplan and Wat we nodig hebben of the rehearsal.
anchors['plan-evening'] = () => shown(document.querySelectorAll('#vAfspraak.active [data-b="agenda"], #vAfspraak.active [data-b="needs"]'));

const names = () => ({
  komend: t('agenda.upcoming'), maand: t('agenda.month'), voorstel: t('firstday.proposal'), bevestigd: t('firstday.firm'),
  plannen: t('firstday.plan'), herinner: t('firstday.remind'), komje: t('agenda.answerLink'), antwoorden: t('onehome.answer'), kan: t('agenda.can'),
  plan: t('firstday.programme'), nodig: t('daypanel.gear'), meerdere: t('firstday.range'), mijnagenda: t('firstday.myCalendar'), koppel: t('firstday.subscribe'),
});

register({
  id: 'plannen',
  name: 'tour.chPlannen',
  roles: ['lid'],
  mock: ['events'],
  steps: [
    { anchor: 'plan-date', kind: 'kijk', title: 'tour.plannen1Title', lead: 'tour.plannen1Lead', text: 'tour.plannen1Text', vars: names,
      route: () => { const e = komDate(); return phone() || !e ? '/agenda' : `/planner/${month(e.day)}` } },
    // Today's month: /planner alone keeps the month step 8.1 opened, which lacks today near a year's end.
    { anchor: 'calendar', route: () => `/planner/${month(today())}`, kind: 'kijk', title: 'tour.plannen2Title', lead: 'tour.plannen2Lead', text: 'tour.plannen2Text', vars: names },
    // Kom je? on an example: tap Kan, the example answers in the browser.
    { anchor: 'plan-kom', kind: 'probeer', title: 'tour.plannen3Title', lead: 'tour.plannen3Lead', text: 'tour.plannen3Text', vars: names,
      route: () => afspraakPath(komDate()?.id ?? 0), skipIf: () => !example(komDate()),
      try: { anchor: 'plan-kom', until: () => answered, say: 'tour.plannen3Say', done: 'tour.plannen3Done' }, after: closeKom },
    // Kom je? on a real date: look, and answer for real with Nu echt.
    { anchor: 'plan-kom', kind: 'kijk', title: 'tour.plannen3Title', lead: 'tour.plannen3Lead', text: 'tour.plannen3Text', vars: names,
      route: () => afspraakPath(komDate()?.id ?? 0), skipIf: () => !komDate() || example(komDate()) },
    { anchor: 'plan-evening', kind: 'kijk', title: 'tour.plannen4Title', lead: 'tour.plannen4Lead', text: 'tour.plannen4Text', vars: names,
      route: () => afspraakPath(look.rehearsal?.id ?? 0), skipIf: () => !look.rehearsal },
    { anchor: 'meerdere-dagen', route: '/planner', kind: 'kijk', title: 'tour.plannen5Title', lead: 'tour.plannen5Lead', text: 'tour.plannen5Text', vars: names },
  ],
  // Nu echt: a real date asks Kom je? (answer it there); a band without one plans its first rehearsal.
  end: {
    get label() { const e = komDate(); return e && !example(e) ? 'tour.plannenRealAnswer' : 'tour.plannenRealPlan' },
    run: () => {
      const e = komDate();
      if (e && !example(e)) nav(afspraakPath(e.id) + '?kom=1');
      else nav(`/planner?dag=${today()}&plannen=avond`);
    },
    skipIf: () => { const e = komDate(); return !(e && !example(e)) && !lid() },
  },
});

// A new chapter run: nothing answered yet.
hooks.begin.push(c => { if (c.id === 'plannen') answered = false });
