// Chapter 5 · Samen kiezen (I20 design §3): proposing a song, listening and reacting,
// and a person who decides. The band's own suggestion when there is one; in an empty
// band the example Lantaarn in the real list (on a phone + Liedje and the Suggestie
// filter, F23). A band with songs but no suggestion sees + Liedje, where Voorstellen aan de band is (the layer never draws a list of
// its own above the real one, F22); the example's own page is the real song page.
import { register } from '../tourbook.ts';
import { t } from '../i18n.ts';
import { forget, pick, tapped } from './music.ts';

register({
  id: 'kiezen',
  name: 'tour.chKiezen',
  roles: ['lid'],
  mock: ['songs'],
  steps: [
    { anchor: 'suggestion', then: 'suggestion-filter', route: '/liedjes', kind: 'kijk', title: 'tour.kiezen1Title', lead: 'tour.kiezen1Lead', text: 'tour.kiezen1Text',
      vars: () => ({ suggestie: t('songs.stSuggestie') }) },
    { anchor: 'vote', route: () => '/liedjes/' + pick.suggestion, kind: 'probeer', title: 'tour.kiezen2Title', lead: 'tour.kiezen2Lead', text: 'tour.kiezen2Text',
      // On the example the reaction is answered in the page; on the band's own suggestion nothing is sent.
      try: { anchor: 'vote', say: 'tour.kiezen2Try', done: 'tour.kiezen2Done', until: () => tapped('[data-kz-vote]') },
      after: forget },
    { anchor: 'decide', route: () => '/liedjes/' + pick.suggestion, kind: 'kijk', title: 'tour.kiezen3Title', lead: 'tour.kiezen3Lead', text: 'tour.kiezen3Text',
      vars: () => ({ uitzoeken: t('songs.stUitzoeken') }) },
  ],
  end: { label: 'tour.kiezenReal', run: () => { void import('../kiezen.ts').then(m => m.proposeSong()) } },
});
