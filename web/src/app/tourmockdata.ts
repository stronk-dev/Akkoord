// The tour's examples (I20 design §6): a fixed set of data, built in the
// browser only while a chapter runs. Pure: no DOM, no network, no storage, so
// the unit tests run it in Node. tourmock.ts serves it on the GET paths of the
// screens and never lets it leave the page.
//
// Rules (DESIGN §4c-bis):
// - Every example carries `example: true` and a `vb` key with the prefix
//   `vb-`. Its numeric id comes from a range the server never hands out
//   (EX_BASE and up), because the screens route by number (/liedjes/{id}).
// - People in examples are named by their role ("Drummer (voorbeeld)"); the
//   only real name is "Jij". No member of the band or the server appears.
// - Song texts are original test songs or public domain (testdata/songs
//   README); only their chords-over-lyrics sections are kept, never the
//   metadata of the test file. The sheet comes from the ordinary parser.
// - Dates are relative to today, so an example never goes stale.
import { transposeSource } from '../song/edit.ts';

/** Above any SQLite rowid this server will reach, below Number.MAX_SAFE_INTEGER. */
export const EX_BASE = 9_007_199_254_740_000;
export const isExampleId = (n: unknown) => typeof n === 'number' ? n >= EX_BASE && n <= Number.MAX_SAFE_INTEGER : /^\d{16}$/.test(String(n)) && +String(n) >= EX_BASE;

export type MockNeed = 'songs'|'sheet'|'worklist'|'set'|'events'|'session'|'talk'|'pot'|'plot'|'gear'|'bandpage'|'jam'|'card'|'fan';
export const MOCK_NEEDS: readonly MockNeed[] = ['songs','sheet','worklist','set','events','session','talk','pot','plot','gear','bandpage','jam','card','fan'];

/** Ids per example object. Songs 1–6, the set, the two dates, the session and its takes, people, talk, money, gear, the jam. */
export const EX = {
  zomerregen: EX_BASE + 1, kortjakje: EX_BASE + 2, susanna: EX_BASE + 3, nachtbus: EX_BASE + 4, fietsen: EX_BASE + 5, lantaarn: EX_BASE + 6,
  set: EX_BASE + 101,
  rehearsal: EX_BASE + 201, gig: EX_BASE + 202,
  session: EX_BASE + 301, take1: EX_BASE + 302, take2: EX_BASE + 303, take3: EX_BASE + 304, fanTake: EX_BASE + 305, susannaTake: EX_BASE + 306,
  singer: EX_BASE + 401, guitarist: EX_BASE + 402, bassist: EX_BASE + 403, drummer: EX_BASE + 404,
  topic: EX_BASE + 501, suggestion: EX_BASE + 502, notice: EX_BASE + 503, msg: EX_BASE + 510,
  gage: EX_BASE + 601, hire: EX_BASE + 602, strings: EX_BASE + 603,
  amp: EX_BASE + 701, loan: EX_BASE + 702,
  jam: EX_BASE + 801,
  work: EX_BASE + 901,
} as const;

/** The source texts, put in the bundle at build time (tourmocksongs.ts). */
export interface SongTexts { zomerregen: string; kortjakje: string; susanna: string; nachtbus: string; fietsen: string; lantaarn: string }
/** The words of the examples, in the person's language (nl.json `tourmock.*`). */
export type Words = (key: string) => string;

