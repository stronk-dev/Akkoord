import { serverProblem } from './serverproblem.ts';
import { bandMoving, bandWritable } from './bandgate.ts';
import { locale, t as uiText, uiAttribute, uiTable } from './i18n.ts';
import { hookKeyboard } from './keyboard.ts';
// The conversation component: one implementation for every discussion (a band
// channel, a subject thread, a proposal's discussion, a space channel, a
// shared item's discussion), built on the conventions people know from Slack,
// Discord, WhatsApp, Matrix and Discourse (docs/UX.md, "Chat conventions"):
//
//   - messages: grouped per author, day separators, a "Nieuw" line at what you
//     had not read, a hover (or long-press) toolbar, "(bewerkt)", jump to the
//     newest, older ones page in above without moving what you read;
//   - replies are inline quotes (one model everywhere; a subject is its own
//     conversation, like a Discourse topic);
//   - the composer grows with the text, Enter sends (Shift+Enter: new line; on
//     a touch screen Enter is a new line and the send button sends), a light
//     formatting toolbar for the markdown subset in convtext.ts, @mentions and
//     :shortcode: autocomplete, an emoji picker, "Delen…" for cards, a draft
//     per conversation kept on this device;
//   - reactions are emoji with counts and who reacted.
//
// Bodies are plain text: convtext.ts escapes them. Who may read what is
// decided on the server (Store.CanSeeConversation).

import { proposeChange, canPropose } from './changeproposal.ts';
import { t as tr } from './i18n.ts';
import { mentionField, mentionWrap, fieldOf } from './mentionfield.ts';
import { esc, api, app, owner, tapNow, toast, copy, onCtx, menu, nav, full, bp, type CtxItem } from './core.ts';
import { icon } from './icons.ts';
import { convAudienceKey, audienceIcon } from './whosees.ts';
import { onLive } from './live.ts';
import { avatar, picAvatar, rememberAvatars } from './avatar.ts';
import {
  renderBody, plainBody, cardFromHref, mergeMessages, clock, wrapSel, prefixLines, linkSel,
  dayKey, dayLabel, continues, firstUnread, LEGACY_REACTIONS, type CardRef, type Edit,
} from './convtext.ts';
import { replaceCodes, searchEmoji, shortcodeQuery, nameOf, QUICK, useEmoji, type Emoji } from './emoji.ts';
import { cardHtml, playCard, viewCard, KIND_LABEL, type Card } from './convcards.ts';
import { emojiPicker, sharePicker, closePopover } from './convpop.ts';
import { convCss } from './convcss.ts';
import { reportItem, blockItem } from './report.ts';
import { attachmentsHtml, pickedHtml, outboxHtml, outbox, onOutbox, queue, retry as retryOut, discard as discardOut, hookOutbox, record, fmtDur, MAX_ITEMS,
  type Att, type OutItem, type OutEntry, type Rec } from './convattach.ts';
import { openLightbox, type MItem } from './media.ts';
import { gated } from './bandgate.ts';
import { layerOf, loadRemarks, remarkInk } from './remarkmarks.ts';
import { anchorWords } from './remarkpop.ts';
import { deleteLater, deleting } from './undo.ts';
import { grow } from './composer.ts';

export { cardHtml, playCard, viewCard, type Card } from './convcards.ts';

export interface Reaction { key: string; who: string[]; mine?: boolean }
export interface Msg {
  id: number; conv: number; author: number; author_name: string; band?: string; band_id?: number; body: string;
  /** I wrote it (the server decides by person: the same from any band, or from none). */
  mine?: boolean;
  card?: Card; parent?: number; quote?: { id: number; author: string; body: string; deleted?: boolean }; replies?: number;
  at?: number; end?: number; deleted?: boolean; reactions?: Reaction[]; promoted?: number; section?: string; song?: number;
  /** The part a remark is for (G25 B8); absent: Hele band. */
  role?: string;
  /** A remark's own place on the song (G25 B4): the chip names it and opens the song there (B10). */
  anchor?: { kind: string };
  event?: number; event_day?: string; created_at: number; edited_at?: number; updated_at: number;
  /** Hidden by a moderator (moderated: by beheer after a report, a stub for everyone; else a plein's moderator); or written by a member you blocked (trust layer). */
  hidden?: boolean; moderated?: boolean; blocked?: boolean;
  as_band?: boolean; hidden_reason?: string; hidden_by?: string; new_here?: boolean; // pleinen: posted as the band; why a moderator hid it (the author sees it)
  pic?: string; // pleinen: the author's picture (or the band logo), a message-scoped URL
  /** A Mededeling for the band: everyone who reads the channel was told (store/announce.go). */
  announce?: boolean;
  /** Photos, videos, a voice message or files sent with it (convattach.ts). */
  attachments?: Att[];
}
export interface ConvInfo {
  song?: number; setlist?: number;
  id: number; scope: string; kind: string; title: string; space?: number; space_name?: string; archived_at?: number; recording?: number; plein?: number;
  /** The last message carries an attachment (its kind), for the list's preview line. */
  last_attach?: string;
  /** A 1-on-1 across bands (scope direct): my hat there (the member I speak as, in every band), the other's "Naam · Band" and hat, the space opened later, the other left Akkoord. */
  self?: number; other?: string; other_member?: number; band_space?: number; gone?: boolean;
  /** I muted it. announce: I may post a Mededeling here, from this time (unix ms; 0 = now). */
  muted?: boolean; quiet?: boolean; announce?: number;
}
export interface Person { id: number; name: string; band?: string; avatar?: number }

export interface ConvOpts {
  /** Extra controls on a message (e.g. "als notitie in het liedje"). */
  extra?: (m: Msg) => string;
  /** A click on [data-a] the component does not know; true when handled. */
  action?: (a: string, m: Msg | undefined, btn: HTMLElement) => Promise<boolean> | boolean;
  /** Something changed that lists elsewhere show (post, delete). */
  changed?: () => void;
  seen?: () => void;
  placeholder?: string;
  empty?: string;
  /** Pleinen: the picture is the message's own scoped URL (m.pic: the author's
   *  band-member picture, or the band logo als band), else initials. */
  scopedPics?: boolean;
  /** Above the composer (a plein: "Je post als …"). */
  composerTop?: () => string;
  /** Who reads what is written here (M54): a catalogue key; left out, the conversation's scope decides; false: no line. */
  audience?: string | false;
  /** Extra fields of a new message (a plein: as_band). */
  postExtra?: () => Record<string, unknown>;
  /** Extra items of a message's menu (a plein: hide, report). */
  menu?: (m: Msg) => CtxItem[];
  /** The text for a refused post (server status and JSON); null: the default. */
  failText?: (status: number, j: any) => string | null;
  /** The "Delen…" picker: 'plein' offers scat songs, gigs and takes in the hub. */
  share?: 'plein';
}

export interface ConvView { el: HTMLElement; conv(): ConvInfo | null; messages(): Msg[]; redraw(): void; reload(): Promise<void>; destroy(): void }

const views = new Set<View>();
let liveHooked = false;
const touch = () => matchMedia('(pointer:coarse)').matches && !matchMedia('(pointer:fine)').matches;

const reactKey = (k: string) => LEGACY_REACTIONS[k] ?? k;
const FMT: [key: string, label: string, html: string, keys: string][] = uiTable(() => ([
  // A band chat, not an editor (S48): bold, italic, a list (what to bring) and a link.
  // Code, code block, strike, quote and numbered list have no persona moment;
  // messages that already carry them still render (convtext.ts).
  ['b', uiText('talk.fmtBold'), '<b>B</b>', 'Ctrl+B'], ['i', uiText('talk.fmtItalic'), '<i>I</i>', 'Ctrl+I'],
  ['ul', uiText('talk.fmtList'), icon('list'), ''], ['link', uiText('talk.fmtLink'), icon('link'), 'Ctrl+K'],
]));
/** The format buttons' names in the interface language (FMT keeps the Dutch for reference). */
const fmtNames = (): Record<string, string> => ({ b: tr('talk.fmtBold'), i: tr('talk.fmtItalic'), ul: tr('talk.fmtList'), link: tr('talk.fmtLink') });

type Ac = { kind: 'emoji'; start: number; q: string; list: Emoji[]; i: number }; // @mentions: mentionfield.ts

