import { $, api, app, esc, full, load, owner, store, toast, band } from './core.ts';
import { state, type Thread } from './threads.ts';
import { icon } from './icons.ts';
import { ago, isoLocal } from './quorum.ts';
import { commitmentPath, commitmentLabel, type Commitment } from './destinations.ts';
import { noticeHtml, visitNotice, type Notice } from './talkview.ts';

interface Learn { song:number; title:string; done:boolean; reference?:number }
import type { WorkItem as Work } from '../music/practice.ts';
const startKey = () => 'akkoord.start.' + owner();
export const startToday = () => !!app.me && full() && load(startKey(), false);
let render = 0;
const date = new Intl.DateTimeFormat('nl-NL',{weekday:'short',day:'numeric',month:'short'});
const empty = (text:string) => `<p class="small">${esc(text)}</p>`;
const link = (href:string,label:string,hint='',extra='') => `<a class="jdrow" href="${esc(href)}" ${extra}><span><b>${esc(label)}</b>${hint ? `<small>${esc(hint)}</small>` : ''}</span>${icon('right')}</a>`;
const panel = (id:string, title:string, url:string, more:string) => `<section class="jcard">
  <div class="jhead"><h3>${title}</h3><a href="${url}">${more}</a></div>
  <div id="${id}" aria-live="polite">${empty('Laden…')}</div></section>`;

/** Only read personal data while the signed-in member has this view open.
 * Opening the overview must not mark the planner, messages or notices seen. */
