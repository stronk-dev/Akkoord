// The conversation component: one implementation for every discussion (a band
// channel, a subject thread, a proposal's discussion, a space channel, a
// shared item's discussion). Messages page in upwards (infinite scroll), stay
// live (topic "talk" plus ?changed=), and carry replies (as a quote), the
// fixed reactions, @mentions, live cards, edit/delete of your own and a
// context menu. Bodies are plain text: convtext.ts escapes and linkifies.
// Who may read what is decided on the server (Store.CanSeeConversation).

import { esc, api, app, toast, arm, copy, onCtx, type CtxItem } from './core.ts';
import { icon } from './icons.ts';
import { onLive } from './live.ts';
import { ago } from './quorum.ts';
import { avatar, rememberAvatars } from './avatar.ts';
import { renderBody, mentionQuery, mentionMatches, insertMention, cardFromHref, mergeMessages, clock, REACTIONS, type CardRef } from './convtext.ts';
import { loadRec, seek, play, setUntil, type PRec } from './recplayer.ts';
import { showScat } from './scat.ts';
import { isoLocal } from './quorum.ts';
import { convCss } from './convcss.ts';

export interface Reaction { key: string; who: string[]; mine?: boolean }
export interface Msg {
  id: number; conv: number; author: number; author_name: string; band?: string; band_id?: number; body: string;
  card?: Card; parent?: number; quote?: { id: number; author: string; body: string; deleted?: boolean }; replies?: number;
  at?: number; end?: number; deleted?: boolean; reactions?: Reaction[]; promoted?: number; section?: string; song?: number;
  event?: number; event_day?: string; created_at: number; edited_at?: number; updated_at: number;
}
export interface Card {
  kind: 'song' | 'setlist' | 'event' | 'recording'; gone?: boolean; unshared?: boolean; id?: number; item?: number; space?: number;
  band?: string; mine?: boolean; view?: string; href?: string; title?: string; artist?: string; key?: string; status?: string;
  songs?: number; event_kind?: string; day?: string; part?: string; start?: string; place?: string; rsvp?: boolean; answer?: string;
  answers?: Record<string, number>; duration?: number; audio?: string; chapter?: { id: string; title: string; start: number; end: number };
}
export interface ConvInfo { id: number; scope: string; kind: string; title: string; space?: number; space_name?: string; archived_at?: number; recording?: number }
export interface Person { id: number; name: string; band?: string; avatar?: number }

export interface ConvOpts {
  /** Extra controls on a message (e.g. "als notitie in het liedje"). */
  extra?: (m: Msg) => string;
  /** A click on [data-a] the component does not know; true when handled. */
  action?: (a: string, m: Msg | undefined, btn: HTMLElement) => Promise<boolean> | boolean;
  /** Something changed that lists elsewhere show (post, delete). */
  changed?: () => void;
  placeholder?: string;
  empty?: string;
}

export interface ConvView { el: HTMLElement; conv(): ConvInfo | null; messages(): Msg[]; redraw(): void; reload(): Promise<void>; destroy(): void }

const views = new Set<View>();
let liveHooked = false;

class View implements ConvView {
  el: HTMLElement;
  id: number;
  o: ConvOpts;
  info: ConvInfo | null = null;
  list: Msg[] = [];
  more = false;
  synced = 0;
  people: Person[] | null = null;
  replyTo: Msg | null = null;
  card: (CardRef & { label: string }) | null = null;
  editing = 0;
  picking = 0; // message whose reaction picker is open
  pending = false;
  loadingOlder = false;
  io: IntersectionObserver | null = null;
  ac: { start: number; q: string; list: Person[]; i: number } | null = null;

  constructor(el: HTMLElement, id: number, o: ConvOpts) { this.el = el; this.id = id; this.o = o }

  conv() { return this.info }
  messages() { return this.list }

  async reload() {
    const r = await api<{ conv: ConvInfo; messages: Msg[]; more: boolean }>('GET', `/api/convs/${this.id}?seen=1`, undefined, true);
    if (!this.el.isConnected) return;
    if (!r.ok) { this.el.innerHTML = `<p class="small">${r.status === 404 ? 'Dit gesprek bestaat niet (meer) of is niet voor jou.' : 'Laden lukte niet.'}</p>`; return }
    this.info = r.j.conv; this.list = r.j.messages; this.more = r.j.more;
    this.track(this.list);
    this.shell();
    this.redraw();
    this.scrollEnd();
  }