/** "om 17:02", "morgen om 17:02" or a date: when the next Mededeling may go. */
export function nextAnnText(ms: number): string {
  const d = new Date(ms), now = new Date(), t = d.toLocaleTimeString('nl-NL', { hour: '2-digit', minute: '2-digit' });
  const days = Math.round((new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime() - new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime()) / 864e5);
  return days <= 0 ? uiText('copy.fromTime', {time: t}) : days === 1 ? uiText('copy.fromTomorrow', {time: t}) : uiText('copy.fromDate', {date: d.toLocaleDateString(locale(), {weekday:'long', day:'numeric', month:'long'}), time: t});
}
/** The button's own short form: "Vanaf 17:02", "Morgen 17:02", else the long form capitalised. */
function annShort(ms: number): string {
  const d = new Date(ms), now = new Date(), t = d.toLocaleTimeString(locale(), { hour: '2-digit', minute: '2-digit' });
  const days = Math.round((new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime() - new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime()) / 864e5);
  if (days <= 0) return uiText('uiOverleg.knopVanaf', { time: t });
  if (days === 1) return uiText('uiOverleg.knopMorgen', { time: t });
  const s = nextAnnText(ms); return s.charAt(0).toUpperCase() + s.slice(1);
}
/** The composer's Mededeling button; within the brake it says when the next may go. */
function annButton(next: number): string {
  const wait = next > Date.now();
  const tip = wait ? `${uiText('uiOverleg.jeVolgendeMededelingKan')} ${nextAnnText(next)}` : uiText('uiOverleg.mededelingIedereenInDitKanaal');
  return `<button type="button" class="cvtb cvannb${wait ? ' wait' : ''}" data-a="announce" aria-pressed="false"${wait ? ' aria-disabled="true"' : ''} aria-label="${esc(tip)}" data-tip="${esc(tip)}">${icon('megaphone')}<span>${wait ? annShort(next) : uiText('uiOverleg.mededeling')}</span></button>`;
}

class View implements ConvView {
  el: HTMLElement;
  id: number;
  o: ConvOpts;
  info: ConvInfo | null = null;
  list: Msg[] = [];
  more = false;
  synced = 0;
  readAt = 0;
  people: Person[] | null = null;
  replyTo: Msg | null = null;
  card: (CardRef & { label: string }) | null = null;
  /** Files picked or recorded for the next message (with a preview URL). */
  picked: (OutItem & { url?: string })[] = [];
  /** A voice message being recorded. */
  rec: Rec | null = null;
  /** My messages with attachments still on their way (the outbox). */
  outs: OutEntry[] = [];
  offOut: (() => void) | null = null;
  /** The composer sends a Mededeling (announce mode). */
  announcing = false;
  editing = 0;
  pending = false;
  loadingOlder = false;
  unseen = 0;
  io: IntersectionObserver | null = null;
  /** The song's text for the remarks' chips, on the revision the layer was read on. */
  chipText: { song: number; rev: number; text: string } | null = null;
  /** The newest remark the chips were read for. */
  chipsFor = 0;
  ac: Ac | null = null;
  scroller: HTMLElement | null = null;
  readonly who = owner();
  get lockedTopic() { return !!(this.info?.plein && this.info.kind === 'topic' && this.info.archived_at) }
  get draftKey() { return `akkoord.draft.${this.who}.${this.id}` }
  private needsSeen = false;
  private sendingSeen = false;
  onScroll = () => { this.drawJump(); this.markVisible() };

  markVisible() {
    if (!this.needsSeen || this.sendingSeen || document.hidden || !this.nearEnd()) return;
    this.sendingSeen = true;
    requestAnimationFrame(async () => {
      this.sendingSeen = false;
      if (!views.has(this) || document.hidden || owner() !== this.who || !this.nearEnd() ||
          !shown(this.el) || this.el.closest('[inert]') || !this.el.querySelector('.cvl')) return;
      this.needsSeen = false;
      this.sendingSeen = true;
      const r = await api('POST', `/api/convs/${this.id}/seen`, undefined, true);
      this.sendingSeen = false;
      if (!r.ok) { this.needsSeen = true; return }
      if (views.has(this) && this.who === owner()) { this.o.seen?.(); this.markVisible() }
    });
  }

  constructor(el: HTMLElement, id: number, o: ConvOpts) { this.el = el; this.id = id; this.o = o }

  conv() { return this.info }
  messages() { return this.list }
  /** Who "me" is here: my hat in a 1-on-1 (the same in every band), else the band member. */
  meId() { return this.info?.self || app.me?.id || 0 }
  /** The server reads mentions here (a kanaal has nobody's list of readers). */
  mentions() { return this.info?.scope !== 'kanaal' }
  /** Did I write m? The server says so per person (a Gesprek is the person's, whatever band they wrote from). */
  isMine(m: Msg) { return m.mine ?? (!!m.author && m.author === this.meId()) }
  ta() { return this.el.querySelector<HTMLTextAreaElement>('.cvf textarea') }
  /** The composer's "who reads this" line (M54, A2 COH-2), described by the field. */
  audienceLine(c: ConvInfo) {
    if (this.o.audience === false) return '';
    const key = this.o.audience ?? convAudienceKey(c.scope, c.plein);
    return `<p class="small cvaud" id="cvaud-${c.id}">${icon(audienceIcon(key))} ${esc(tr(key))}</p>`;
  }

  async reload() {
    const r = await api<{ conv: ConvInfo; messages: Msg[]; more: boolean; read_at?: number }>('GET', `/api/convs/${this.id}`, undefined, true);
    if (!this.el.isConnected || !views.has(this) || this.who !== owner()) return;
    if (!r.ok) { this.el.innerHTML = `<p class="small">${r.status === 404 ? uiText('uiOverleg.ditGesprekBestaatNietMeer') : uiText('firstday.load')}</p>`; return }
    this.info = r.j.conv; this.list = r.j.messages; this.more = r.j.more; this.readAt = r.j.read_at ?? 0;
    this.track(this.list);
    this.shell();
    this.redraw(true);
    this.scroller?.removeEventListener('scroll', this.onScroll);
    this.scroller = scrollParent(this.el.querySelector('.cvl')!);
    this.scroller?.addEventListener('scroll', this.onScroll, { passive: true });
    const hash = /^#m(\d+)$/.exec(location.hash);
    const nu = this.el.querySelector<HTMLElement>('.cvnew');
    if (hash && this.el.querySelector(`li[data-c="${hash[1]}"]`)) this.jump(+hash[1]);
    else if (nu) nu.scrollIntoView({ block: 'center' });
    else this.scrollEnd();
    this.needsSeen = true;
    this.markVisible();
  }

  /** A song's thread with remarks on the sheet (G25 B10): read the song's layer and text once,
   *  so each remark shows where it is ("Refrein · regel 2") and opens the song there. */
  loadChips() {
    const c = this.info, song = c?.song;
    if (!song || c.recording || c.space || !['band', 'internal'].includes(c.scope)) return;
    // Once per song, and again when a remark arrives that the layer does not have yet.
    const last = Math.max(0, ...this.list.filter(m => m.anchor && !m.parent).map(m => m.id));
    if (!last || this.chipsFor >= last) return;
    this.chipsFor = last;
    void Promise.all([loadRemarks(song, true), api<{ body: string; rev: number }>('GET', `/api/songs/${song}`, undefined, true)]).then(([, d]) => {
      if (!d.ok || this.info?.song !== song || !views.has(this)) return;
      this.chipText = { song, rev: d.j.rev, text: d.j.body };
      this.redraw();
    });
  }
  chipHtml(m: Msg): string {
    const song = this.info?.song, t = this.chipText;
    if (!song || !t || t.song !== song || !m.anchor || m.parent || m.deleted || m.moderated || m.blocked) return '';
    const l = layerOf(song), r = l?.items.find(x => x.id === m.id);
    if (!l || !r) return '';
    const same = t.rev === l.rev;
    const label = r.state === 'done' ? uiText('remark.doneState') : anchorWords(r.anchor, same ? r.place ?? null : null, t.text, !!r.lost || !same, false);
    return `<a class="cvanc" style="--rmc:${remarkInk(r.role).paint}" href="/liedjes/${song}?opmerking=${m.id}" data-tip="${esc(uiText('remark.chipGo', { place: label }))}" aria-label="${esc(uiText('remark.chipGo', { place: label }))}">${icon('marker')}<span>${esc(label)}</span></a>`;
  }

  track(ms: Msg[]) {
    for (const m of ms) this.synced = Math.max(this.synced, m.updated_at);
  }

