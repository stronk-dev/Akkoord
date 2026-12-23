// Chapter 12 · Overleg (I20 design §3): the channels, a Mededeling, a
// proposal (12.3: try Ja on a suggested song, the example Lantaarn in an
// empty band; a change proposal has no vote, so it is named, not tried),
// keeping up without noise. For lids. In an empty
// band the channel Algemeen and the topics show examples (talk, F11).
import { register, anchors, hooks } from '../tourbook.ts';
import { api, nav } from '../core.ts';
import { t } from '../i18n.ts';
import { onTap, wasTapped } from './facts.ts';

const shown = (e: Element) => (e as HTMLElement).getClientRects().length > 0;
const phone = () => matchMedia('(max-width:700px)').matches;
const all = (sel: string) => [...document.querySelectorAll<HTMLElement>(sel)].filter(shown);

/** The band's channel Algemeen (the first band channel when it was renamed), read when the chapter starts. */
let algemeen = 0;
export async function bandChannel(): Promise<number> {
  const r = await api<{ id: number; title: string; scope: string; archived_at?: number }[]>('GET', '/api/convs?kind=channel', undefined, true);
  const band = r.ok ? r.j.filter(c => c.scope === 'band' && !c.archived_at).sort((a, b) => a.id - b.id) : [];
  return (band.find(c => c.title === 'Algemeen') ?? band[0])?.id ?? 0;
}
hooks.begin.push(async c => { if (c.id === 'overleg') algemeen = await bandChannel() });
const channel = () => algemeen ? '/overleg/' + algemeen : '/overleg/kanalen';

// The band's channels in the side list (not one-on-ones, not another band's space).
anchors['overleg-kanalen'] = () => all('#vTalk.active .tkside a.tch[data-conv]:not([data-direct]):not(.sub)');
// Mededeling beside the text box; then the Mededeling at the top of the channel (or the button again).
anchors['overleg-mededeling'] = () => all('#vTalk.active .cvf .cvtb[data-a=announce]');
anchors['overleg-mededeling-bericht'] = () => { const m = all('#vTalk.active .cvm.ann'); return m.length ? [m[0]] : anchors['overleg-mededeling']() };
// A proposal with a deadline in Onderwerpen en voorstellen.
anchors['overleg-voorstel'] = () => {
  const rows = all('#bTalk .tkl > li').filter(li => li.querySelector('.tkrow'));
  const prop = rows.filter(li => li.querySelector('.tkpoll') || (li.querySelector('.tkm b')?.textContent ?? '').startsWith(t('uiOverleg.voorstel')));
  return (prop.length ? prop : rows).slice(0, 1);
};
// 12.3 (coordinator's decision): a suggested song you vote on (Ja · Nee · Maakt niet uit), the
// example Lantaarn first; without one (a band whose topics hold none), the kijk step below shows the list.
const votable = () => all('#bTalk .tkl > li.tkpl').filter(li => li.querySelector('.tkquick [data-vote=ja]'));
const voteRow = () => { const v = votable(); return (v.find(li => li.querySelector('.vbchip')) ?? v[0]) };
anchors['overleg-stem'] = () => { const li = voteRow(); return li ? [li] : [] };
anchors['overleg-stem-ja'] = () => { const b = voteRow()?.querySelector<HTMLElement>('.tkquick [data-vote=ja]'); return b ? [b] : [] };
anchors['overleg-voorstel-kijk'] = () => votable().length ? [] : anchors['overleg-voorstel']();
onTap('overleg-ja', '#bTalk .tkquick [data-vote=ja]');
anchors['overleg-bel'] = () => all('#noticeBtn');
anchors['overleg-stil'] = () => all('#vTalk.active #tMute');

register({
  id: 'overleg',
  name: 'tour.chOverleg',
  roles: ['lid'],
  mock: ['talk'],
  steps: [
    { anchor: 'overleg-kanalen', route: () => phone() ? '/overleg/kanalen' : channel(), kind: 'kijk',
      title: 'tour.overleg1Title', lead: 'tour.overleg1Lead', text: 'tour.overleg1Text' },
    { anchor: 'overleg-mededeling', then: 'overleg-mededeling-bericht', route: channel, kind: 'kijk',
      title: 'tour.overleg2Title', lead: 'tour.overleg2Lead', text: 'tour.overleg2Text', vars: () => ({ mededeling: t('uiOverleg.mededeling') }) },
    { anchor: 'overleg-stem', route: '/overleg/onderwerpen', kind: 'probeer',
      title: 'tour.overleg3Title', lead: 'tour.overleg3Lead', text: 'tour.overleg3Text',
      // Ja on the example answers in the page (tourmock.ts), on the band's own suggestion it is shown and never sent.
      try: { anchor: 'overleg-stem-ja', say: 'tour.overleg3Try', done: 'tour.overleg3Done',
        until: () => wasTapped('overleg-ja') && !!document.querySelector('#bTalk .tkquick [data-vote=ja][aria-pressed=true]') },
      vars: () => ({ voorstel: t('setlist.proposal') }) },
    { anchor: 'overleg-voorstel-kijk', route: '/overleg/onderwerpen', kind: 'kijk',
      title: 'tour.overleg3Title', lead: 'tour.overleg3Lead', text: 'tour.overleg3Text',
      vars: () => ({ voorstel: t('setlist.proposal') }) },
    { anchor: 'overleg-bel', then: 'overleg-stil', route: channel, kind: 'kijk',
      title: 'tour.overleg4Title', lead: 'tour.overleg4Lead', text: 'tour.overleg4Text',
      vars: () => ({ stil: t('context.silent'), gemist: t('firstday.catchUp'), bericht: t('firstcard.message') }) },
  ],
  // Nu echt: the real Algemeen, the text box ready.
  end: { label: 'tour.overlegReal', run: async () => {
    // After a page load (the examples were cleared) the channel is looked up again.
    algemeen ||= await bandChannel();
    nav(channel());
    for (let k = 0; k < 40; k++) {
      const box = document.querySelector<HTMLTextAreaElement>('#vTalk.active .cvf textarea');
      if (box) { box.focus(); return }
      await new Promise(r => setTimeout(r, 100));
    }
  } },
});