  track(ms: Msg[]) {
    for (const m of ms) this.synced = Math.max(this.synced, m.updated_at);
  }

  shell() {
    const c = this.info!, closed = !!c.archived_at;
    this.el.innerHTML = `<div class="cv" data-conv="${c.id}">
      <div class="cvtop"></div>
      <ul class="tkc cvl"></ul>
      ${closed ? `<p class="small cvclosed">${icon('archive')} Gearchiveerd: er kan niets meer bij.</p>` : `<form class="tkf cvf">
        <div class="cvctx" hidden></div>
        <div class="cvta"><textarea name="t" rows="2" maxlength="4000" placeholder="${esc(this.o.placeholder ?? 'Schrijf een bericht… (@naam om iemand te noemen)')}" aria-label="Bericht"></textarea>
          <div class="cvac pop" role="listbox" hidden></div></div>
        <div class="row">${c.scope !== 'aanhang' ? `<button type="button" class="sm" data-a="cardpick" data-tip="Deel een liedje, setlijst, afspraak of opname als kaart">${icon('card')} Kaart</button>` : ''}
          <span class="sp"></span><button class="pri" aria-label="Plaatsen">${icon('send')} Plaatsen</button></div>
        <div class="cvpick" hidden></div>
      </form>`}
    </div>`;
    const ta = this.el.querySelector<HTMLTextAreaElement>('.cvf textarea');
    if (ta) {
      ta.oninput = () => this.autocomplete(ta);
      ta.onkeydown = e => this.keys(e, ta);
      ta.onblur = () => setTimeout(() => { this.ac = null; this.drawAc() }, 150);
    }
  }

  redraw(force = false) {
    const ul = this.el.querySelector<HTMLElement>('.cvl');
    if (!ul || !this.info) return;
    const f = document.activeElement as HTMLElement | null;
    if (!force && (this.editing || (f && ul.contains(f) && f.matches('textarea,select,input')))) { this.pending = true; return }
    this.pending = false;
    const top = this.el.querySelector<HTMLElement>('.cvtop')!;
    top.innerHTML = this.more ? `<button type="button" class="sm cvmore" data-a="older">Oudere berichten</button>` : '';
    ul.innerHTML = this.list.map(m => this.msgHtml(m)).join('') || `<li class="small cvempty">${esc(this.o.empty ?? 'Nog geen berichten.')}</li>`;
    this.io?.disconnect();
    const more = top.querySelector('.cvmore');
    if (more && 'IntersectionObserver' in window) {
      this.io = new IntersectionObserver(es => { if (es.some(e => e.isIntersecting)) this.older() });
      this.io.observe(more);
    }
    this.drawCtx();
  }

  scrollEnd() {
    const ul = this.el.querySelector<HTMLElement>('.cvl');
    const last = ul?.lastElementChild as HTMLElement | null;
    last?.scrollIntoView({ block: 'nearest' });
  }