  shell() {
    const c = this.info!, closed = !!c.archived_at, cards = c.scope !== 'aanhang' && c.scope !== 'direct' && full(); // aanhang cards nothing; a 1-on-1 is text only (band material stays in the band)
    const att = this.canAttach();
    const draft = (() => { try { return localStorage.getItem(this.draftKey) ?? '' } catch { return '' } })(), names = fmtNames();
    this.el.innerHTML = `<div class="cv" data-conv="${c.id}">
      <div class="cvtop"></div>
      <ol class="cvl" role="log" aria-label="${tr('talk.messages')}" tabindex="0"></ol>
      <div class="cvdock">
        <button type="button" class="cvjump" data-a="latest" hidden>${icon('down')} <span>${tr('talk.latest')}</span></button>
        ${closed ? `<p class="small cvclosed">${icon('archive')} ${tr(c.gone ? 'talk.closedGone' : 'talk.closedArchived')}</p>` : `<form class="cvf" aria-label="${tr('talk.write')}">
          ${this.o.composerTop?.() ?? ''}
          ${this.audienceLine(c)}
          <div class="cvctx" hidden></div>
          <div class="cvbox">
            <div class="cvtools" role="toolbar" aria-label="${tr('talk.format')}">
              <span class="cvfmt">${FMT.map(([k, , h, keys]) => `<button type="button" class="cvtb" data-fmt="${k}" aria-label="${names[k]}" data-tip="${names[k]}${keys ? ` (${keys.replace('Ctrl', navigator.platform.startsWith('Mac') ? '⌘' : 'Ctrl')})` : ''}">${h}</button>`).join('')}</span>
              <button type="button" class="cvtb cvplus" data-a="attmenu" aria-haspopup="menu" aria-label="${tr('talk.composerMore')}" data-tip="${tr('talk.composerMore')}">${icon('plus')}</button>
              <button type="button" class="cvtb" data-a="emoji" aria-label="${uiAttribute('uiOverleg.emoji')}" data-tip="${tr('talk.emojiTip')}">${icon('smile')}</button>
              ${c.announce != null && !closed ? annButton(c.announce) : ''}
              ${att ? `<button type="button" class="cvtb" data-a="attpic" aria-label="${tr('talk.attachPhotoAdd')}" data-tip="${tr('talk.attachPhotoAdd')}">${icon('image')}</button>
              <button type="button" class="cvtb" data-a="attfile" aria-label="${tr('talk.attachFileAdd')}" data-tip="${tr('talk.attachFileAdd')}">${icon('file')}</button>` : ''}
              ${cards ? `<button type="button" class="cvtb cvshare" data-a="share" data-tip="${tr('talk.shareTip')}">${icon('share')}<span>${tr('talk.share')}</span></button>` : ''}
            </div>
            <div class="cvta">${mentionWrap(`<textarea name="t" rows="1" maxlength="4000" enterkeyhint="${touch() ? 'enter' : 'send'}" placeholder="${esc(this.o.placeholder ?? tr('talk.messageTo', { name: c.title || tr('talk.theConversation') }))}" aria-label="${tr('talk.message')}"${this.o.audience === false ? '' : ` aria-describedby="cvaud-${c.id}"`}>${esc(draft)}</textarea>`)}
              ${att ? `<button type="button" class="cvtb cvmic" data-a="voice" aria-label="${tr('talk.voiceRecord')}" data-tip="${tr('talk.voiceRecord')}">${icon('mic')}</button>` : ''}
              <button class="pri cvsend" aria-label="${tr('talk.send')}" data-tip="${tr('talk.send')}">${icon('send')}</button></div>
            <div class="cvac pop" role="listbox" hidden></div>
          </div>
        </form>`}
      </div>
    </div>`;
    const ta = this.ta();
    if (ta) {
      ta.oninput = () => { this.grow(ta); this.autocomplete(ta); this.saveDraft(ta) };
      ta.onkeydown = e => this.keys(e, ta);
      ta.onpaste = e => this.paste(e, ta);
      const form = this.el.querySelector<HTMLElement>('.cvf');
      if (form && att) {
        form.ondragover = e => { if (e.dataTransfer?.types.includes('Files')) { e.preventDefault(); form.classList.add('drop') } };
        form.ondragleave = () => form.classList.remove('drop');
        form.ondrop = e => { form.classList.remove('drop'); const fs = [...(e.dataTransfer?.files ?? [])]; if (fs.length) { e.preventDefault(); this.pick(fs) } };
      }
      ta.onblur = () => setTimeout(() => { if (document.activeElement !== ta) { this.ac = null; this.drawAc() } }, 150);
      if (this.mentions()) mentionField(ta, { people: () => this.loadPeople(), me: () => this.meId(), anchor: this.el.querySelector<HTMLElement>('.cvf .cvbox') });
      this.grow(ta);
    }
  }

  grow(ta: HTMLTextAreaElement) { grow(ta) } // the one composer field's rule (composer.ts)

  saveDraft(ta: HTMLTextAreaElement) {
    try { ta.value.trim() ? localStorage.setItem(this.draftKey, ta.value) : localStorage.removeItem(this.draftKey) } catch { /* full */ }
  }

  redraw(force = false) {
    const ul = this.el.querySelector<HTMLElement>('.cvl');
    if (!ul || !this.info) return;
    const f = document.activeElement as HTMLElement | null;
    if (!force && (this.editing || (f && ul.contains(f) && f.matches('textarea,select,input')))) { this.pending = true; return }
    this.pending = false;
    this.loadChips();
    const top = this.el.querySelector<HTMLElement>('.cvtop')!;
    top.innerHTML = this.more ? `<button type="button" class="sm cvmore" data-a="older">${uiText('uiOverleg.oudereBerichten')}</button>` : '';
    // A delete waiting for its Ongedaan maken (undo.ts) is off the screen already.
    const list = this.list.filter(m => !deleting(`/api/messages/${m.id}`));
    const nu = firstUnread(list.map(m => ({ ...m, mine: this.isMine(m) })), this.readAt, this.meId());
    const focused = f && ul.contains(f) ? (f.closest<HTMLElement>('li[data-c]')?.dataset.c ?? '') : '';
    let out = '', day = '';
    list.forEach((m, i) => {
      const k = dayKey(m.created_at);
      if (k !== day) { day = k; out += `<li class="cvday" role="separator"><span>${esc(dayLabel(m.created_at))}</span></li>` }
      if (i === nu) out += `<li class="cvnew" role="separator" aria-label="${uiAttribute('uiOverleg.nieuweBerichten')}"><span>${uiText('uiLiedjes.nieuw2')}</span></li>`;
      const prev = list[i - 1];
      out += this.msgHtml(m, i !== nu && continues(prev, m));
    });
    const me = app.me ? { id: this.meId(), name: app.me.name } : { id: 0, name: '' };
    for (const e of this.outs) out += outboxHtml(e, avatar(me, 34));
    ul.innerHTML = out || `<li class="small cvempty">${esc(this.o.empty ?? tr('talk.noMessages'))}</li>`;
    if (focused) ul.querySelector<HTMLElement>(`li[data-c="${focused}"]`)?.focus({ preventScroll: true });
    this.io?.disconnect();
    const more = top.querySelector('.cvmore');
    if (more && 'IntersectionObserver' in window) {
      this.io = new IntersectionObserver(es => { if (es.some(e => e.isIntersecting)) this.older() });
      this.io.observe(more);
    }
    this.drawCtx();
  }

  scrollEnd() {
    // The list may not be drawn yet (an outbox read that lands before the first draw).
    const list = this.el.querySelector<HTMLElement>('.cvl');
    const sp = this.scroller ?? (list ? scrollParent(list) : null);
    if (sp) sp.scrollTop = sp.scrollHeight;
    this.unseen = 0;
    this.drawJump();
  }

  drawJump() {
    const b = this.el.querySelector<HTMLElement>('.cvjump');
    if (!b) return;
    const near = this.nearEnd();
    if (near) this.unseen = 0;
    b.hidden = near;
    b.querySelector('span')!.textContent = this.unseen ? `${this.unseen} ${this.unseen === 1 ? uiText('uiOverleg.nieuwBericht') : uiText('uiOverleg.nieuweBerichten2')}` : uiText('talk.latest');
  }

  mentionsMe(m: Msg) {
    const me = app.me;
    if (!me || !me.name || this.isMine(m) || m.deleted) return false;
    return new RegExp('(^|[^\\p{L}\\p{N}])@' + me.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '(?![\\p{L}\\p{N}])', 'iu').test(m.body);
  }

