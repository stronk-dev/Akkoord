// Chapter 2 · Liedjes erin (I20 design §3): for whoever may add songs. No examples:
// on an empty list the way in is itself the lesson (2.1), and the sample songs (2.4)
// are offered only there.
import { $ } from '../core.ts';
import { register } from '../tourbook.ts';
import { t } from '../i18n.ts';
import { forget, tapped } from './music.ts';

register({
  id: 'liedjes',
  name: 'tour.chLiedjes',
  roles: ['lid'],
  steps: [
    { anchor: 'add', route: '/liedjes', kind: 'kijk', title: 'tour.liedjes1Title', lead: 'tour.liedjes1Lead', text: 'tour.liedjes1Text' },
    { anchor: 'add', route: '/liedjes', kind: 'probeer', title: 'tour.liedjes2Title', lead: 'tour.liedjes2Lead', text: 'tour.liedjes2Text',
      // The menu of + Liedje is open: every way in, Hele map of zip among them. Nothing is added.
      try: { anchor: 'add', until: () => tapped('#sAdd') && !!document.querySelector('.pop [data-ci]'), say: 'tour.liedjes2Try', done: 'tour.liedjes2Done' },
      after: forget },
    { anchor: 'song-one', route: '/liedjes', kind: 'kijk', title: 'tour.liedjes3Title', lead: 'tour.liedjes3Lead', text: 'tour.liedjes3Text',
      vars: () => ({ uitzoeken: t('songs.stUitzoeken') }) },
    { anchor: 'song-samples', route: '/liedjes', kind: 'kijk', title: 'tour.liedjes4Title', lead: 'tour.liedjes4Lead', text: 'tour.liedjes4Text' },
  ],
  // Nu echt: Verhuizen naar Akkoord, empty, in the band itself.
  end: { label: 'tour.liedjesReal', run: () => { ($('sBulk') as HTMLButtonElement | null)?.click() } },
});