  msgHtml(m: Msg): string {
    const me = app.me?.id ?? 0, mine = m.author === me && !m.deleted;
    if (this.editing === m.id) return `<li data-c="${m.id}" class="cvm"><form class="tkedit" data-c="${m.id}"><textarea name="t" rows="3" maxlength="4000" aria-label="Bericht">${esc(m.body)}</textarea>
      <div class="row"><button class="sm pri">Opslaan</button><button type="button" class="sm" data-a="ccancel">Annuleren</button></div></form></li>`;
    const people = this.people ?? [];
    const mentioned = !mine && !m.deleted && people.length > 0 && new RegExp('@' + (app.me?.name ?? '\u0000').replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i').test(m.body);
    const head = `<div class="row cvh">${avatar({ id: m.author, name: m.author_name || 'Oud lid' }, 22)}<b>${esc(m.author_name || 'Oud lid')}</b>${m.band ? `<span class="cvband">${esc(m.band)}</span>` : ''}
      ${m.at != null ? `<span class="rtime">${clock(m.at)}</span>` : ''}<span class="small" title="${new Date(m.created_at).toLocaleString('nl-NL')}">${esc(ago(Date.now() - m.created_at))}${m.edited_at ? ', bewerkt' : ''}</span></div>`;
    const quote = m.quote ? `<button type="button" class="cvq" data-a="jump" data-to="${m.quote.id}">${icon('reply')} <b>${esc(m.quote.author)}</b> ${m.quote.deleted ? '<i>verwijderd bericht</i>' : esc(m.quote.body.slice(0, 140))}</button>` : '';
    if (m.deleted) return `<li data-c="${m.id}" class="cvm del">${head}<p class="small"><i>Verwijderd bericht</i></p></li>`;
    const reacts = (m.reactions ?? []).map(r => {
      const def = REACTIONS.find(x => x[0] === r.key);
      return def ? `<button type="button" class="cvr${r.mine ? ' on' : ''}" data-react="${r.key}" aria-pressed="${!!r.mine}" data-tip="${esc(def[2])}: ${esc(r.who.join(', '))}">${icon(def[1])}<span>${r.who.length}</span></button>` : '';
    }).join('');
    const picker = this.picking === m.id ? `<span class="cvrp" role="group" aria-label="Reageer met">${REACTIONS.map(([k, ic, l]) => `<button type="button" class="cvr" data-react="${k}" aria-label="${l}" data-tip="${l}">${icon(ic)}</button>`).join('')}</span>` : '';
    return `<li data-c="${m.id}" class="cvm${mine ? ' mine' : ''}${mentioned ? ' at' : ''}">
      ${head}${quote}
      ${m.body ? `<div class="tkbody">${renderBody(m.body, people, me)}</div>` : ''}
      ${m.card ? cardHtml(m.card, this.info!) : ''}
      <div class="row cva">${reacts}${picker}
        <span class="cvacts"><button type="button" class="lnk" data-a="reply">Reageren</button><button type="button" class="lnk" data-a="reactpick" aria-label="Reactie toevoegen" data-tip="Reactie toevoegen">${icon('smile')}</button>
        ${this.o.extra?.(m) ?? ''}${mine ? `<button type="button" class="sm" data-a="cedit">${icon('pencil')} Bewerken</button><button type="button" class="sm" data-a="cdel">Verwijderen</button>` : ''}</span></div>
    </li>`;
  }

  drawCtx() {
    const box = this.el.querySelector<HTMLElement>('.cvctx');
    if (!box) return;
    const bits: string[] = [];
    if (this.replyTo) bits.push(`<span class="cvchip">${icon('reply')} Antwoord op <b>${esc(this.replyTo.author_name)}</b> <button type="button" class="lnk" data-a="noreply" aria-label="Niet meer antwoorden">${icon('x')}</button></span>`);
    if (this.card) bits.push(`<span class="cvchip">${icon('card')} ${esc(this.card.label)} <button type="button" class="lnk" data-a="nocard" aria-label="Kaart weghalen">${icon('x')}</button></span>`);
    if (this.card?.kind === 'recording' && this.card.chapter && this.info?.scope === 'space') bits.push('<span class="small">Let op: de andere band kan de hele opname beluisteren, niet alleen dit hoofdstuk.</span>');
    box.innerHTML = bits.join('');
    box.hidden = !bits.length;
  }

  async older() {
    if (this.loadingOlder || !this.more || !this.list.length) return;
    this.loadingOlder = true;
    const first = this.list[0].id;
    const r = await api<{ messages: Msg[]; more: boolean }>('GET', `/api/convs/${this.id}/messages?before=${first}&limit=50`, undefined, true);
    this.loadingOlder = false;
    if (!r.ok) return;
    const ul = this.el.querySelector<HTMLElement>('.cvl');
    const anchor = ul?.querySelector<HTMLElement>(`[data-c="${first}"]`), y = anchor?.getBoundingClientRect().top ?? 0;
    this.list = [...r.j.messages, ...this.list];
    this.more = r.j.more;
    this.track(r.j.messages);
    this.redraw(true);
    // Keep what you were reading in place.
    const again = this.el.querySelector<HTMLElement>(`[data-c="${first}"]`);
    if (again) { const dy = again.getBoundingClientRect().top - y; scrollParent(again)?.scrollBy(0, dy) }
  }

  async sync() {
    if (!this.info) return;
    const r = await api<{ messages: Msg[] }>('GET', `/api/convs/${this.id}/messages?changed=${this.synced}`, undefined, true);
    if (!r.ok) { if (r.status === 404) this.reload(); return }
    if (!r.j.messages.length) return;
    const atEnd = this.nearEnd();
    const fresh = r.j.messages.some(m => !this.list.some(x => x.id === m.id) && m.author !== app.me?.id);
    this.list = mergeMessages(this.list, r.j.messages);
    this.track(r.j.messages);
    this.redraw();
    if (atEnd) this.scrollEnd();
    if (fresh && !document.hidden) api('POST', `/api/convs/${this.id}/seen`, undefined, true);
  }

  nearEnd() {
    const ul = this.el.querySelector<HTMLElement>('.cvl'), sp = ul && scrollParent(ul);
    return !sp || sp.scrollHeight - sp.scrollTop - sp.clientHeight < 120;
  }

  async loadPeople() {
    if (this.people) return this.people;
    const r = await api<Person[]>('GET', `/api/convs/${this.id}/people`, undefined, true);
    this.people = r.ok ? r.j : [];
    rememberAvatars(this.people.filter(p => p.avatar).map(p => ({ id: p.id, avatar: p.avatar! })));
    return this.people;
  }

  // ---------- @mention autocomplete ----------
  async autocomplete(ta: HTMLTextAreaElement) {
    const q = mentionQuery(ta.value, ta.selectionStart ?? ta.value.length);
    if (!q) { if (this.ac) { this.ac = null; this.drawAc() } return }
    const ps = await this.loadPeople();
    const list = mentionMatches(ps.filter(p => p.id !== app.me?.id), q.q);
    this.ac = list.length ? { ...q, list, i: 0 } : null;
    this.drawAc();
  }
  drawAc() {
    const box = this.el.querySelector<HTMLElement>('.cvac');
    if (!box) return;
    box.hidden = !this.ac;
    box.innerHTML = this.ac ? this.ac.list.map((p, i) => `<button type="button" role="option" class="${i === this.ac!.i ? 'on' : ''}" aria-selected="${i === this.ac!.i}" data-mention="${i}">${avatar(p, 18)} ${esc(p.name)}${p.band ? ` <span class="small">${esc(p.band)}</span>` : ''}</button>`).join('') : '';
  }
  pickMention(i: number) {
    const ta = this.el.querySelector<HTMLTextAreaElement>('.cvf textarea'), ac = this.ac;
    if (!ta || !ac) return;
    const r = insertMention(ta.value, ac, ac.list[i].name);
    ta.value = r.text; ta.focus(); ta.setSelectionRange(r.caret, r.caret);
    this.ac = null; this.drawAc();
  }
  keys(e: KeyboardEvent, ta: HTMLTextAreaElement) {
    if (this.ac) {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); this.ac.i = (this.ac.i + (e.key === 'ArrowDown' ? 1 : this.ac.list.length - 1)) % this.ac.list.length; this.drawAc(); return }
      if (e.key === 'Enter' || e.key === 'Tab') { e.preventDefault(); this.pickMention(this.ac.i); return }
      if (e.key === 'Escape') { e.preventDefault(); this.ac = null; this.drawAc(); return }
    }
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && matchMedia('(pointer:fine)').matches) { e.preventDefault(); ta.form?.requestSubmit() }
  }

  // ---------- the card picker ----------
  async cardPick() {
    const box = this.el.querySelector<HTMLElement>('.cvpick');
    if (!box) return;
    if (!box.hidden) { box.hidden = true; return }
    box.hidden = false;
    box.innerHTML = '<p class="small">Laden…</p>';
    const from = isoLocal(new Date(Date.now() - 7 * 864e5)), to = isoLocal(new Date(Date.now() + 180 * 864e5));
    const [s, l, p, rc] = await Promise.all([api<any[]>('GET', '/api/songs', undefined, true), api<any[]>('GET', '/api/setlists', undefined, true),
      api<{ events: any[] }>('GET', `/api/planner?from=${from}&to=${to}`, undefined, true), api<any[]>('GET', '/api/recordings', undefined, true)]);
    const opts: { ref: CardRef; label: string; group: string }[] = [];
    for (const x of s.ok ? s.j : []) opts.push({ ref: { kind: 'song', id: x.id }, label: x.title || 'Naamloos', group: 'Liedjes' });
    for (const x of l.ok ? l.j : []) opts.push({ ref: { kind: 'setlist', id: x.id }, label: x.name || 'Setlijst', group: 'Setlijsten' });
    for (const x of p.ok ? p.j.events ?? [] : []) opts.push({ ref: { kind: 'event', id: x.id }, label: `${dayLabel(x.day)} ${x.kind}${x.place ? ', ' + x.place : ''}`, group: 'Planner' });
    for (const x of rc.ok ? rc.j : []) {
      if (x.state === 'uploading') continue;
      opts.push({ ref: { kind: 'recording', id: x.id }, label: x.name || 'Opname', group: 'Opnames' });
      for (const ch of x.chapters ?? []) opts.push({ ref: { kind: 'recording', id: x.id, chapter: ch.id }, label: `${x.name || 'Opname'}: ${ch.title || clock(ch.start)}`, group: 'Opnames' });
    }
    const draw = (q: string) => {
      const l = q.toLowerCase(), shown = opts.filter(o => o.label.toLowerCase().includes(l)).slice(0, 60);
      box.querySelector('.plist')!.innerHTML = shown.map(o => `<button type="button" data-card="${o.ref.kind}:${o.ref.id}:${o.ref.chapter ?? ''}" data-label="${esc(o.label)}"><span class="small">${o.group}</span>${esc(o.label)}</button>`).join('') || '<p class="small">Niets gevonden.</p>';
    };
    box.innerHTML = `<input type="search" placeholder="Zoek een liedje, setlijst, afspraak of opname" aria-label="Zoek iets om te delen"><div class="plist"></div>`;
    const inp = box.querySelector('input')!;
    inp.oninput = () => draw(inp.value);
    inp.onkeydown = e => { if (e.key === 'Escape') { box.hidden = true; e.preventDefault() } if (e.key === 'Enter') { e.preventDefault(); box.querySelector<HTMLElement>('[data-card]')?.click() } };
    draw('');
    inp.focus();
  }

  // ---------- actions ----------
  async click(e: MouseEvent) {
    const t = e.target as HTMLElement;
    const ment = t.closest<HTMLElement>('[data-mention]');
    if (ment) { e.preventDefault(); this.pickMention(+ment.dataset.mention!); return }
    const cp = t.closest<HTMLElement>('[data-card]');
    if (cp) {
      const [kind, id, chapter] = cp.dataset.card!.split(':');
      this.card = { kind: kind as CardRef['kind'], id: +id, ...(chapter ? { chapter } : {}), label: cp.dataset.label! };
      this.el.querySelector<HTMLElement>('.cvpick')!.hidden = true;
      this.drawCtx();
      this.el.querySelector<HTMLTextAreaElement>('.cvf textarea')?.focus();
      return;
    }
    const li = t.closest<HTMLElement>('li[data-c]'), m = li ? this.list.find(x => x.id === +li.dataset.c!) : undefined;
    const rb = t.closest<HTMLElement>('[data-react]');
    if (rb && m) { await this.react(m, rb.dataset.react!); return }
    const rsvp = t.closest<HTMLElement>('[data-rsvp]');
    if (rsvp && m?.card) { await this.rsvp(m.card, rsvp.dataset.rsvp!); return }
    const b = t.closest<HTMLElement>('[data-a]');
    if (!b || !this.el.contains(b)) return;
    const a = b.dataset.a!;
    switch (a) {
      case 'older': this.older(); return;
      case 'cardpick': this.cardPick(); return;
      case 'nocard': this.card = null; this.drawCtx(); return;
      case 'noreply': this.replyTo = null; this.drawCtx(); return;
      case 'reply': if (m) this.reply(m); return;
      case 'reactpick': if (m) { this.picking = this.picking === m.id ? 0 : m.id; this.redraw(true) } return;
      case 'jump': this.jump(+b.dataset.to!); return;
      case 'cedit': if (m) { this.editing = m.id; this.redraw(true); const ta = this.el.querySelector<HTMLTextAreaElement>('.tkedit textarea'); ta?.focus(); ta?.setSelectionRange(ta.value.length, ta.value.length) } return;
      case 'ccancel': this.editing = 0; this.redraw(true); return;
      case 'cdel': if (m) arm(b, 'Echt verwijderen?', () => this.del(m)); return;
      case 'cardplay': if (m?.card) playCard(m.card); return;
      case 'cardview': if (m?.card) viewCard(m.card); return;
    }
    if (this.o.action && await this.o.action(a, m, b)) return;
  }

  reply(m: Msg) {
    this.replyTo = m;
    this.drawCtx();
    this.el.querySelector<HTMLTextAreaElement>('.cvf textarea')?.focus();
  }

  jump(id: number) {
    const li = this.el.querySelector<HTMLElement>(`li[data-c="${id}"]`);
    if (!li) { toast('Dat bericht staat verder terug.'); return }
    li.scrollIntoView({ block: 'center', behavior: 'smooth' });
    li.classList.add('flash'); setTimeout(() => li.classList.remove('flash'), 1500);
  }

  async react(m: Msg, key: string) {
    const on = !(m.reactions ?? []).some(r => r.key === key && r.mine);
    const r = await api<Msg>('POST', `/api/messages/${m.id}/reactions`, { key, on });
    if (!r.ok) { toast('Reageren lukte niet.'); return }
    this.picking = 0;
    this.put(r.j);
  }

  async rsvp(c: Card, answer: string) {
    if (!c.day || !c.part) return;
    const r = await api('PUT', '/api/planner/availability', { day: c.day, part: c.part, answer: c.answer === answer ? '' : answer });
    if (!r.ok) { toast('Doorgeven lukte niet.'); return }
    await this.sync();
    toast(answer === 'kan' ? 'Je kunt: doorgegeven.' : answer === 'niet' ? 'Je kunt niet: doorgegeven.' : 'Misschien: doorgegeven.', 3000, 'nod');
  }

  async del(m: Msg) {
    const r = await api('DELETE', `/api/messages/${m.id}`);
    if (!r.ok && r.status !== 404) { toast('Verwijderen lukte niet.'); return }
    await this.sync();
    if (r.status === 404) this.list = this.list.filter(x => x.id !== m.id);
    this.redraw(true);
    this.o.changed?.();
  }

  put(m: Msg) {
    this.list = mergeMessages(this.list, [m]);
    this.track([m]);
    this.redraw(true);
  }

  async submit(e: SubmitEvent) {
    const f = e.target as HTMLFormElement;
    if (!this.el.contains(f) || !(f.classList.contains('cvf') || f.classList.contains('tkedit'))) return;
    e.preventDefault();
    const ta = f.querySelector('textarea')!, text = ta.value.trim();
    if (f.classList.contains('tkedit')) {
      if (!text) return;
      const r = await api<Msg>('PUT', `/api/messages/${f.dataset.c}`, { text });
      if (!r.ok) { toast('Opslaan lukte niet.'); return }
      this.editing = 0; this.put(r.j);
      return;
    }
    let card: CardRef | null = this.card;
    if (!card && text && !/\s/.test(text)) card = cardFromHref(text, location.origin); // a bare app link becomes its card
    if (!text && !card) return;
    const btn = f.querySelector<HTMLButtonElement>('button.pri');
    if (btn) btn.disabled = true;
    const body: Record<string, unknown> = { text: card && card === this.card ? text : card ? '' : text };
    if (this.replyTo) body.parent = this.replyTo.id;
    if (card) body.card = { kind: card.kind, id: card.id, ...(card.chapter ? { chapter: card.chapter } : {}) };
    const r = await api<Msg>('POST', `/api/convs/${this.id}/messages`, body);
    if (btn) btn.disabled = false;
    if (!r.ok) {
      toast(r.status === 429 ? 'Even rustig aan: je plaatst wel heel snel.' : r.status === 409 ? 'Dit gesprek is gearchiveerd.' : r.status === 0 ? 'Geen verbinding: je bericht staat er nog, probeer het zo opnieuw.' : r.status === 400 && card ? 'Die kaart kan hier niet.' : 'Plaatsen lukte niet.', 6000, 'shake');
      return;
    }
    ta.value = ''; this.replyTo = null; this.card = null; this.drawCtx();
    this.put(r.j);
    this.scrollEnd();
    ta.focus();
    this.o.changed?.();
  }

  menu(t: HTMLElement): CtxItem[] | null {
    const li = t.closest<HTMLElement>('li[data-c]'), m = li ? this.list.find(x => x.id === +li.dataset.c!) : undefined;
    if (!m || m.deleted || t.closest('a')) return null;
    const mine = m.author === app.me?.id;
    const items: CtxItem[] = [
      { label: 'Kopiëren', icon: 'copy', run: () => { copy(m.body).then(ok => toast(ok ? 'Gekopieerd.' : 'Kopiëren lukte niet.', 2000)) } },
      { label: 'Reageren', icon: 'reply', run: () => this.reply(m) },
      '-',
      ...REACTIONS.map(([k, ic, l]): CtxItem => ({ label: l, icon: ic, on: !!m.reactions?.some(r => r.key === k && r.mine), run: () => { this.react(m, k) } })),
    ];
    if (m.card && !m.card.gone) {
      items.push('-');
      if (m.card.href) items.push({ label: 'Kaart openen', icon: 'card', run: () => { history.pushState(null, '', m.card!.href!); dispatchEvent(new PopStateEvent('popstate')) } });
      else if (m.card.kind === 'song' || m.card.kind === 'setlist') items.push({ label: 'Kaart bekijken', icon: 'card', run: () => viewCard(m.card!) });
      if (m.card.kind === 'recording') items.push({ label: 'Afspelen', icon: 'play', run: () => playCard(m.card!) });
    }
    if (mine) items.push('-', { label: 'Bewerken', icon: 'pencil', run: () => { this.editing = m.id; this.redraw(true); this.el.querySelector<HTMLTextAreaElement>('.tkedit textarea')?.focus() } },
      { label: 'Verwijderen', icon: 'x', danger: true, run: () => this.del(m) });
    return items;
  }

  destroy() { this.io?.disconnect(); views.delete(this) }
}