  msgHtml(m: Msg, cont: boolean): string {
    const me = this.meId(), mine = this.isMine(m) && !m.deleted;
    const react = !this.lockedTopic && (app.me?.tier !== 'geen' || !!app.me.home); // in no band: reacting as the person, for anyone ever let in (U35)
    const name = m.author_name || uiText('uiOpnames.oudLid'), full = new Date(m.created_at).toLocaleString(locale(), { dateStyle: 'full', timeStyle: 'short' });
    const time = new Date(m.created_at).toLocaleTimeString('nl-NL', { hour: '2-digit', minute: '2-digit' });
    const edited = m.edited_at ? ` <span class="cvedited" data-tip="${uiAttribute('uiOverleg.bewerkt')} ${esc(new Date(m.edited_at).toLocaleString(locale(), { dateStyle: 'medium', timeStyle: 'short' }))}">(${uiText('copy.edited')})</span>` : '';
    const who = m.as_band ? { id: -1 - (m.band_id ?? 0), name } : { id: m.author, name };
    if (m.announce) cont = false;
    const gutter = cont ? `<time class="cvgt" datetime="${new Date(m.created_at).toISOString()}" title="${esc(full)}">${time}</time>` : this.o.scopedPics ? picAvatar(m.pic ? bp(m.pic) : '', who, 34, m.as_band ? 'band' : '') : avatar(who, 34);
    const head = cont && !m.new_here ? '' : `<div class="cvh"><b class="cvname">${esc(name)}</b>${m.as_band ? `<span class="cvband">${uiText('uiOverleg.alsBand')}</span>` : m.band ? `<span class="cvband">${esc(m.band)}</span>` : ''}${m.new_here && !m.deleted ? `<span class="cvband">${uiText('uiOverleg.nieuwHier')}</span>` : ''}${m.announce && !m.deleted ? `<span class="cvann">${icon('megaphone')} ${uiText('uiOverleg.mededeling')}</span>` : ''}
      ${m.at != null ? `<span class="rtime">${clock(m.at)}</span>` : ''}<time class="small" datetime="${new Date(m.created_at).toISOString()}" title="${esc(full)}">${time}</time>${edited}</div>`;
    const cls = `cvm${cont ? ' cont' : ''}${mine ? ' mine' : ''}${this.mentionsMe(m) ? ' at' : ''}${m.announce && !m.deleted ? ' ann' : ''}`;
    const aria = `${esc(name)}, ${esc(full)}`;
    if (m.deleted) return `<li data-c="${m.id}" id="m${m.id}" class="${cls} del" tabindex="-1" aria-label="${aria}">${gutter}<div class="cvmb">${head}<p class="small"><i>${uiText('uiOverleg.verwijderdBericht')}</i></p></div></li>`;
    if (m.moderated || m.blocked) return `<li data-c="${m.id}" id="m${m.id}" class="${cls} del${m.moderated ? ' modhid' : ' blk'}" tabindex="-1" aria-label="${aria}">${gutter}<div class="cvmb">${head}<p class="small"><i>${m.moderated ? uiText('uiOverleg.verborgenDoorBeheerNaEen') : uiText('uiOverleg.berichtVanIemandDieJe')}</i></p></div></li>`;
    if (this.editing === m.id) return `<li data-c="${m.id}" id="m${m.id}" class="${cls} editing">${gutter}<div class="cvmb">${head}<form class="tkedit cvedit" data-c="${m.id}">
      ${mentionWrap(`<textarea name="t" rows="2" maxlength="4000" aria-label="${uiAttribute('uiOverleg.berichtBewerken')}">${esc(m.body)}</textarea>`)}
      <div class="row"><button class="sm pri">${uiText('firstday.save')}</button><button type="button" class="sm" data-a="ccancel">${uiText('firstsub.cancel')}</button><span class="small">${touch() ? '' : uiText('uiOverleg.enterOpslaanEscAnnuleren')}</span></div></form></div></li>`;
    const people = this.people ?? [];
    const quote = m.quote ? `<button type="button" class="cvq" data-a="jump" data-to="${m.parent}" aria-label="${uiAttribute('uiOverleg.antwoordOp')} ${esc(m.quote.author)}${uiAttribute('uiOverleg.naarDatBericht')}">${icon('reply')} <b>${esc(m.quote.author)}</b> <span>${m.quote.deleted ? `<i>${uiText('uiOverleg.verwijderdBericht')}</i>` : esc(plainBody(m.quote.body).slice(0, 140))}</span></button>` : '';
    const reacts = (m.reactions ?? []).map(r => {
      const k = reactKey(r.key), who = r.who.join(', ');
      return `<button type="button" class="cvr${r.mine ? ' on' : ''}" data-react="${esc(k)}" aria-pressed="${!!r.mine}" aria-label="${esc(`${k} ${r.who.length}: ${who}`)}" data-tip="${esc(`${who} (:${nameOf(k).replace(/ /g, '_')}:)`)}"><span class="e">${esc(k)}</span><span>${r.who.length}</span></button>`;
    }).join('');
    const bar = `<div class="cvbar" role="toolbar" aria-label="${uiAttribute('uiOverleg.actiesVoorDitBericht')}">
      ${react ? `${QUICK.slice(0, 3).map(e => `<button type="button" class="cvtb e" data-react="${e}" aria-label="${uiAttribute('uiOverleg.reageerMet')} ${e}">${e}</button>`).join('')}
      <button type="button" class="cvtb" data-a="reactpick" aria-label="${uiAttribute('uiOverleg.reactieToevoegen')}" data-tip="${uiAttribute('uiOverleg.reactieToevoegen')}">${icon('smile')}</button>` : ''}
      ${this.lockedTopic ? '' : `<button type="button" class="cvtb" data-a="reply" aria-label="${uiAttribute('uiOverleg.antwoorden')}" data-tip="${uiAttribute('uiOverleg.antwoordenMetCitaat')}">${icon('reply')}</button>`}
      ${mine && !this.lockedTopic ? `<button type="button" class="cvtb" data-a="cedit" aria-label="${uiAttribute('firstchannel.edit')}" data-tip="${uiAttribute('firstchannel.edit')}">${icon('pencil')}</button>` : ''}
      <button type="button" class="cvtb" data-a="more" aria-label="${uiAttribute('firstday.more')}" data-tip="${uiAttribute('uiOverleg.meerKopierenLinkVerwijderen')}">${icon('dots')}</button></div>`;
    const extra = this.o.extra?.(m) ?? '';
    const hid = m.hidden ? `<p class="small cvhid" role="note">${icon('eye')} <i>${uiText('uiOverleg.verborgenDoor')} ${esc(m.hidden_by || uiText('uiOverleg.eenModerator'))}${m.hidden_reason ? `: ${esc(m.hidden_reason)}` : ''}</i>${m.body ? ` <span>${uiText('uiOverleg.alleenJijZietDitNog')}</span>` : ''}${m.hidden_reason && mine && !m.moderated && this.o.share === 'plein' ? ` <button class="sm" type="button" data-a="appeal">${uiText('uiOverleg.bezwaarMaken')}</button>` : ''}</p>` : '';
    return `<li data-c="${m.id}" id="m${m.id}" class="${cls}${m.hidden ? ' hid' : ''}" tabindex="-1" aria-label="${aria}">${gutter}<div class="cvmb">${head}${this.chipHtml(m)}${quote}${hid}
      ${m.body ? `<div class="tkbody cvbody">${renderBody(m.body, people, me, replaceCodes)}${cont ? edited : ''}</div>` : ''}
      ${m.card ? cardHtml(m.card, this.info!) : ''}
      ${m.attachments?.length ? attachmentsHtml(m.attachments) : ''}
      ${reacts ? `<div class="cvrs">${reacts}${react ? `<button type="button" class="cvr add" data-a="reactpick" aria-label="${uiAttribute('uiOverleg.reactieToevoegen')}" data-tip="${uiAttribute('uiOverleg.reactieToevoegen')}">${icon('smile')}<span>+</span></button>` : ''}</div>` : ''}
      ${extra ? `<div class="row cvextra">${extra}</div>` : ''}</div>${bar}</li>`;
  }

  drawCtx() {
    const box = this.el.querySelector<HTMLElement>('.cvctx');
    if (!box) return;
    const bits: string[] = [];
    if (this.replyTo) bits.push(`<span class="cvchip">${icon('reply')} <span>${uiText('uiOverleg.antwoordOp')} <b>${esc(this.replyTo.author_name)}</b>: ${esc(plainBody(this.replyTo.body).slice(0, 80))}</span> <button type="button" class="lnk" data-a="noreply" aria-label="${uiAttribute('uiOverleg.nietMeerAntwoorden')}">${icon('x')}</button></span>`);
    if (this.card) bits.push(`<span class="cvchip">${icon('share')} <span>${esc(KIND_LABEL[this.card.kind])}: <b>${esc(this.card.label)}</b></span> <button type="button" class="lnk" data-a="nocard" aria-label="${uiAttribute('uiOverleg.nietDelen')}">${icon('x')}</button></span>`);
    if (this.picked.length) bits.push(pickedHtml(this.picked));
    if (this.rec) bits.push(`<span class="cvchip cvrec" role="status"><span class="cvrecdot" aria-hidden="true"></span> <b class="cvrect">${fmtDur(this.rec.seconds())}</b> <span>${tr('talk.voiceRecording')}</span>
      <button type="button" class="sm" data-a="voicecancel">${tr('talk.attachDiscard')}</button><button type="button" class="sm" data-a="voicestop">${tr('talk.voiceStop')}</button><button type="button" class="sm pri" data-a="voicesend">${icon('send')} ${tr('talk.send')}</button></span>`);
    if (this.announcing) bits.push(`<span class="cvchip cvannl" role="status">${icon('megaphone')} <span><b>${uiText('uiOverleg.mededeling')}</b>${uiText('uiOverleg.iedereenIn')} ${esc(this.info?.title || uiText('uiOverleg.ditKanaalNaIedereenIn'))} ${uiText('uiOverleg.krijgtEenMeldingOokWie')}</span> <button type="button" class="lnk" data-a="announce" aria-label="${uiAttribute('uiOverleg.tochEenGewoonBericht')}">${icon('x')}</button></span>`);
    box.innerHTML = bits.join('');
    box.hidden = !bits.length;
    const f = this.el.querySelector<HTMLElement>('.cvf');
    f?.classList.toggle('ann', this.announcing);
    const send = f?.querySelector<HTMLElement>('.cvsend');
    if (send) send.setAttribute('aria-label', this.announcing ? 'Mededeling versturen' : tr('talk.send'));
    const ab = f?.querySelector<HTMLElement>('[data-a=announce].cvtb');
    if (ab) ab.setAttribute('aria-pressed', String(this.announcing));
  }

