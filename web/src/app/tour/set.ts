// Chapter 6 · De set en het podium (I20 design §3): a setlist, its order and keys,
// Podium, Samen, paper and a Lesbrief. The band's own first set, or the example
// "Voorbeeld: Café" in an empty band.
import { $ } from '../core.ts';
import { register } from '../tourbook.ts';
import { forget, pick, settle, tapped } from './music.ts';

const set = () => '/setlijsten/' + pick.set;

register({
  id: 'set',
  name: 'tour.chSet',
  roles: ['lid', 'invaller', 'coach'],
  mock: ['set', 'songs'],
  steps: [
    { anchor: 'set-row', wayfinder: 'setlijsten', route: '/setlijsten', kind: 'kijk', title: 'tour.set1Title', lead: 'tour.set1Lead', text: 'tour.set1Text' },
    { anchor: 'set-key', route: set, kind: 'probeer', title: 'tour.set2Title', lead: 'tour.set2Lead', text: 'tour.set2Text',
      try: { anchor: 'set-key', say: 'tour.set2Try', done: 'tour.set2Done', until: () => tapped('#vSets [data-a=keyopen], #vSets [data-a=up], #vSets [data-a=dn]') },
      after: () => { forget(); document.querySelector('#vSets .pop, .pop.ctx')?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })) } },
    { anchor: 'set-stage', route: set, kind: 'probeer', title: 'tour.set3Title', lead: 'tour.set3Lead', text: 'tour.set3Text',
      // Podium fills the screen; the step's end closes it again.
      try: { anchor: 'set-stage', say: 'tour.set3Try', done: 'tour.set3Done', until: () => !!document.querySelector('#stage:not([hidden])') },
      after: () => { forget(); if (!$('stage').hidden) void import('../songs.ts').then(m => m.closeStage()) } },
    { anchor: 'samen', route: () => pick.set ? set() : '/setlijsten', kind: 'kijk', title: 'tour.set4Title', lead: 'tour.set4Lead', text: 'tour.set4Text' },
    { anchor: 'set-more', route: set, kind: 'kijk', title: 'tour.set5Title', lead: 'tour.set5Lead', text: 'tour.set5Text' },
  ],
  // Nu echt: Nieuwe setlijst, ready to press (pressing it makes the set at once, so the person does).
  end: { label: 'tour.setReal', run: () => settle('/setlijsten', 'lNew') },
});
