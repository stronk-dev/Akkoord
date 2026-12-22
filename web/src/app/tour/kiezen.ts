// Chapter 5 · Samen kiezen (I20 design §3): proposing a song, listening and reacting,
// and a person who decides. The band's own suggestion when there is one; else the
// example Lantaarn, in a frame of its own above a real list (§6.5).
import { api } from '../core.ts';
import { exampleFrame } from '../tourmock.ts';
import { hooks, register } from '../tourbook.ts';
import { t } from '../i18n.ts';
import { EX } from '../tourmockdata.ts';
import { forget, pick, tapped } from './music.ts';

register({
  id: 'kiezen',
  name: 'tour.chKiezen',
  roles: ['lid'],
  mock: ['songs'],
  steps: [
    { anchor: 'suggestion', route: '/liedjes', kind: 'kijk', title: 'tour.kiezen1Title', lead: 'tour.kiezen1Lead', text: 'tour.kiezen1Text',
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

// A band with songs but no suggestion: the example suggestion in its frame above the real list.
hooks.begin.push(async c => {
  if (c.id !== 'kiezen' || pick.suggestion !== EX.lantaarn) return;
  const r = await api<{ id: number }[]>('GET', '/api/songs', undefined, true);
  if (r.ok && r.j.length && !r.j.some(s => s.id === EX.lantaarn)) exampleFrame('suggestie');
});