  /** The Mededeling button again (after sending, or the brake). */
  drawAnn() {
    const b = this.el.querySelector<HTMLElement>('.cvf [data-a=announce].cvtb');
    if (b && this.info?.announce != null) b.outerHTML = annButton(this.info.announce);
  }

  async older() {
    if (this.loadingOlder || !this.more || !this.list.length) return;
    this.loadingOlder = true;
    const first = this.list[0].id;
    const r = await api<{ messages: Msg[]; more: boolean }>('GET', `/api/convs/${this.id}/messages?before=${first}&limit=50`, undefined, true);
    this.loadingOlder = false;
    if (!r.ok) return;
    const anchor = this.el.querySelector<HTMLElement>(`li[data-c="${first}"]`), y = anchor?.getBoundingClientRect().top ?? 0;
    this.list = [...r.j.messages, ...this.list];
    this.more = r.j.more;
    this.track(r.j.messages);
    this.redraw(true);
    // Keep what you were reading in place.
    const again = this.el.querySelector<HTMLElement>(`li[data-c="${first}"]`);
    if (again) { const dy = again.getBoundingClientRect().top - y; (this.scroller ?? scrollParent(again))?.scrollBy(0, dy) }
  }

  async sync() {
    if (!this.info || this.who !== owner()) return;
    const r = await api<{ messages: Msg[] }>('GET', `/api/convs/${this.id}/messages?changed=${this.synced}`, undefined, true);
    if (!views.has(this) || !this.el.isConnected || this.who !== owner()) return;
    if (!r.ok) { if (r.status === 404) this.reload(); return }
    if (!r.j.messages.length) return;
    const atEnd = this.nearEnd();
    const fresh = r.j.messages.filter(m => !this.list.some(x => x.id === m.id) && !this.isMine(m) && m.id > (this.list.at(-1)?.id ?? 0)).length;
    this.list = mergeMessages(this.list, r.j.messages);
    this.track(r.j.messages);
    this.redraw();
    if (atEnd) this.scrollEnd();
    else { this.unseen += fresh; this.drawJump() }
    if (fresh) { this.needsSeen = true; this.markVisible() }
  }

  nearEnd() {
    const sp = this.scroller;
    return !sp || sp.scrollHeight - sp.scrollTop - sp.clientHeight < 160;
  }

  async loadPeople() {
    if (this.people) return this.people;
    const r = await api<Person[]>('GET', `/api/convs/${this.id}/people`, undefined, true);
    this.people = r.ok ? r.j : [];
    rememberAvatars(this.people.filter(p => p.avatar).map(p => ({ id: p.id, avatar: p.avatar! })));
    return this.people;
  }

  // ---------- autocomplete: :shortcodes: (@mentions: the shared field, mentionfield.ts) ----------
  async autocomplete(ta: HTMLTextAreaElement) {
    const caret = ta.selectionStart ?? ta.value.length;
    const sq = shortcodeQuery(ta.value, caret);
    if (sq) {
      const list = searchEmoji(sq.q, 8);
      this.ac = list.length ? { kind: 'emoji', ...sq, list, i: 0 } : null;
      this.drawAc();
      return;
    }
    if (this.ac) { this.ac = null; this.drawAc() }
  }
  drawAc() {
    const box = this.el.querySelector<HTMLElement>('.cvac');
    if (!box) return;
    const ac = this.ac;
    box.hidden = !ac;
    if (!ac) { box.innerHTML = ''; return }
    box.setAttribute('aria-label', 'Emoji');
    box.innerHTML = ac.list.map((e, i) => `<button type="button" role="option" class="${i === ac.i ? 'on' : ''}" aria-selected="${i === ac.i}" data-acpick="${i}"><span class="e">${e.e}</span> :${esc(e.code)}:</button>`).join('');
  }
  pickAc(i: number) {
    const ta = this.ta(), ac = this.ac;
    if (!ta || !ac) return;
    const e = ac.list[i].e, end = ac.start + 1 + ac.q.length;
    useEmoji(e);
    const r = { text: ta.value.slice(0, ac.start) + e + ' ' + ta.value.slice(end), caret: ac.start + e.length + 1 };
    ta.value = r.text; fieldOf(ta)?.refresh(); ta.focus(); ta.setSelectionRange(r.caret, r.caret);
    this.ac = null; this.drawAc(); this.grow(ta); this.saveDraft(ta);
  }

  apply(ta: HTMLTextAreaElement, ed: Edit | null) {
    if (!ed) return;
    ta.focus();
    // Through the editing command when possible, so the browser's undo works.
    ta.setSelectionRange(0, ta.value.length);
    if (!document.execCommand?.('insertText', false, ed.text)) ta.value = ed.text;
    ta.setSelectionRange(ed.start, ed.end);
    this.grow(ta); this.saveDraft(ta);
  }

  format(k: string, ta: HTMLTextAreaElement) {
    const s = ta.selectionStart ?? 0, e = ta.selectionEnd ?? s, v = ta.value;
    const marks: Record<string, string> = { b: '**', i: '_' };
    if (marks[k]) return this.apply(ta, wrapSel(v, s, e, marks[k]));
    if (k === 'ul') return this.apply(ta, prefixLines(v, s, e, k));
    if (k === 'link') {
      const sel = v.slice(s, e);
      if (/^https?:\/\/\S+$/i.test(sel)) return this.apply(ta, linkSel(v, s, e, sel));
      // [selection](https://) with the address selected, ready to type or paste.
      const label = sel || 'tekst', ins = `[${label}](https://)`;
      this.apply(ta, { text: v.slice(0, s) + ins + v.slice(e), start: sel ? s + label.length + 3 : s + 1, end: sel ? s + ins.length - 1 : s + 1 + label.length });
    }
  }

