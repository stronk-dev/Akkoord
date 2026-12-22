import { t as uiText, uiAttribute } from './i18n.ts';
import { beginMark } from './beginhier.ts';
import {mountSceneLive} from './scenelive.ts';
// Personal overview of the Scene. Keep editing and decisions with the
// existing post, event or planner. An invitation to play can be answered here.
import { sceneMusic, type Evening } from './scenemaat.ts';
import { installStaffCss } from './staff.ts';
import { recentMusic, type ListenItem } from './luisteren.ts';
import { icon } from './icons.ts';
import { api, esc, settings, setSetting, homeOnly, owner } from './core.ts';
import { forumNews } from './pleinen.ts';
import { t, locale } from './i18n.ts';
import { type Question, showQuestions } from './invaller.ts';
import { type MomentCard, mountMoment } from './moments.ts';

interface Step { title: string; path: string; hint: string; action: string }
interface Welcome { name: string; via: string; until: string; until_day?: string; card: boolean; available: boolean; list: boolean; intro: number; hello: boolean }
interface Overview { music?: ListenItem[]; welcome?: Welcome; waiting: Step[]; calls: Step[]; questions?: Question[]; week: (Step & Evening)[]; more_evenings: Evening[]; next_week: Evening[]; today: string; region: string; tip?: MomentCard }
const rows = (items: Step[]) => items.map(x => `<a class="fyrow" href="${esc(x.path)}"><span><b>${esc(x.title)}</b>
  ${x.hint ? `<span class="small">${esc(x.hint)}</span>` : ''}</span><span class="fyaction">${esc(x.action)} ›</span></a>`).join('');

function welcomeSteps(w: Welcome) {
  const until = w.until_day ? new Date(w.until_day + 'T12:00').toLocaleDateString(locale(), {day:'numeric', month:'long'}) : w.until;
  const step = (ok: boolean, title: string, url: string, label: string) =>
    `<a class="fyrow" href="${url}"><span>${esc(title)}</span><span class="fyaction">${ok ? icon('check') + ' ' + t('firstscene.done') : label + ' ›'}</span></a>`;
  return `<section id="scWelcome">
    <div class="row"><h2>${t('firstscene.welcome')}${w.name ? ', ' + esc(w.name) : ''}</h2><span class="sp"></span><button type="button" id="scWelcomeDone">${t('tour.finish')}</button></div>
    ${w.via ? `<p>${esc(t('firstscene.via', { name:w.via }))}</p>` : ''}
    ${step(w.card, t('firstscene.show'), '/ik/muzikantkaart', t('firstscene.view'))}
    ${step(w.available, t('firstscene.available'), w.card ? '/scene/prikbord/nieuw?soort=beschikbaar' : '/ik/muzikantkaart', w.card ? t('firstchannel.post') : t('firstscene.enable'))}
    ${step(w.list, t('firstguide.free'), '/ik/muzikantkaart#invallerlijst', t('firstsub.list'))}
    ${w.intro ? step(w.hello, t('firstscene.intro'), '/scene/onderwerp/' + w.intro, t('firstscene.write')) : ''}
    ${w.until ? `<details><summary>${esc(t('firstscene.trial',{date:until}))}</summary>
      <p>${t('firstscene.terms')}</p></details>` : ''}
  </section>`;
}

