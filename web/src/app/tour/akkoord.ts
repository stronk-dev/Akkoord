// Chapter 1 · Zo werkt Akkoord (I20 design §3): Vandaag, the song's round,
// where everything is. For everyone who plays in a band.
import { register, anchors } from '../tourbook.ts';
import { moreTabs } from '../tiers.ts';
import { locale, t } from '../i18n.ts';

const shown = (e: Element) => (e as HTMLElement).getClientRects().length > 0;
const label = (a: HTMLElement) => [...a.childNodes].filter(n => n.nodeType === Node.TEXT_NODE).map(n => n.textContent).join('').trim();
const list = (names: string[]) => new Intl.ListFormat(locale(), { type: 'conjunction' }).format(names);

// Vandaag: the top tile in reading order (phone); the heading with what waits (desk).
anchors['vandaag-top'] = () => {
  const tiles = [...document.querySelectorAll<HTMLElement>('#vToday.active .tile')].filter(shown)
    .sort((a, b) => a.getBoundingClientRect().top - b.getBoundingClientRect().top || a.getBoundingClientRect().left - b.getBoundingClientRect().left);
  const kop = document.querySelector<HTMLElement>('#vToday.active header.tkop');
  const first = tiles[0] ? [tiles[0]] : [];
  return matchMedia('(max-width:700px)').matches || !kop ? first : [kop];
};
// Liedjes: the status of the top three songs.
anchors['status'] = () => [...document.querySelectorAll<HTMLElement>('#vSongs.active #sList [data-tour~="status"]')].filter(shown).slice(0, 3);

register({
  id: 'akkoord',
  name: 'tour.chAkkoord',
  roles: ['lid', 'invaller', 'coach'],
  mock: ['songs'],
  steps: [
    { anchor: 'vandaag-top', route: '/vandaag', kind: 'kijk', title: 'tour.akkoord1Title', lead: 'tour.akkoord1Lead', text: 'tour.akkoord1Text' },
    { anchor: 'status', route: '/liedjes', kind: 'kijk', title: 'tour.akkoord2Title', lead: 'tour.akkoord2Lead', text: 'tour.akkoord2Text',
      // The statuses by the names the app shows.
      vars: () => ({ suggestie: t('songs.stSuggestie'), uitzoeken: t('songs.stUitzoeken'), oefenen: t('songs.stOefenen'), klaar: t('songs.stKlaar') }) },
    { anchor: 'nav', then: 'who', route: '/vandaag', kind: 'kijk', title: 'tour.akkoord3Title', lead: 'tour.akkoord3Lead', text: 'tour.akkoord3Text',
      desk: { lead: 'tour.akkoord3LeadDesk', text: 'tour.akkoord3TextDesk' },
      // The real tabs: the bar on a phone, and what Meer holds (the bar's third slot can change).
      vars: () => ({
        bar: list([...document.querySelectorAll<HTMLElement>('nav.rail a[data-nav]')].filter(a => a.offsetWidth).map(label)),
        more: list(moreTabs().map(label)),
        meer: t('rail.more'), ik: t('rail.ik'),
      }) },
  ],
});