  paste(e: ClipboardEvent, ta: HTMLTextAreaElement) {
    const files = [...(e.clipboardData?.files ?? [])];
    if (files.length && this.canAttach()) { e.preventDefault(); this.pick(files); return }
    const t = e.clipboardData?.getData('text/plain')?.trim() ?? '';
    if (!/^https?:\/\/\S+$/i.test(t)) return;
    const s = ta.selectionStart ?? 0, en = ta.selectionEnd ?? s;
    // A link pasted over selected text makes that text the link (Slack, GitHub).
    if (en > s && !/^https?:\/\//i.test(ta.value.slice(s, en))) { e.preventDefault(); this.apply(ta, linkSel(ta.value, s, en, t)); return }
    // An app link becomes a card preview (an unfurl); the link text stays.
    const ref = cardFromHref(t, location.origin);
    if (ref && !this.card && this.info?.scope !== 'aanhang' && full()) this.attach(ref);
  }

  async attach(ref: CardRef, label?: string) {
    if (!label) {
      const path = ref.kind === 'song' ? `/api/songs/${ref.id}` : ref.kind === 'setlist' ? `/api/setlists/${ref.id}` : ref.kind === 'recording' ? `/api/recordings/${ref.id}` : '';
      const r = path ? await api<any>('GET', path, undefined, true) : null;
      if (path && !r?.ok) return;
      label = r?.j?.title || r?.j?.name || KIND_LABEL[ref.kind];
    }
    this.card = { ...ref, label: label! };
    this.drawCtx();
  }

  keys(e: KeyboardEvent, ta: HTMLTextAreaElement) {
    const ac = this.ac;
    if (ac) {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); ac.i = (ac.i + (e.key === 'ArrowDown' ? 1 : ac.list.length - 1)) % ac.list.length; this.drawAc(); return }
      if (e.key === 'Enter' || e.key === 'Tab') { e.preventDefault(); this.pickAc(ac.i); return }
      if (e.key === 'Escape') { e.preventDefault(); this.ac = null; this.drawAc(); return }
    }
    const mod = e.metaKey || e.ctrlKey;
    if (mod && !e.altKey) {
      const k = e.key.toLowerCase();
      const f = k === 'b' ? 'b' : k === 'i' ? 'i' : k === 'k' ? 'link' : '';
      if (f) { e.preventDefault(); this.format(f, ta); return }
    }
    if (e.key === 'Escape' && (this.replyTo || this.card)) { e.preventDefault(); this.replyTo = null; this.card = null; this.drawCtx(); return }
    // Up in an empty composer edits your last message (Slack, Discord).
    if (e.key === 'ArrowUp' && !ta.value && !mod && !e.shiftKey) {
      const last = [...this.list].reverse().find(m => this.isMine(m) && !m.deleted);
      if (last) { e.preventDefault(); this.edit(last); return }
    }
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && (!touch() || mod)) {
      // Inside a list, Enter continues it (like an editor) unless the item is empty.
      e.preventDefault(); ta.form?.requestSubmit();
    }
  }

  // ---------- actions ----------
  async click(e: MouseEvent) {
    const t = e.target as HTMLElement;
    const acp = t.closest<HTMLElement>('[data-acpick]');
    if (acp) { e.preventDefault(); this.pickAc(+acp.dataset.acpick!); return }
    const fb = t.closest<HTMLElement>('[data-fmt]');
    if (fb) { const ta = this.ta(); if (ta) this.format(fb.dataset.fmt!, ta); return }
    const li = t.closest<HTMLElement>('li[data-c]'), m = li ? this.list.find(x => x.id === +li.dataset.c!) : undefined;
    const rb = t.closest<HTMLElement>('[data-react]');
    if (rb && m) { await this.react(m, rb.dataset.react!); return }
    // Wie komt › (I09): the day sheet over the chat, the one home of Kom je?.
    const who = t.closest<HTMLElement>('[data-wiekomt]');
    if (who && !e.metaKey && !e.ctrlKey) { e.preventDefault(); const id = +who.dataset.wiekomt!, day = who.dataset.day!; void import('./planner.ts').then(p => p.openKomSheet(id, day)); return }
    const rsvp = t.closest<HTMLElement>('[data-rsvp]');
    if (rsvp && m?.card) { await this.rsvp(m.card, rsvp.dataset.rsvp!); return }
    const b = t.closest<HTMLElement>('[data-a]');
    if (!b || !this.el.contains(b)) return;
    const a = b.dataset.a!;
    switch (a) {
      case 'older': this.older(); return;
      case 'latest': this.scrollEnd(); this.ta()?.focus({ preventScroll: true }); return;
      case 'share': sharePicker(b, (ref, label) => { this.attach(ref, label); this.ta()?.focus() }, this.o.share ?? this.info?.scope === 'space'); return;
      case 'emoji': {
        const ta = this.ta();
        const s = ta?.selectionStart ?? 0, en = ta?.selectionEnd ?? 0;
        emojiPicker(b, em => { if (ta) this.apply(ta, { text: ta.value.slice(0, s) + em + ta.value.slice(en), start: s + em.length, end: s + em.length }) });
        return;
      }
      case 'attmenu': menu(b, this.plusItems(b), tr('talk.composerMore'), 'start'); return;
      case 'nocard': this.card = null; this.drawCtx(); return;
      case 'announce': {
        const next = this.info?.announce ?? 0;
        if (!this.announcing && next > Date.now()) { toast(`${uiText('uiOverleg.jeStuurdeVandaagAlEen')} ${nextAnnText(next)}.`, 6000); return }
        this.announcing = !this.announcing; this.replyTo = null; this.drawCtx(); this.ta()?.focus({ preventScroll: true });
        return;
      }
      case 'noreply': this.replyTo = null; this.drawCtx(); return;
      case 'reply': if (m) this.reply(m); return;
      case 'reactpick': if (m) emojiPicker(b, em => this.react(m, em, true), uiText('uiOverleg.reagerenMetEenEmoji')); return;
      case 'more': if (m) menu(b, items(this, m), uiText('firstcard.message'), 'end'); return;
      case 'jump': this.jump(+b.dataset.to!); return;
      case 'cedit': if (m) this.edit(m); return;
      case 'ccancel': this.editing = 0; this.redraw(true); this.ta()?.focus(); return;
      case 'cardplay': if (m?.card) playCard(m.card); return;
      case 'cardtake': if (m?.card) playCard(m.card, +(b.dataset.k ?? 0)); return;
      case 'cardview': if (m?.card) viewCard(m.card); return;
      case 'attpic': this.choose('image/*,video/*'); return;
      case 'attfile': this.choose(''); return;
      case 'unpick': { const [it] = this.picked.splice(+(b.dataset.i ?? 0), 1); if (it?.url) URL.revokeObjectURL(it.url); this.drawCtx(); return }
      case 'attview': if (m?.attachments) { const vis = m.attachments.filter(a => a.kind === 'photo' || a.kind === 'video'); openLightbox(vis as unknown as MItem[], +(b.dataset.i ?? 0)) } return;
      case 'voice': this.startVoice(); return;
      case 'voicecancel': this.rec?.cancel(); this.rec = null; this.drawCtx(); return;
      case 'voicestop': this.stopVoice(false); return;
      case 'voicesend': this.stopVoice(true); return;
      case 'outretry': retryOut(this.id, b.dataset.k!); return;
      case 'outdrop': discardOut(this.id, b.dataset.k!); return;
    }
    if (this.o.action && await this.o.action(a, m, b)) return;
  }

  /** Arrow keys between messages; r (or Enter) answers, e edits, Esc back to the composer. */
  listKeys(e: KeyboardEvent) {
    const t = e.target as HTMLElement;
    if (t.matches('textarea,input') || !t.closest('.cvl')) return;
    const items = [...this.el.querySelectorAll<HTMLElement>('.cvl li[data-c]')];
    const cur = t.closest<HTMLElement>('li[data-c]');
    const i = cur ? items.indexOf(cur) : -1;
    const m = cur ? this.list.find(x => x.id === +cur.dataset.c!) : undefined;
    const go = (n: number) => { e.preventDefault(); const el = items[Math.max(0, Math.min(items.length - 1, n))]; el?.focus(); el?.scrollIntoView({ block: 'nearest' }) };
    if (e.key === 'ArrowUp') return go(i < 0 ? items.length - 1 : i - 1);
    if (e.key === 'ArrowDown') { if (i === items.length - 1) { e.preventDefault(); this.ta()?.focus(); return } return go(i < 0 ? items.length - 1 : i + 1) }
    if (e.key === 'Home') return go(0);
    if (e.key === 'End') return go(items.length - 1);
    if (e.key === 'Escape') { e.preventDefault(); this.ta()?.focus(); return }
    if (!m || t !== cur || bandMoving()) return;
    if (e.key === 'r' || e.key === 'Enter') { e.preventDefault(); this.reply(m) }
    else if (e.key === 'e' && this.isMine(m) && !m.deleted) { e.preventDefault(); this.edit(m) }
  }

  edit(m: Msg) {
    if (this.lockedTopic) return;
    this.editing = m.id; this.redraw(true);
    const ta = this.el.querySelector<HTMLTextAreaElement>('.cvedit textarea');
    if (!ta) return;
    ta.style.height = Math.min(ta.scrollHeight + 2, innerHeight * 0.4) + 'px';
    ta.focus(); ta.setSelectionRange(ta.value.length, ta.value.length);
    if (this.mentions()) mentionField(ta, { people: () => this.loadPeople(), me: () => this.meId(), edit: true });
    ta.onkeydown = e => {
      if (e.key === 'Escape') { e.preventDefault(); this.editing = 0; this.redraw(true); this.ta()?.focus() }
      else if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && !touch()) { e.preventDefault(); ta.form?.requestSubmit() }
    };
    ta.oninput = () => { ta.style.height = 'auto'; ta.style.height = Math.min(ta.scrollHeight + 2, innerHeight * 0.4) + 'px' };
  }

  reply(m: Msg) {
    if (this.lockedTopic) return;
    this.replyTo = m;
    this.drawCtx();
    this.ta()?.focus();
  }

  jump(id: number) {
    const li = this.el.querySelector<HTMLElement>(`li[data-c="${id}"]`);
    if (!li) { toast(uiText('uiOverleg.datBerichtStaatVerderTerug')); return }
    li.scrollIntoView({ block: 'center' });
    li.classList.add('flash'); setTimeout(() => li.classList.remove('flash'), 1600);
    li.focus({ preventScroll: true });
  }

  async react(m: Msg, key: string, recent = false) {
    if (this.lockedTopic) return;
    if (recent) useEmoji(key);
    const on = !(m.reactions ?? []).some(r => reactKey(r.key) === key && r.mine);
    const r = await api<Msg>('POST', `/api/messages/${m.id}/reactions`, { key, on });
    if (!r.ok) { toast(uiText('uiLiedjes.reagerenLukteNiet')); return }
    this.put(r.j);
  }

  async rsvp(c: Card, answer: string) {
    if (!c.day || !c.part) return;
    const r = await api('PUT', '/api/planner/availability', { day: c.day, part: c.part, answer: c.answer === answer ? '' : answer });
    if (!r.ok) { toast(uiText('uiOverleg.doorgevenLukteNiet')); return }
    await this.sync();
    toast(answer === 'kan' ? uiText('uiOverleg.jeKuntDoorgegeven') : answer === 'niet' ? uiText('uiOverleg.jeKuntNietDoorgegeven') : uiText('uiOverleg.misschienDoorgegeven'), 3000, 'nod');
  }

  /** Delete my message at once, with a moment to take it back (undo.ts, W37). */
  askDelete(m: Msg) {
    if (this.lockedTopic) return;
    deleteLater({
      path: `/api/messages/${m.id}`, label: uiText('undo.messageDeleted'),
      hide: () => this.redraw(true),
      restore: () => this.redraw(true),
      done: async (ok, status) => {
        if (!ok) return;
        await this.sync();
        if (status === 404) this.list = this.list.filter(x => x.id !== m.id);
        this.redraw(true);
        this.o.changed?.();
      },
    });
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
      if (!r.ok) { toast(serverProblem(r.j) ?? uiText('firstday.failedSave'), 6000); return }
      this.editing = 0; this.put(r.j);
      this.ta()?.focus({ preventScroll: true });
      return;
    }
    let card: CardRef | null = this.card;
    const bare = !card && text && !/\s/.test(text) ? cardFromHref(text, location.origin) : null; // a bare app link becomes its card
    if (bare && this.info?.scope !== 'aanhang') card = bare;
    if (this.rec) { await this.stopVoice(false); if (!this.picked.length) return }
    if (this.picked.length) { await this.sendPicked(ta, replaceCodes(text), card); return }
    if (!text && !card) return;
    const btn = f.querySelector<HTMLButtonElement>('button.cvsend');
    if (btn) btn.disabled = true;
    const body: Record<string, unknown> = { text: bare ? '' : replaceCodes(text) };
    if (this.replyTo) body.parent = this.replyTo.id;
    if (card) body.card = { kind: card.kind, id: card.id, ...(card.chapter ? { chapter: card.chapter } : {}), ...(card.promo ? { promo: true } : {}) };
    Object.assign(body, this.o.postExtra?.() ?? {});
    const announcing = this.announcing;
    if (announcing) { body.announce = true; delete body.parent }
    const r = await api<Msg>('POST', `/api/convs/${this.id}/messages`, body);
    if (btn) btn.disabled = false;
    if (!r.ok && announcing && r.status === 429 && (r.j as any)?.next) {
      // The brake (one per day): keep the text, back to an ordinary message.
      if (this.info) this.info.announce = (r.j as any).next;
      this.announcing = false; this.drawCtx(); this.drawAnn();
      toast(`${uiText('uiOverleg.jeStuurdeVandaagAlEen')} ${nextAnnText((r.j as any).next)}${uiText('uiOverleg.jeTekstStaatErNog')}`, 8000, 'shake');
      return;
    }
    if (!r.ok) {
      const own = this.o.failText?.(r.status, r.j);
      if (own) { toast(own, 6000, 'shake'); return }
      toast(serverProblem(r.j) ?? (r.status === 429 ? uiText('uiOverleg.evenRustigAanJePlaatst') : r.status === 409 ? uiText('uiOverleg.ditGesprekIsGearchiveerd') : r.status === 0 ? uiText('uiOverleg.geenVerbindingJeBerichtStaat') : r.status === 400 && card ? uiText('uiOverleg.dieKaartKanHierNiet') : uiText('uiOverleg.plaatsenLukteNiet')), 6000, 'shake');
      return;
    }
    if (announcing && this.info) { this.info.announce = r.j.created_at + 24 * 3600e3; this.announcing = false; this.drawAnn(); toast(uiText('uiOverleg.mededelingVerstuurdIedereenInHet'), 4000, 'nod') }
    ta.value = ''; fieldOf(ta)?.refresh(); this.grow(ta); this.replyTo = null; this.card = null; this.drawCtx();
    try { localStorage.removeItem(this.draftKey) } catch { /* ok */ }
    this.put(r.j);
    this.scrollEnd();
    ta.focus();
    this.o.changed?.();
  }

  menu(t: HTMLElement): CtxItem[] | null {
    const li = t.closest<HTMLElement>('li[data-c]'), m = li ? this.list.find(x => x.id === +li.dataset.c!) : undefined;
    if (!m || m.deleted || m.moderated || m.blocked || t.closest('a')) return null;
    return items(this, m);
  }

  destroy() {
    this.io?.disconnect(); this.scroller?.removeEventListener('scroll', this.onScroll); views.delete(this);
    this.rec?.cancel(); this.rec = null; this.offOut?.(); this.offOut = null;
    for (const p of this.picked) if (p.url) URL.revokeObjectURL(p.url);
  }

  /** On a phone the composer is one row (S48): + holds what the desk shows as
   *  buttons, a photo or video, a file and Delen… first (what R3 and R2 send),
   *  then @ and the format row. Each runs the desk button's own action. */
  plusItems(anchor: HTMLElement): CtxItem[] {
    const box = this.el.querySelector<HTMLElement>('.cvtools');
    const has = (a: string) => { const el = box?.querySelector(`[data-a=${a}]`); return !!el && !gated(el) }; // a read-only band: what its gate hides is not offered here either
    const send: CtxItem[] = [
      ...(has('attpic') ? [{ label: tr('talk.attachPhotoAdd'), icon: 'image', run: () => this.choose('image/*,video/*') }] : []),
      ...(has('attfile') ? [{ label: tr('talk.attachFileAdd'), icon: 'file', run: () => this.choose('') }] : []),
      ...(has('share') ? [{ label: tr('talk.share'), icon: 'share', hint: tr('talk.shareTip'), run: () => sharePicker(anchor, (ref, label) => { this.attach(ref, label); this.ta()?.focus() }, this.o.share ?? this.info?.scope === 'space') }] : []),
    ];
    const at = box?.querySelector<HTMLElement>('[data-mfat]') ?? undefined;
    const write: CtxItem[] = [
      ...(at ? [{ label: at.getAttribute('aria-label') ?? '@', icon: 'people', run: tapNow(at) }] : []),
      { label: tr('talk.format'), icon: 'list', on: !!box?.classList.contains('show'), run: () => { box?.classList.toggle('show'); this.ta()?.focus({ preventScroll: true }) } },
    ];
    return [...send, ...(send.length ? ['-' as const] : []), ...write];
  }

  // ---------- attachments (convattach.ts) ----------
  /** Photos, files and voice messages: a band's own conversation, for lids and invallers (the server checks the same). */
  canAttach() {
    const c = this.info;
    return !!c && full() && !c.archived_at && !c.plein && ['band', 'internal', 'aanhang', 'private'].includes(c.scope);
  }
  choose(accept: string) {
    const inp = Object.assign(document.createElement('input'), { type: 'file', multiple: true, hidden: true });
    if (accept) inp.accept = accept;
    inp.onchange = () => { if (inp.files?.length) this.pick([...inp.files]); inp.remove() };
    inp.oncancel = () => inp.remove();
    this.el.append(inp); // in the document: every browser opens its chooser then
    inp.click();
  }
  pick(files: File[]) {
    const room = MAX_ITEMS - this.picked.length;
    if (files.length > room) toast(tr('talk.attachMax', { n: MAX_ITEMS }), 5000);
    for (const f of files.slice(0, Math.max(0, room))) {
      this.picked.push({ name: f.name || tr('talk.attachFile'), type: f.type, size: f.size, blob: f, url: f.type.startsWith('image/') ? URL.createObjectURL(f) : undefined });
    }
    this.drawCtx();
    this.ta()?.focus({ preventScroll: true });
  }
  async startVoice() {
    if (this.rec) return;
    if (this.picked.length >= MAX_ITEMS) { toast(tr('talk.attachMax', { n: MAX_ITEMS }), 5000); return }
    const r = await record(s => { const t = this.el.querySelector('.cvrect'); if (t) t.textContent = fmtDur(s) });
    if (typeof r === 'string') { toast(r, 6000, 'shake'); return }
    if (!views.has(this)) { r.cancel(); return }
    this.rec = r; this.drawCtx();
  }
  async stopVoice(send: boolean) {
    const r = this.rec;
    if (!r) return;
    this.rec = null;
    const it = await r.stop(send);
    if (!it) { this.drawCtx(); toast(tr('talk.voiceShort'), 4000); return }
    this.picked.push({ ...it, url: URL.createObjectURL(it.blob) });
    this.drawCtx();
    if (send) this.el.querySelector<HTMLFormElement>('.cvf')?.requestSubmit();
  }
  async sendPicked(ta: HTMLTextAreaElement, text: string, card: CardRef | null) {
    const items = this.picked.map(({ url, ...it }) => { if (url) URL.revokeObjectURL(url); return it });
    const c = card ? { kind: card.kind, id: card.id, ...(card.chapter ? { chapter: card.chapter } : {}) } : undefined;
    this.picked = [];
    await queue(this.id, text, items, this.replyTo?.id, c);
    ta.value = ''; fieldOf(ta)?.refresh(); this.grow(ta); this.replyTo = null; this.card = null; this.drawCtx();
    try { localStorage.removeItem(this.draftKey) } catch { /* ok */ }
    this.scrollEnd();
  }
  async loadOutbox() {
    this.outs = await outbox(this.id);
    if (!views.has(this)) return;
    this.redraw(true);
    if (this.nearEnd()) this.scrollEnd();
  }
}