type SongKey = keyof SongTexts;
interface SongSpec { key: SongKey; title: string; artist: 'example' | 'trad'; status: 'klaar'|'oefenen'|'uitzoeken'|'suggestie'; tonic: string; tempo?: number; shift?: number }
// The design's six (§6.2). Oh Susanna is written in C in the samples and
// shown in G (the design's key): transposed here, by the ordinary module.
export const SONGS: readonly SongSpec[] = [
  { key: 'zomerregen', title: 'Zomerregen', artist: 'example', status: 'klaar', tonic: 'Am', tempo: 92 },
  { key: 'kortjakje', title: 'Kortjakje', artist: 'trad', status: 'klaar', tonic: 'C', tempo: 160 },
  { key: 'susanna', title: 'Oh Susanna', artist: 'trad', status: 'klaar', tonic: 'G', tempo: 120, shift: 7 },
  { key: 'nachtbus', title: 'Nachtbus', artist: 'example', status: 'oefenen', tonic: 'Em', tempo: 104 },
  { key: 'fietsen', title: 'Fietsen', artist: 'example', status: 'uitzoeken', tonic: 'Am' },
  { key: 'lantaarn', title: 'Lantaarn', artist: 'example', status: 'suggestie', tonic: 'G' },
];
const STATUS_TEXT = { klaar: 'Klaar', oefenen: 'Oefenen', uitzoeken: 'Uitzoeken', suggestie: 'Suggestie' } as const;
/** Every example title, for the checks that none is left behind (DOM, storage, caches). */
export const EXAMPLE_TITLES = SONGS.map(s => s.title);

/** Keep only the sections of a source file: no title line, credits, links, ids or notes of the test file. */
export function sectionsOf(src: string): string {
  const lines = src.replace(/\r\n?/g, '\n').split('\n');
  const first = lines.findIndex(l => /^\s*\[[^\]]+\]\s*$/.test(l));
  return first < 0 ? '' : lines.slice(first).join('\n').trim() + '\n';
}

/** The plain-text source of one example song (hard rule 3: the sheet comes from this, through the ordinary parser). */
export function exampleBody(spec: SongSpec, texts: SongTexts, w: Words): string {
  let sections = sectionsOf(texts[spec.key]);
  if (spec.shift) sections = transposeSource(sections, spec.shift);
  const artist = spec.artist === 'trad' ? w('tourmock.trad') : w('tourmock.artist');
  return `Title: ${spec.title}\nArtist: ${artist}\nKey: ${spec.tonic}\n${spec.tempo ? `Tempo: ${spec.tempo}\n` : ''}Status: ${STATUS_TEXT[spec.status]}\n\n${sections}`;
}

const pad = (n: number) => String(n).padStart(2, '0');
export const isoDay = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const addDays = (d: Date, n: number) => { const x = new Date(d.getFullYear(), d.getMonth(), d.getDate(), 12); x.setDate(x.getDate() + n); return x };
/** The next given weekday after today (0 Sunday … 6 Saturday); today itself counts as next week's. */
export const nextWeekday = (today: Date, wd: number) => addDays(today, ((wd - today.getDay() + 7) % 7) || 7);
/** The last given weekday before today. */
export const lastWeekday = (today: Date, wd: number) => addDays(today, -(((today.getDay() - wd + 7) % 7) || 7));

/** The dates the examples use (§6.2): the rehearsal next Thursday, the gig on the Saturday three weeks out, the session last Thursday, votes until Friday. */
export function exampleDates(today: Date) {
  return {
    rehearsal: isoDay(nextWeekday(today, 4)),
    gig: isoDay(addDays(nextWeekday(today, 6), 14)),
    session: isoDay(lastWeekday(today, 4)),
    friday: isoDay(nextWeekday(today, 5)),
    today: isoDay(today),
  };
}

/** A deterministic waveform (no audio is shipped or played for the session example). */
export function examplePeaks(n = 600): number[] {
  const out: number[] = [];
  for (let i = 0; i < n; i++) {
    const x = i / n, song = Math.abs(Math.sin(x * Math.PI * 3)); // three takes, quiet between
    out.push(Math.round((0.08 + 0.8 * song * (0.65 + 0.35 * Math.abs(Math.sin(i * 0.37)))) * 100) / 100);
  }
  return out;
}

