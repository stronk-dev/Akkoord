// Personal overview of the Scene. Keep editing and decisions with the
// existing post, event or planner. An invitation to play can be answered here.
import { api, esc, settings, setSetting, homeOnly, owner } from './core.ts';
import { forumNews } from './pleinen.ts';
import { t } from './i18n.ts';
import { type Question, showQuestions } from './invaller.ts';
import { type MomentCard, mountMoment } from './moments.ts';

interface Step { title: string; path: string; hint: string; action: string }
interface Overview { waiting: Step[]; calls: Step[]; questions?: Question[]; week: Step[]; region: string; tip?: MomentCard }
const rows = (items: Step[]) => items.map(x => `<a class="fyrow" href="${esc(x.path)}"><span><b>${esc(x.title)}</b>
  ${x.hint ? `<span class="small">${esc(x.hint)}</span>` : ''}</span><span class="fyaction">${esc(x.action)} ›</span></a>`).join('');

export async function showForYou(main: HTMLElement) {
  document.title = 'Voor jou · Scene · Akkoord';
  const who = owner(), everywhere = !!settings.sceneEverywhere;
  const r = await api<Overview>('GET', '/api/scene/voorjou' + (everywhere ? '?overal=1' : ''));
  if (!main.isConnected || owner() !== who) return;
  if (!r.ok) {
    main.innerHTML = '<p>Voor jou laden lukte niet. <button class="sm">Opnieuw</button></p>';
    main.querySelector('button')!.onclick = () => showForYou(main);
    return;
  }
  const d = r.j;
  const waiting = d.waiting.length || d.questions?.length;
  const home = homeOnly();
  main.innerHTML = `<div id="scForYou">
    <div>
      ${waiting ? `<section id="scWait"><h2>Wacht op jou</h2><div id="ivQuestions" hidden></div>${rows(d.waiting)}</section>` : ''}
      <section id="scForum" hidden></section>
      ${d.calls.length ? `<section id="scCalls"><h2>Jouw oproepen</h2>${rows(d.calls)}</section>` : ''}
      ${d.tip ? '<section><h2>Tips</h2><div id="scTip"></div></section>' : ''}
    </div>
    <section id="scWeek">
      <h2>Deze week${d.region && !everywhere ? ' in je regio' : ''}</h2>
      ${d.region ? `<div class="seg" role="group" aria-label="Regio">
        <button data-all="0" aria-pressed="${!everywhere}" class="${!everywhere ? 'on' : ''}">${esc(d.region)}</button>
        <button data-all="1" aria-pressed="${everywhere}" class="${everywhere ? 'on' : ''}">Overal</button></div>`
        : '<p class="small">Overal · <a href="/ik/muzikantkaart">Kies je regio op je Muzikantkaart</a></p>'}
      ${rows(d.week) || `<p>Deze week nog geen passende ${home ? 'oproepen' : 'oproepen of avonden'}.</p>`}
      <div class="row">
        ${home || !d.week.length ? '<a class="btn" href="/scene/prikbord">Alle oproepen</a>' : ''}
        ${home ? '' : '<a class="btn" href="/scene/agenda">Spelen · Alle avonden</a>'}
      </div>
    </section>
  </div>`;
  const forum = main.querySelector<HTMLElement>('#scForum')!;
  const drawNews = () => {
    const news = forumNews();
    forum.hidden = !news.length;
    forum.innerHTML = news.length ? `<h2>${t('talk.forumNews')}</h2>${rows(news.slice(0,3).map(n => ({
      title: n.title, path: n.path, hint: [n.audience,n.by].filter(Boolean).join(' · '), action: t('set.open'),
    })))}
      ${news.length > 3 ? `<a class="btn" href="/overleg/inbox?groep=Pleinen">${t('talk.allForumNews')}</a>` : ''}` : '';
    forum.parentElement!.hidden = !waiting && !d.calls.length && !d.tip && !news.length;
  };
  forum.addEventListener('refresh', drawNews);
  drawNews();
  if (d.questions?.length) void showQuestions(main.querySelector<HTMLElement>('#ivQuestions')!, d.questions);
  if (d.tip) mountMoment(main.querySelector<HTMLElement>('#scTip')!, d.tip);
  for (const b of main.querySelectorAll<HTMLButtonElement>('#scWeek [data-all]')) b.onclick = () => {
    if (everywhere === (b.dataset.all === '1')) return;
    setSetting('sceneEverywhere', !everywhere);
    void showForYou(main);
  };
}