/** The message menu (right click, long press, or the ⋯ button). */
function items(v: View, m: Msg): CtxItem[] {
  const mine = v.isMine(m);
  const link = `${location.origin}${v.info?.recording ? `/opnames/${v.info.recording}` : `/overleg/${m.conv}`}#m${m.id}`;
  const fenced = bandMoving(); // a band that moves takes no message at all (S47); any other read-only band keeps talking
  const react = !v.lockedTopic && !fenced && (app.me?.tier !== 'geen' || !!app.me.home); // in no band without a home: read and write, no reactions
  const out: CtxItem[] = [
    ...(react ? [{ label: uiText('uiOpnames.reageren'), icon: 'smile', hint: QUICK.join(' '), run: () => { const li = v.el.querySelector<HTMLElement>(`li[data-c="${m.id}"]`); emojiPicker(li?.querySelector('.cvbar [data-a=reactpick]') ?? li ?? v.el, em => v.react(m, em, true), uiText('uiOverleg.reagerenMetEenEmoji')) } } as CtxItem,
      ...QUICK.map((e): CtxItem => ({ label: `${e}  ${nameOf(e)}`, on: !!m.reactions?.some(r => reactKey(r.key) === e && r.mine), run: () => { v.react(m, e) } })),
      '-' as CtxItem] : []),
    ...(!v.lockedTopic && !fenced ? [{ label: uiText('uiOpnames.antwoorden'), icon: 'reply', run: () => v.reply(m) } as CtxItem] : []),
    { label: uiText('uiOverleg.tekstKopieren'), icon: 'copy', run: () => { copy(m.body).then(ok => toast(ok ? uiText('firstday.copied') : uiText('uiBand.kopierenLukteNiet'), 2000)) } },
    { label: uiText('uiOverleg.linkNaarBerichtKopieren'), icon: 'link', run: () => { copy(link).then(ok => toast(ok ? uiText('context.copied') : uiText('uiBand.kopierenLukteNiet'), 2000)) } },
  ];
  // Start a separate members-only proposal. The message, its replies
  // and its audience stay in their own conversation.
  if (v.info && ['band','internal'].includes(v.info.scope) && !v.info.recording && !v.info.archived_at && !v.lockedTopic && canPropose() && bandWritable())
    out.push({ label:uiText('setlist.proposal'), icon:'calendar', run:()=>void proposeChange(v.info??{}) });
  if (m.card && !m.card.gone) {
    out.push('-');
    if (m.card.href) out.push({ label: `${KIND_LABEL[m.card.kind]} openen`, icon: 'open', run: () => nav(m.card!.href!) });
    else if (m.card.kind === 'song' || m.card.kind === 'setlist') out.push({ label: `${KIND_LABEL[m.card.kind]} bekijken`, icon: 'eye', run: () => viewCard(m.card!) });
    if (m.card.kind === 'recording') out.push({ label: uiText('context.play'), icon: 'play', run: () => playCard(m.card!) });
  }
  if (mine && !v.lockedTopic && !fenced) out.push('-', { label: uiText('firstchannel.edit'), icon: 'pencil', run: () => v.edit(m) }, { label: uiText('firstmovie.delete'), icon: 'x', danger: true, run: () => v.askDelete(m) });
  else if (!mine && !fenced && (m.author || m.as_band)) {
    // Melden with the messages just before it to pick from; Blokkeren in places other bands share.
    const list = v.messages(), at = list.findIndex(x => x.id === m.id);
    const earlier = list.slice(Math.max(0, at - 10), Math.max(0, at)).filter(x => !x.deleted && !x.hidden && !x.blocked)
      .map(x => ({ id: x.id, who: x.author_name + (x.band ? ' · ' + x.band : ''), text: x.body }));
    const who = m.author_name + (m.band && !m.as_band ? ' · ' + m.band : '');
    out.push('-', reportItem('message', m.id, { label: `${uiText('uiOverleg.berichtVan')} ${who}`, earlier, plein: v.info?.scope === 'plein' }));
    if (m.author && (v.info?.scope === 'space' || v.info?.scope === 'plein')) out.push(blockItem(m.author, who, () => { v.reload() }));
  }
  const more = v.o.menu?.(m) ?? [];
  if (more.length) out.push('-', ...more);
  return out;
}