/** Everything the layer serves, keyed by what it stands in for. Built fresh for each chapter. */
export function buildMock(texts: SongTexts, today: Date, w: Words, me: { id: number; name: string }, fmtDay: (iso: string) => string = iso => iso) {
  const d = exampleDates(today), at = Math.floor(today.getTime() / 1000), ms = today.getTime();
  const ex = { example: true as const };
  const person = (id: number, role: string, name: string) => ({ ...ex, vb: `vb-person-${role}`, id, name, roles: [role], all_roles: [role], usual: [], tier: 'lid' });
  const people = [person(EX.singer, 'zang', w('tourmock.singer')), person(EX.guitarist, 'gitaar', w('tourmock.guitarist')),
    person(EX.bassist, 'bas', w('tourmock.bassist')), person(EX.drummer, 'drums', w('tourmock.drummer'))];
  const nameOf = (id: number) => people.find(p => p.id === id)?.name ?? '';

  const docs = SONGS.map(s => {
    const id = EX[s.key];
    const info = { ...ex, vb: `vb-song-${s.key}`, id, title: s.title, artist: s.artist === 'trad' ? w('tourmock.trad') : w('tourmock.artist'), key: s.tonic, capo: 0, rev: 1,
      updated_at: at, updated_by: w('tourmock.guitarist'), voicing_sheet_id: null, status: s.status, work: '', makers: '' };
    return { ...info, body: exampleBody(s, texts, w), sheet: null };
  });
  const infos = docs.map(({ body: _b, sheet: _s, ...info }) => info);
  // Bezetting of Nachtbus (§6.2): three of four parts taken, the bass open.
  const part = (key: string, label: string, player?: number) => ({ key, label, instrument: key, state: player ? 'assigned' : 'open', players: player ? [{ id: player }] : [] });
  const roles = { ...ex, song: EX.nachtbus, title: 'Nachtbus', base: '', scope: 'song', members: people.map(p => ({ id: p.id, name: p.name, roles: p.roles, tier: 'lid' })),
    parts: [part('zang', w('tourmock.partVocals'), EX.singer), part('gitaar', w('tourmock.partGuitar'), EX.guitarist), part('bas', w('tourmock.partBass')), part('drums', w('tourmock.partDrums'), EX.drummer)] };

  const setItems = [EX.zomerregen, EX.kortjakje, EX.nachtbus, EX.susanna].map(song => ({ song }));
  // Durations add up to 14 minutes (§6.2): 3:30 + 3:20 + 3:50 + 3:20.
  const set = { ...ex, vb: 'vb-set-cafe', id: EX.set, name: w('tourmock.setName'), date: '', place: '', rev: 1, updated_at: at, items: setItems,
    timing: { [EX.zomerregen]: { tempo: '92', duration: '3:30' }, [EX.kortjakje]: { tempo: '160', duration: '3:20' }, [EX.nachtbus]: { tempo: '104', duration: '3:50' }, [EX.susanna]: { tempo: '120', duration: '3:20' } } };

  const lineup = people.map(p => ({ role: p.roles[0], member: p.id, own_part: false }));
  const rehearsal = { ...ex, vb: 'vb-event-repetitie', id: EX.rehearsal, day: d.rehearsal, part: 'avond', kind: 'repetitie', start: '20:00', place: '', note: w('tourmock.rehearsalNote'),
    created_by: w('tourmock.guitarist'), creator: EX.guitarist, rev: 1, updated_at: at, state: 'voorstel', state_at: ms, state_by: w('tourmock.guitarist'), lineup };
  const gig = { ...ex, vb: 'vb-event-optreden', id: EX.gig, day: d.gig, part: 'avond', kind: 'optreden', start: '21:00', place: w('tourmock.venue'), note: w('tourmock.runsheet'),
    created_by: w('tourmock.bassist'), creator: EX.bassist, rev: 1, updated_at: at, state: 'bevestigd', state_at: ms, state_by: w('tourmock.bassist'), setlist: EX.set, setlist_name: set.name, fee: 300, lineup,
    // The Draaiboek's times (§6.2: 18:30 binnen, 19:00 soundcheck, 21:00 set 1).
    details: { load_in: '18:30', soundcheck: '19:00', set_start: '21:00', address: w('tourmock.venue') } };
  // Kom je? on the rehearsal: Gitarist can, Drummer cannot, Bassist not yet (§6.2).
  // On the gig the drummer cannot either, so Invaller zoeken has a gap to fill (§3, 9.5).
  const availability = [{ member: EX.guitarist, day: d.rehearsal, part: 'avond', answer: 'kan' }, { member: EX.drummer, day: d.rehearsal, part: 'avond', answer: 'niet' },
    { member: EX.drummer, day: d.gig, part: 'avond', answer: 'niet' }];
  // The rehearsal's Repetitieplan (repetitie.ts Agenda): Nachtbus and Fietsen (§6.2).
  const plan = { ...ex, vb: 'vb-plan-repetitie', rev: 1, current: '', started: 0, notes: [], updated_by: w('tourmock.guitarist'), prev: null, next: null,
    event: { id: EX.rehearsal, state: 'voorstel', day: d.rehearsal, part: 'avond', kind: 'repetitie', start: '20:00', place: '', note: '' },
    items: [{ id: 'vb-item-1', song: EX.nachtbus, minutes: 20 }, { id: 'vb-item-2', song: EX.fietsen, minutes: 20 }] };
  // Wat we nodig hebben (needs.ts NeedsView): the bass amplifier, brought by Bassist (voorbeeld).
  const bringer = { id: EX.bassist, name: w('tourmock.bassist') };
  const needs = { ...ex, event: EX.rehearsal, gig: false, day: d.rehearsal, part: 'avond', start: '20:00', source: 'vast', removed: [], unmapped: [], attendees: [], members: [],
    kan: 1, maybe: 0, open: 0, changes: {}, rev: 1, profile: true, can_edit: false,
    lines: [{ key: 'basversterker', k: 'basversterker', one: w('tourmock.amp').toLowerCase(), many: w('tourmock.amp').toLowerCase(), n: 1, for: [bringer], brought: [bringer], brought_n: 1, ask: 0, open: 0 }] };
  // Invaller zoeken on the gig (invaller.ts BandRes): nothing asked yet, so the button shows.
  const inval = { event_kind: 'optreden', requests: [], limits: { dates: [], dates_max: 3, last_minute: false }, can: { ok: true }, last_minute: false,
    instruments: ['zang', 'gitaar', 'basgitaar', 'drums'], regions: [], region: '', ask_max: 20, lid: true };

  const peaks = examplePeaks();
  const chapter = (id: number, song: number, title: string, start: number, end: number) => ({ id: `vb-take-${id}`, title, song, start, end });
  const session = { ...ex, vb: 'vb-rec-repetitie', id: EX.session, name: w('tourmock.sessionName').replace('{day}', fmtDay(d.session)), day: d.session, part: 'avond', event_kind: 'repetitie',
    uploader: me.id, uploaded_by: w('tourmock.you'), ext: 'm4a', type: 'audio/mp4', size: 0, received: 0, state: 'published', duration: 42 * 60,
    chapters: [chapter(EX.take1, EX.nachtbus, 'Nachtbus · take 1', 180, 420), chapter(EX.take2, EX.nachtbus, 'Nachtbus · take 2', 900, 1140), chapter(EX.take3, EX.fietsen, 'Fietsen', 1800, 2040)],
    skips: [], peaks, peak_rate: peaks.length / (42 * 60), rev: 1, created_at: at, updated_at: at, visibility: 'private', helpers: [], kind: 'session' };
  // A take is its own one chapter, tagged to its song: Opnames' Per liedje (S54) lists a take under its song by it.
  const take = (id: number, song: number, name: string, extra = {}) => ({ ...ex, vb: `vb-take-${id - EX.take1 + 1}`, id, name, song, song_title: name.split(' · ')[0], day: d.session, part: 'avond',
    uploader: me.id, uploaded_by: w('tourmock.you'), ext: 'm4a', type: 'audio/mp4', size: 0, received: 0, state: 'published', duration: 240, chapters: song ? [chapter(id, song, name, 0, 240)] : [], skips: [], rev: 1,
    created_at: at, updated_at: at, visibility: 'band', helpers: [], take: true, ...extra });
  const takes = [take(EX.take1, EX.nachtbus, 'Nachtbus · take 1'), take(EX.take2, EX.nachtbus, 'Nachtbus · take 2'), take(EX.take3, EX.fietsen, 'Fietsen')];
  const fanTake = take(EX.fanTake, EX.zomerregen, w('tourmock.demoTake'), { aanhang: true });
  // The take the music chapter plays back (I20 F12, 7.4): public domain, so it may sound after a tap
  // (the server's own generated backing, /api/tour/audio/oh-susanna). Only opened by id, never in a list.
  const susannaTake = take(EX.susannaTake, EX.susanna, 'Oh Susanna · take 1', { duration: 46 });
  // Opnames reads its library by session (reclib.ts): one night with the session and its three takes.
  const night = `n${d.session}_avond_0`;
  const libRow = (r: typeof session | typeof takes[number]) => ({ ...ex, vb: r.vb, id: r.id, name: r.name, song: (r as { song?: number }).song, day: r.day, part: 'avond', duration: r.duration,
    uploader: r.uploader, uploaded_by: r.uploaded_by, take: !!(r as { take?: boolean }).take, visibility: r.visibility, state: r.state, helpers: [], chapters: r.chapters.length, size: 0, received: 0, group: night });
  const library = { rows: [...takes, session].map(libRow), total: 4, count: 4, groups: { [night]: { ...ex, key: night, count: 4, takes: 3, duration: session.duration, day: d.session, part: 'avond',
    event_kind: 'repetitie', uploaded_by: w('tourmock.you'), title: session.name } } };

  // Overleg: four messages from example members in Algemeen, one notice, one topic (§6.2).
  const msg = (n: number, author: number, body: string, mins: number) => ({ ...ex, vb: `vb-msg-${n}`, id: EX.msg + n, author, author_name: nameOf(author), mine: false, body, created_at: ms - mins * 60_000, updated_at: ms - mins * 60_000 });
  const messages = [msg(1, EX.drummer, w('tourmock.msg1'), 95), msg(2, EX.guitarist, w('tourmock.msg2'), 80), msg(3, EX.singer, w('tourmock.msg3'), 42), msg(4, EX.bassist, w('tourmock.msg4'), 12)];
  const thread = (id: number, kind: string, title: string, extra = {}) => ({ ...ex, vb: `vb-thread-${kind}`, id, kind, title, scope: 'band', created_by: EX.guitarist, creator: w('tourmock.guitarist'),
    created_at: ms - 86_400_000, last_at: ms - 3_600_000, last_by: w('tourmock.drummer'), messages: 2, unread: 0, ...extra });
  // Two votes for, two to come (§6.2: "stemmen tot {vrijdag}, 2 voor").
  const votes = [{ member: EX.guitarist, name: w('tourmock.guitarist'), choice: 'ja' }, { member: EX.singer, name: w('tourmock.singer'), choice: 'ja' }];
  // As the app keeps it (Voorstel met deadline): a change of key that holds unless someone objects before Friday 20:00.
  const deadline = new Date(d.friday + 'T20:00').getTime();
  const topic = thread(EX.topic, 'topic', w('tourmock.topic'), { song: EX.nachtbus, song_title: SONGS[3].title, vote_until: d.friday, votes, members: 4,
    waiting: [{ member: EX.bassist, name: w('tourmock.bassist') }, { member: EX.drummer, name: w('tourmock.drummer') }],
    decision: { change: { kind: 'key', before: 'Em', after: 'Dm' }, target: { scope: 'song', song: EX.nachtbus }, deadline, state: 'pending', after: {}, names: {}, muted: false } });
  const lantaarn = SONGS[5].title; // a song title, the same in every language
  const suggestion = thread(EX.suggestion, 'add', lantaarn, { song: EX.lantaarn, song_title: lantaarn, song_status: 'suggestie', artist: w('tourmock.artist'), vote_until: d.friday, messages: 2, votes, members: 4 });
  const notice = { ...msg(5, EX.bassist, w('tourmock.notice'), 30), announce: true }; // the one mededeling (§6.2)

  // De pot: € 243 = + 300 gage − 45 zaalhuur − 12 snaren (§6.2). Amounts in cents.
  // A line belongs to its evening (10.2): the gage to the gig, the hire to the rehearsal. The
  // categories are the server's own (store/pot.go potCats).
  const entry = (id: number, kind: string, category: string, description: string, amount: number, holder: number, day: string, event = 0) => ({ ...ex, vb: `vb-pot-${category}`, id, kind, category, day,
    description, amount, holder, to: 0, split: 'equal', created_by: nameOf(holder) || w('tourmock.you'), rev: 1, shares: [], mine: 0, ...(event ? { event } : {}) });
  const entries = [entry(EX.gage, 'inkomst', 'gage', w('tourmock.potGage'), 30000, 0, d.session, EX.gig), entry(EX.hire, 'kosten', 'oefenruimte', w('tourmock.potHire'), 4500, 0, d.session, EX.rehearsal),
    entry(EX.strings, 'kosten', 'gear', w('tourmock.potStrings'), 1200, EX.drummer, d.session)];
  const balances = [{ member: EX.drummer, name: w('tourmock.drummer'), balance: 1200 }];
  // Verrekenen (potsettle.ts Money): the drummer gets his € 12 back (10.3).
  const money = { suggestion: [{ from: EX.guitarist, to: EX.drummer, amount: 1200 }], open: [], paid: [] };

  const gear = { today: d.today, items: [{ ...ex, vb: 'vb-gear-basversterker', id: EX.amp, name: w('tourmock.amp'), keeper: EX.bassist, owner: w('tourmock.bassist'), band: false, base: 1,
    retired: false, loans: [], actions: [] }] };
  // Podiumplan: four positions, six inputs (§6.2).
  const pos = (_n: number, k: string, x: number, y: number) => ({ k, l: '', x, y, roles: [k] }); // stagefill.ts Item, x and y in %
  const input = (ch: number, src: string, mic: string) => ({ ch, src, mic });
  const plot = { body: { ...ex, items: [pos(1, 'zang', 50, 75), pos(2, 'gitaar', 25, 55), pos(3, 'bas', 75, 55), pos(4, 'drums', 50, 25)],
    inputs: [input(1, w('tourmock.partVocals'), 'SM58'), input(2, w('tourmock.partGuitar'), 'SM57'), input(3, w('tourmock.partBass'), 'DI'), input(4, 'Kick', 'Beta 52'), input(5, 'Snare', 'SM57'), input(6, 'Overhead', 'C414')] } };

  const bandpage = { bio: w('tourmock.bio'), gig: { audience: 'public', event: EX.gig, day: d.gig, part: 'avond', start: '21:00', place: w('tourmock.venue'), shared: true, public: true, ...ex },
    take: { ...ex, id: EX.fanTake, name: w('tourmock.demoTake'), day: d.session, pinned: true, public: true, own_work: true, song: EX.zomerregen } };

  // The open jam (§6.2): seven sign-ups named by role, a pool, three rounds.
  const jam = { ...ex, vb: 'vb-jam', id: EX.jam, title: w('tourmock.jamTitle'), day: d.friday, start: '20:00', place: w('tourmock.venue'), signups: 7,
    people: ([['gitaar', 'tourmock.jam_gitaar'], ['gitaar', 'tourmock.jam_gitaar'], ['bas', 'tourmock.jam_bas'], ['drums', 'tourmock.jam_drums'], ['zang', 'tourmock.jam_zang'],
      ['zang', 'tourmock.jam_zang'], ['toetsen', 'tourmock.jam_toetsen']] as const).map(([inst, key], i) => ({ instrument: inst, name: w(key).replace('{n}', String(i + 1)) })),
    pool: ['Kortjakje', 'Oh Susanna', 'Zomerregen'], rounds: 3 };
  // The same jam as a row of Scene → Uitagenda (scene.ts Item).
  const jamItem = { ...ex, vb: 'vb-jam-row', id: EX.jam, rev: 1, scene_rev: 1, band: 0, band_name: w('tourmock.host'), day: d.friday, part: 'avond', start: '20:00', plan_kind: 'jam',
    state: 'bevestigd', visibility: 'scene', effective: 'scene', kind: 'jam', region: '', blurb: jam.title, venue: w('tourmock.venue'), approval: false, guest_cap: 0, play_cap: 7,
    rules: '', share_lyrics: false, votes_locked: false, level: '', followed: false, faces: jam.people.slice(0, 3).map(p => ({ name: p.name })) };
  // The same jam as its own page, seen by its host (scene.ts Page, acting): Openbaar and
  // Delen, the sign-ups, the pool, the night list and Nog eens spelen? (chapter 18, F15).
  const signups = jam.people.map((p, i) => ({ id: EX.jam + 10 + i, member: 0, name: p.name, band: '', category: 'meespelen', instrument: p.instrument, status: 'going', show_name: true }));
  const poolSongs = [[EX.kortjakje, 'Kortjakje', 'C'], [EX.susanna, 'Oh Susanna', 'G'], [EX.zomerregen, SONGS[0].title, 'Am']] as const;
  const slot = (inst: string, i: number) => ({ instrument: inst, player: 0, name: jam.people[i].name });
  const jamPage = { ...ex, vb: 'vb-jam-page', host: true, acting: true, followed: false, public_agenda: true, can_play: false,
    profile: { name: w('tourmock.host'), band: '', tier: 'geen' },
    event: { ...jamItem, band: 0, band_name: w('tourmock.host'), visibility: 'hub', effective: 'hub', public: true, venue: w('tourmock.venueName'), city: w('tourmock.city'),
      address: '', level: 'all', blurb: w('tourmock.jamBlurb') },
    people: jam.people.map(p => ({ name: p.name, band: '', category: 'meespelen', instrument: p.instrument })),
    rsvps: signups,
    instruments: ['gitaar', 'bas', 'drums', 'zang', 'toetsen'].map(i => ({ instrument: i, cap: 0, full: false })),
    pool: poolSongs.map(([id, title, key], i) => ({ id: EX.jam + 20 + i, title, key, band: '', from_host: true, has_song: false, added: true, original: false, votes: 3 - i, mine: false })),
    lineup: [[0, 2, 3, 4], [1, 2, 3, 5], [0, 2, 3, 6]].map((who, r) => ({ song: poolSongs[r][0], title: poolSongs[r][1], votes: 3 - r,
      slots: who.map(i => slot(jam.people[i].instrument, i)) })),
    takes: [], walkins: [],
    samen: { open: true, closes: d.friday, people: [0, 2].map(i => ({ member: EX.jam + 30 + i, name: jam.people[i].name, band: '', instrument: jam.people[i].instrument, ticked: false, mutual: false })) } };
  const card = { ...ex, vb: 'vb-card', instruments: [w('tourmock.partGuitar'), w('tourmock.partVocals')], city: w('tourmock.city'), seeking: w('tourmock.seekingBand') };

  return { dates: d, people, infos, docs, roles, set, rehearsal, gig, availability, plan, needs, inval, money, session, takes, fanTake, susannaTake, library, messages, topic, suggestion, notice, entries, balances, gear, plot, bandpage, jam, jamItem, jamPage, card,
    work: [{ ...ex, vb: 'vb-work-nachtbus', id: EX.work + 1, song: EX.nachtbus, section: w('tourmock.chorus'), note: '', pos: 1, created: at },
      { ...ex, vb: 'vb-work-fietsen', id: EX.work + 2, song: EX.fietsen, section: w('tourmock.bridge'), note: w('tourmock.slower'), pos: 2, created: at },
      { ...ex, vb: 'vb-work-zomerregen', id: EX.work + 3, song: EX.zomerregen, section: '', note: '', pos: 3, created: at }] };
}
export type MockSet = ReturnType<typeof buildMock>;