export async function showForYou(main: HTMLElement) {
  document.title = t('firstguide.forYou')+' · Scene · Akkoord';
  const who = owner(), everywhere = !!settings.sceneEverywhere;
  const welcome = settings.sceneWelcome;
  const r = await api<Overview>('GET', '/api/scene/voorjou?overal=' + (everywhere ? '1' : '0') + (welcome ? '&welkom=' + (welcome === 'done' ? '0' : '1') : ''));
  if (!main.isConnected || owner() !== who) return;
  if (r.ok) beginMark('scene'); // Begin hier without a band: Kijk welke jams er zijn
  if (!r.ok) {
    main.innerHTML = `<p>${uiText('uiScene.voorJouLadenLukteNiet')} <button class="sm">${uiText('uiScene.opnieuw')}</button></p>`;
    main.querySelector('button')!.onclick = () => showForYou(main);
    return;
  }
  const d = r.j;
  installStaffCss();
  const waiting = d.waiting.length || d.questions?.length;
  const home = homeOnly();
  const w = d.welcome;
  const complete = w && w.card && w.available && w.list && w.hello;
  if (complete) setSetting('sceneWelcome', 'done');
  else if (w && !welcome) setSetting('sceneWelcome', 'started');
  const intro = w && !complete ? welcomeSteps(w) : '';
  main.innerHTML = `<div id="scForYou">
    <div><section id="scLive" hidden></section>${intro}
      ${waiting ? `<section id="scWait"><h2>${t('firstguide.waiting')}</h2><div id="ivQuestions" hidden></div>${rows(d.waiting)}</section>` : ''}
      ${d.music?.length ? '<section id="scMusic"></section>' : ''}
      <section id="scForum" hidden></section>
      ${d.calls.length ? `<section id="scCalls"><h2>${t('firstscene.calls')}</h2>${rows(d.calls)}</section>` : ''}
      ${d.tip ? `<section><h2>${uiText('uiScene.tips')}</h2><div id="scTip"></div></section>` : ''}
    </div>
    <section id="scWeek">
      <h2><a href="/scene/spelen">${d.region && !everywhere ? t('firstscene.local') : t('firstscene.rhythm')} ›</a></h2>
      ${d.region ? `<div class="seg" role="group" aria-label="${uiAttribute('firstsub.region')}">
        <button data-all="0" aria-pressed="${!everywhere}" class="${!everywhere ? 'on' : ''}">${esc(d.region)}</button>
        <button data-all="1" aria-pressed="${everywhere}" class="${everywhere ? 'on' : ''}">${t('firstguide.anywhere')}</button></div>`
        : `<p class="small">${t('firstguide.anywhere')} · <a href="/ik/muzikantkaart">${t('firstguide.reg')}</a></p>`}
      ${sceneMusic([...d.week, ...d.more_evenings, ...d.next_week], d.today)}
      ${rows(d.week) || `<p>${t('firstscene.noMatch')}</p>`}
      <div class="row">
        ${home || !d.week.length ? `<a class="btn" href="/scene/prikbord">${t('firstscene.board')}</a>` : ''}
        <a class="btn" href="/scene/spelen">${t('firstscene.events')}</a>
      </div>
    </section>
  </div>`;
  mountSceneLive(main.querySelector<HTMLElement>('#scLive')!);
  if (d.music?.length) recentMusic(main.querySelector<HTMLElement>('#scMusic')!, d.music);
  const forum = main.querySelector<HTMLElement>('#scForum')!;
  const drawNews = () => {
    const news = forumNews();
    forum.hidden = !news.length;
    forum.innerHTML = news.length ? `<h2>${t('talk.forumNews')}</h2>${rows(news.slice(0,3).map(n => ({
      title: n.title, path: n.path, hint: [n.audience,n.by].filter(Boolean).join(' · '), action: t('set.open'),
    })))}
      ${news.length > 3 ? `<a class="btn" href="/overleg/inbox?groep=Pleinen">${t('talk.allForumNews')}</a>` : ''}` : '';
    forum.parentElement!.hidden = !intro && !waiting && !d.calls.length && !d.tip && !d.music?.length && !news.length;
  };
  forum.addEventListener('refresh', drawNews);
  drawNews();
  const done = main.querySelector<HTMLButtonElement>('#scWelcomeDone');
  if (done) done.onclick = () => {
    setSetting('sceneWelcome', 'done');
    void showForYou(main);
  };
  if (d.questions?.length) void showQuestions(main.querySelector<HTMLElement>('#ivQuestions')!, d.questions);
  if (d.tip) mountMoment(main.querySelector<HTMLElement>('#scTip')!, d.tip);
  for (const b of main.querySelectorAll<HTMLButtonElement>('#scWeek [data-all]')) b.onclick = () => {
    if (everywhere === (b.dataset.all === '1')) return;
    setSetting('sceneEverywhere', !everywhere);
    void showForYou(main);
  };
}