function scrollParent(el: HTMLElement): HTMLElement | null {
  for (let p = el.parentElement; p; p = p.parentElement) {
    const o = getComputedStyle(p).overflowY;
    if (o === 'auto' || o === 'scroll') return p;
  }
  return document.scrollingElement as HTMLElement | null;
}

/** Render conversation id into el, live. */
/** Whether a view takes room on screen. In the inspector its wrappers are display:contents (S69: the
 *  composer sticks to the inspector's bottom), so they have no box of their own; their children do. */
const shown = (e: Element): boolean => e.getClientRects().length > 0 || (getComputedStyle(e).display === 'contents' && [...e.children].some(shown));
export function mountConv(el: HTMLElement, id: number, o: ConvOpts = {}): ConvView {
  convCss();
  hookKeyboard();
  closePopover();
  for (const v of views) if (v.el === el || !v.el.isConnected) v.destroy();
  const v = new View(el, id, o);
  views.add(v);
  el.onclick = e => { v.click(e) };
  el.onsubmit = e => { v.submit(e) };
  el.onkeydown = e => v.listKeys(e);
  el.onfocusout = () => setTimeout(() => { if (v.pending && !v.editing) v.redraw() }, 120);
  if (!el.dataset.ctx) { el.dataset.ctx = '1'; onCtx(el, t => [...views].find(x => x.el === el)?.menu(t) ?? null) }
  if (!liveHooked) {
    liveHooked = true;
    const reconnect = async () => {
      if (document.hidden) return;
      for (const x of [...views]) {
        if (!x.el.isConnected) { x.destroy(); continue }
        if (shown(x.el)) { await x.sync(); x.markVisible() }
      }
    };
    document.addEventListener('visibilitychange', reconnect);
    addEventListener('online', reconnect);
    // A link to a message (#m123) in a conversation that is already open.
    addEventListener('hashchange', () => {
      const m = /^#m(\d+)$/.exec(location.hash);
      if (m) for (const x of views) if (x.el.isConnected && x.el.querySelector(`li[data-c="${m[1]}"]`)) x.jump(+m[1]);
    });
    // A message from the outbox arrived: show it in place of its bubble.
    addEventListener('akkoord-outbox-sent', ev => {
      const d = (ev as CustomEvent<{ conv: number; message: Msg }>).detail;
      for (const x of views) if (x.id === d.conv && d.message?.id) { x.put(d.message); x.scrollEnd(); x.o.changed?.() }
    });
    onLive(e => {
      if (e.type !== 'changed' || e.topic !== 'talk') return;
      for (const x of [...views]) {
        if (!x.el.isConnected) { x.destroy(); continue }
        if (e.path === `/api/convs/${x.id}`) x.sync();
      }
    });
  }
  v.loadPeople().then(() => v.redraw());
  v.offOut = onOutbox(conv => { if (conv === v.id) void v.loadOutbox() });
  void v.reload().then(() => v.loadOutbox());
  hookOutbox();
  return v;
}
