// Chapter 7 · Opnemen en terugluisteren (I20 design §3): recording a rehearsal (the
// card only shows the way: the microphone starts only from the real button), the
// session in takes, yours until you share it, and listening back, with the sound
// of Oh Susanna among the examples, after the person's tap.
import { register } from '../tourbook.ts';
import { forget, pick, settle, tapped } from './music.ts';

const take = () => '/opnames/' + pick.take;

register({
  id: 'opnemen',
  name: 'tour.chOpnemen',
  roles: ['lid', 'coach'],
  mock: ['session', 'songs'],
  steps: [
    { anchor: 'rec-add', wayfinder: 'opnames', route: '/opnames', kind: 'kijk', title: 'tour.opnemen1Title', lead: 'tour.opnemen1Lead', text: 'tour.opnemen1Text' },
    { anchor: 'rec-whole', route: '/opnames', kind: 'kijk', title: 'tour.opnemen2Title', lead: 'tour.opnemen2Lead', text: 'tour.opnemen2Text' },
    { anchor: 'rec-share', route: take, kind: 'kijk', title: 'tour.opnemen3Title', lead: 'tour.opnemen3Lead', text: 'tour.opnemen3Text' },
    { anchor: 'rec-play', then: 'rec-work', route: take, kind: 'probeer', title: 'tour.opnemen4Title', lead: 'tour.opnemen4Lead', text: 'tour.opnemen4Text',
      try: { anchor: 'rec-play', say: 'tour.opnemen4Try', done: 'tour.opnemen4Done', until: () => tapped('#rPlay') },
      // The take the person started stops with the step (an example's sound stops in forget).
      after: () => { if (tapped('#rPlay')) void import('../recplayer.ts').then(m => { if (m.loaded()) m.closePlayer() }); forget() } },
  ],
  // Nu echt: Opnames with its Toevoegen form; no microphone until the person chooses to record.
  end: { label: 'tour.opnemenReal', run: () => settle('/opnames', 'rNew', true) },
});