function scrollParent(el: HTMLElement): HTMLElement | null {
  for (let p = el.parentElement; p; p = p.parentElement) {
    const o = getComputedStyle(p).overflowY;
    if ((o === 'auto' || o === 'scroll') && p.scrollHeight > p.clientHeight) return p;
  }
  return document.scrollingElement as HTMLElement | null;
}

const dayLabel = (d: string) => new Date(d + 'T12:00').toLocaleDateString('nl-NL', { weekday: 'short', day: 'numeric', month: 'short' });
const KIND_ICON: Record<Card['kind'], string> = { song: 'note', setlist: 'list', event: 'calendar', recording: 'listen' };
const EVENT_KIND: Record<string, string> = { repetitie: 'Repetitie', optreden: 'Optreden', anders: 'Afspraak' };
const ANSWERS: [string, string][] = [['kan', 'Kan'], ['misschien', 'Misschien'], ['niet', 'Kan niet']];

/** A card, from what the server resolved for this viewer. */
export function cardHtml(c: Card, conv: { scope: string }): string {
  if (c.gone) return `<div class="cvcard gone">${icon(KIND_ICON[c.kind] ?? 'card')} <span class="small">${c.unshared ? 'Niet meer gedeeld.' : 'Niet (meer) beschikbaar.'}</span></div>`;
  const from = c.band && conv.scope === 'space' ? `<span class="cvband">${esc(c.band)}</span>` : '';
  const open = c.href ? `<a class="sm btn" href="${esc(c.href)}">Openen</a>` : (c.kind === 'song' || c.kind === 'setlist') && c.view ? `<button type="button" class="sm" data-a="cardview">Bekijken</button>` : '';
  let what = '', more = '';
  switch (c.kind) {
    case 'song':
      what = `<b>${esc(c.title || 'Naamloos')}</b>${c.artist ? ` <span class="small">${esc(c.artist)}</span>` : ''}${c.key ? ` <span class="rsec">${esc(c.key)}</span>` : ''}`;
      if (!c.href && c.view) more = '<span class="small">Akkoorden en opbouw; de tekst is vervangen door scat.</span>';
      break;
    case 'setlist': what = `<b>${esc(c.title || 'Setlijst')}</b> <span class="small">${c.songs ?? 0} ${c.songs === 1 ? 'liedje' : 'liedjes'}</span>`; break;
    case 'event':
      what = `<b>${esc(EVENT_KIND[c.event_kind ?? ''] ?? c.event_kind ?? 'Afspraak')}</b> ${esc(c.day ? dayLabel(c.day) : '')}${c.start ? ` ${esc(c.start)}` : ` ${esc(c.part ?? '')}`}${c.place ? ` <span class="small">${esc(c.place)}</span>` : ''}`;
      if (c.rsvp) more = `<span class="row cvrsvp" role="group" aria-label="Kun je?">${ANSWERS.map(([k, l]) => `<button type="button" class="sm${c.answer === k ? ' on' : ''}" data-rsvp="${k}" aria-pressed="${c.answer === k}">${l}${c.answers?.[k] ? ` <span class="cnt">${c.answers[k]}</span>` : ''}</button>`).join('')}</span>`;
      break;
    case 'recording':
      what = `<b>${esc(c.title || 'Opname')}</b>${c.chapter ? `: ${esc(c.chapter.title || 'hoofdstuk')} <span class="small">${clock(c.chapter.start)}–${clock(c.chapter.end)}</span>` : c.duration ? ` <span class="small">${clock(c.duration)}</span>` : ''}${c.day ? ` <span class="small">${esc(dayLabel(c.day))}</span>` : ''}`;
      more = `<button type="button" class="sm" data-a="cardplay">${icon('play')} Afspelen</button>`;
      break;
  }
  return `<div class="cvcard k-${c.kind}">${icon(KIND_ICON[c.kind] ?? 'card')}<div class="cvcm"><div>${what} ${from}</div>${more}</div>${open}</div>`;
}