export async function showToday() {
  const who = owner(), turn = ++render, root = $('vToday');
  document.title = 'Vandaag · Akkoord';
  if (!app.me || !full()) { root.innerHTML = empty('Log in om je overzicht te bekijken.'); return }
  const now = new Date(), end = new Date(now);
  end.setDate(now.getDate()+90);
  const from = isoLocal(now);
  root.innerHTML = `<div class="jdwrap">
    <div class="jhead"><div><span class="small">${esc(date.format(now))} · ${esc(app.me.workspace.name)}</span><h2>Vandaag</h2></div>
      <button class="sm" id="jdRefresh">Vernieuwen</button></div>
    <div class="jdgrid">
      ${panel('jdNext','Eerstvolgende afspraken','/ik/agenda','Mijn agenda')}
      ${panel('jdRequests','Te beantwoorden','/overleg/inbox','Inbox')}
      ${panel('jdLearn','Oefenen','/oefenen?lijst=1','Werklijst')}
      ${panel('jdRecent','Recente activiteit','/overleg','Overleg')}
    </div>
    <label class="jdstart"><input type="checkbox" id="jdStart"${startToday() ? ' checked' : ''}> Open Vandaag bij het starten op dit apparaat voor deze band</label>
  </div>`;
  $('jdRefresh').onclick = () => void showToday();
  $('jdStart').onchange = e => {
    const box = e.target as HTMLInputElement;
    if (!store(startKey(),box.checked)) { box.checked = !box.checked; toast('Voorkeur bewaren lukte niet.') }
  };
  const active = () => turn === render && who === owner() && root.classList.contains('active');
  const get = <T>(path:string) => api<T>('GET',path,undefined,true);
  const schedule = get<Commitment[]>(`/api/me/agenda?from=${from}&to=${isoLocal(end)}`).then(r => {
    if (!active()) return;
    const upcoming = r.ok ? r.j.filter(e => e.state !== 'geschrapt').slice(0,4) : [];
    $('jdNext').innerHTML = !r.ok ? empty('Agenda niet bereikbaar.') : upcoming.map(e => {
      const label = date.format(new Date(e.day+'T12:00'))+' · '+(e.start || e.part);
      const rehearsal = e.slug === band() && !e.source && e.kind === 'repetitie';
      return link(commitmentPath(e),label,[e.band,commitmentLabel(e),e.state !== 'bevestigd' && e.state].filter(Boolean).join(' · '),e.source ? '' : 'data-band-link') +
        (rehearsal ? `<a class="btn sm" href="/repetitie/${e.id}">Repetitie voorbereiden</a>` : '');
    }).join('') || empty('De komende drie maanden staat er nog niets gepland.');
  });
  const practice = Promise.all([get<{items:Learn[]}>('/api/leerlijst'),get<{work:Work[]}>('/api/practice?today='+from)]).then(async ([l,w]) => {
    if (!active()) return;
    const mine = w.ok ? (w.j.work || []).filter(it => !it.done).slice(0,3) : [];
    const learn = l.ok ? l.j.items.filter(it => !it.done).slice(0,3) : [];
    const songs = mine.length ? await get<{id:number;title:string}[]>('/api/songs') : null;
    if (!active()) return;
    const names = new Map((songs?.ok ? songs.j : []).map(s => [s.id,s.title]));
    const work = mine.map(it=>link(!it.song||it.change ? '/oefenen?item='+it.id :
      '/liedjes/'+it.song+(it.section ? '?oefen='+encodeURIComponent(it.section) : ''),it.song ? names.get(it.song)||'Liedje' : it.collection||'Collectie',
      [it.part_label,it.section,it.change?.replace('>',' → ')].filter(Boolean).join(' · ') || 'Werklijst')).join('');
    $('jdLearn').innerHTML = (learn.length ? link('/band/leerlijst','Mijn leerlijst',learn.map(it=>it.title).join(' · ')) : '') + work ||
      empty(w.ok && (l.ok || l.status===404) ? 'Voeg een liedje of sectie toe aan je werklijst.' : 'Werklijst niet bereikbaar.');
  });
  const updates = Promise.all([get<Notice[]>('/api/notices'), get<{id:number;band:string;instrument:string;day:string;answer:string;picked:boolean}[]>('/api/invaller/vragen'),get<{incoming:unknown[]}>('/api/me/privacy'),get<Thread[]>('/api/threads')]).then(([r,q,privacy,threads])=>{
    if (!active()) return;
    const notices = r.ok ? r.j : [];
    const requests = notices.filter(n=>!n.read && ['approval','scene-request','connect','scene-wbw'].includes(n.kind));
    const list = (items:Notice[]) => items.slice(0,5).map(n=>`<button class="jdrow" data-notice="${n.id}"><span>${noticeHtml(n)}<small>${esc([n.home,ago(Date.now()-n.at)].filter(Boolean).join(' · '))}</small></span>${icon('right')}</button>`).join('');
    const asks = q.ok ? q.j.filter(i=>!i.answer && !i.picked).map(i=>link('/ik/muzikantkaart?vraag='+i.id,i.band+' · '+i.instrument,i.day)).join('') : '';
    const count = privacy.ok ? privacy.j.incoming?.length || 0 : 0;
    const contacts = count ? link('/ik/privacy#pvIn', count === 1 ? '1 contactverzoek' : count + ' contactverzoeken','Beantwoorden in Privacy') : '';
    const votes = threads.ok ? threads.j.filter(t => state(t)==='open' && !t.votes?.some(v => v.member===app.me?.id)) : [];
    const decisions = votes.slice(0,3).map(t=>link('/overleg/'+t.id,t.title,'Stemmen · '+app.me?.workspace.name)).join('');
    $('jdRequests').innerHTML = contacts + asks + decisions + list(requests) || empty(r.ok && q.ok && privacy.ok && threads.ok ? 'Geen nieuwe verzoeken.' : 'Verzoeken niet bereikbaar.');
    $('jdRecent').innerHTML = list(notices.filter(n=>!requests.includes(n))) || empty(r.ok ? 'Nog geen meldingen.' : 'Meldingen niet bereikbaar.');
    root.querySelectorAll<HTMLButtonElement>('[data-notice]').forEach(b=>b.onclick=()=>{
      const n = notices.find(n=>n.id===Number(b.dataset.notice));
      if(n) void visitNotice(n);
    });
  });
  await Promise.all([schedule,practice,updates]);
}