/** Play a recording card in the shared player: a band recording through its
 *  own endpoint, a space item through the share-scoped one. */
export async function playCard(c: Card) {
  let r: PRec, src = '';
  if (c.audio) { r = { id: -(c.item ?? 0), name: c.title ?? 'Opname', day: c.day ?? '', duration: c.duration ?? 0, chapters: [], skips: [] }; src = c.audio }
  else {
    const g = await api<PRec>('GET', `/api/recordings/${c.id}`);
    if (!g.ok) { toast('Deze opname kun je niet (meer) afspelen.'); return }
    r = g.j;
  }
  loadRec(r, src);
  if (c.chapter) { seek(c.chapter.start); setUntil(c.chapter.end) } else setUntil(null);
  play();
}

/** A shared song (scat) or setlist from a space: read-only. */
export async function viewCard(c: Card) {
  if (!c.view) return;
  const r = await api<any>('GET', c.view);
  if (!r.ok) { toast('Dit is niet meer gedeeld.'); return }
  if (r.j.kind === 'scat') { showScat(r.j, () => document.getElementById('scatView')?.remove()); return }
  toast(`${r.j.title || 'Setlijst'}: ${(r.j.songs ?? []).map((s: any) => s.title).join(', ') || 'leeg'}`, 9000);
}

/** Render conversation id into el, live. */
export function mountConv(el: HTMLElement, id: number, o: ConvOpts = {}): ConvView {
  convCss();
  for (const v of views) if (v.el === el || !v.el.isConnected) v.destroy();
  const v = new View(el, id, o);
  views.add(v);
  el.onclick = e => { v.click(e) };
  el.onsubmit = e => { v.submit(e) };
  el.onfocusout = () => setTimeout(() => { if (v.pending && !v.editing) v.redraw() }, 120);
  if (!el.dataset.ctx) { el.dataset.ctx = '1'; onCtx(el, t => [...views].find(x => x.el === el)?.menu(t) ?? null) }
  if (!liveHooked) {
    liveHooked = true;
    onLive(e => {
      if (e.type !== 'changed' || e.topic !== 'talk') return;
      for (const x of [...views]) {
        if (!x.el.isConnected) { x.destroy(); continue }
        if (e.path === `/api/convs/${x.id}`) x.sync();
      }
    });
  }
  v.loadPeople().then(() => v.redraw());
  v.reload();
  return v;
}
