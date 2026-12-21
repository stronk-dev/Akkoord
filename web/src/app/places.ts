// Pages and settings for the global search (search.ts): "pedaal" finds Ik →
// Instellingen → Pedaal, "uitnodigen" finds Band → Leden. Pure and local:
// no server query, works offline. The settings list of Ik → Instellingen adds
// its own fields (registerPlaces, ik.ts), so a new setting is found without
// touching this file; the hand-written list covers pages, tabs and the
// settings that are not in that list. `at` is a selector on the landing page:
// the app scrolls to it and highlights it briefly (land()).

import { t } from './i18n.ts';
import { reveal } from './settingsui.ts';

export interface Place { title: string; where: string; href: string; words?: string; at?: string }

const P = (...parts: string[]) => parts.join(' → ');
/** The fixed places, in the interface language where the screen is translated
 *  (titles and paths as the member sees them; the Dutch title stays a keyword). */
function base(): Place[] {
  const page = t('places.page'), ik = t('rail.ik'), set = P(ik, t('menu.settings')), acc = P(set, t('menu.account')), dev = P(set, t('set.device')), meld = P(set, t('set.gMeldingen'));
  const band = t('rail.band'), bandSettings = P(band, t('menu.settings'));
  return [
    // Pages and tabs
    { title: t('rail.liedjes'), where: page, href: '/liedjes', words: 'liedjes songs nummers repertoire' },
    { title: t('rail.setlijsten'), where: page, href: '/setlijsten', words: 'setlijsten setlist sets optreden volgorde' },
    { title: t('rail.planner'), where: page, href: '/planner', words: 'planner agenda rooster beschikbaarheid kalender repetitie optreden kan' },
    { title: t('rail.oefenen'), where: page, href: '/oefenen', words: 'oefenen werklijst trainer wisseltrainer practice' },
    { title: t('rail.opnames'), where: page, href: '/opnames', words: 'opnames recordings sessies takes audio' },
    { title: t('rail.overleg'), where: page, href: '/overleg', words: 'overleg chat kanalen berichten onderwerpen alle gesprekken inbox privé ruimtes' },
    { title: t('rail.scene'), where: page, href: '/scene', words: 'scene agenda jams uitgaan optredens' },
    { title: 'Pleinen', where: t('rail.scene'), href: '/scene/pleinen', words: 'pleinen forum plein café regio genre instrument onderwerp muzikanten' },
    { title: 'Prikbord', where: t('rail.scene'), href: '/scene/prikbord', words: 'bandlid zoeken gezocht invaller project jammen oproep' },
    { title: 'Muzikanten', where: t('rail.scene'), href: '/scene/muzikanten', words: 'muzikantkaart zoeken' },
    { title: 'Bands en de bandgids', where: t('rail.scene'), href: '/scene/bands', words: 'bandgids directory verbinden contact andere bands vermelding' },
    { title: t('rail.grepen'), where: page, href: '/grepen', words: 'grepen akkoorden chords bibliotheek collecties voicings diagrammen' },
    { title: t('rail.band'), where: page, href: '/band', words: 'band overzicht galerij statistiek kroniek' },
    { title: t('bandtab.leden'), where: band, href: '/band/leden', words: 'leden members rollen invallers aanhang' },
    { title: t('bandset.waiting'), where: P(band, t('bandtab.leden')), href: '/band/leden#wacht', words: 'wacht op jullie aanvragen goedkeuren toelaten vertrek in memoriam wachten' },
    { title: t('firstday.invite'), where: P(band, t('bandtab.leden')), href: '/band/leden#uitnodigen', words: 'iemand uitnodigen uitnodiging link invite lid invaller aanhang toevoegen' },
    { title: t('bandset.links'), where: P(band, t('bandtab.leden')), href: '/band/leden#links', at: '#activeLinks', words: 'actieve links intrekken uitnodigingen deellinks apparaatcodes' },
    { title: t('bandtab.bandpagina'), where: band, href: '/band/bandpagina', words: 'bandpagina openbaar logo bio over de band regio genres links profiel' },
    { title: t('firstchannel.releases'), where: P(band, t('bandtab.bandpagina')), href: '/band/bandpagina#uitgaven', words: 'uitgaven releases uitgebracht' },
    { title: t('bandset.directory'), where: P(band, t('bandtab.bandpagina')), href: '/band/bandpagina#bandgids', words: 'vermelding in de bandgids vindbaar directory listing gevonden worden' },
    { title: t('bandset.shared'), where: P(band, t('bandtab.bandpagina')), href: '/band/bandpagina#gevonden', words: 'repertoire-overlap repertoire kent nummers invaller prikbord' },
    { title: t('bandset.available'), where: P(band, t('bandtab.bandpagina')), href: '/band/bandpagina#boekbaar', words: 'boekbaar bemiddeling organisator boeken optreden' },
    { title: t('bandtab.instellingen'), where: band, href: '/band/instellingen', words: 'bandinstellingen instellingen band' },
    { title: t('bandset.name'), where: bandSettings, href: '/band/instellingen#bandnaam', words: 'bandnaam naam hernoemen' },
    { title: t('bandset.admit'), where: P(bandSettings, t('bandset.access')), href: '/band/instellingen#nieuweLeden', words: 'wie laat iemand toe goedkeuring tweede lid toelaten keuren toegang' },
    { title: t('bandset.plan'), where: bandSettings, href: '/band/instellingen#plan', words: 'plan en gebruik opslag ruimte meer nodig' },
    { title: t('bandset.downloadBand'), where: P(bandSettings, t('bandset.data')), href: '/band/instellingen#gegevens', words: 'band exporteren export backup download zip' },
    { title: t('bandset.rest'), where: P(bandSettings, t('set.gIngrijpend')), href: '/band/instellingen#rusten', words: 'de band laten rusten stoppen wekken pauze' },
    { title: t('bandset.close'), where: P(bandSettings, t('set.gIngrijpend')), href: '/band/instellingen#opheffen', words: 'band opheffen verwijderen stoppen' },
    { title: t('bandset.rules'), where: band, href: '/band/afspraken', words: 'bandafspraken afspraken regels' },
    { title: t('bandset.history'), where: band, href: '/band/kroniek', words: 'kroniek geschiedenis tijdlijn' },
    { title: t('bandset.learn'), where: band, href: '/band/leerlijst', words: 'leerlijst leren nieuwe nummers' },
    { title: t('bandtab.podium'), where: band, href: '/band/podiumplan', words: 'podiumplan stage plot inputlijst stageplot podium' },
    { title: t('bandtab.spullen'), where: band, href: '/band/spullen', words: 'spullen lenen uitlenen uitleen apparatuur inventaris versterker terugbrengen' },
    { title: t('bandtab.pot'), where: band, href: '/band/pot', words: 'pot geld kas kosten saldo' },
    { title: t('bandset.stats'), where: band, href: '/band/statistiek', words: 'statistiek stats cijfers jaar' },
    { title: t('rail.ik'), where: page, href: '/ik', words: 'ik overzicht mij mijn bands geld opslag account' },
    { title: t('ov.editProfile'), where: set, href: '/ik/profiel', words: 'profiel naam foto rollen instrumenten meenemen jij' },
    { title: t('agenda.mine'), where: ik, href: '/ik/agenda', words: 'mijn agenda agenda alle bands rooster' },
    { title: t('ik.tabCard'), where: ik, href: '/ik/muzikantkaart', words: 'muzikantkaart profiel instrumenten regio vindbaar' },
    { title: t('ik.tabInvite'), where: ik, href: '/ik/uitnodigen', words: 'uitnodigen muzikant uitnodiging link vriend erbij' },
    { title: 'Invallerlijst', where: P(ik, t('ik.tabCard')), href: '/ik/muzikantkaart#invallerlijst', words: 'invaller beschikbaar last-minute' },
    { title: 'Nummers die ik ken', where: P(ik, t('ik.tabCard')), href: '/ik/muzikantkaart', words: 'repertoire lijst covers' },
    { title: t('ik.tabWbw'), where: ik, href: '/ik/wiebetaaldwat', words: 'wie betaalde wat wbw kosten delen schulden betalen' },
    { title: t('talk.contactRequests'), where: P(t('rail.overleg'), t('talk.inbox')), href: '/overleg/inbox#pvIn', words: 'contactverzoeken verzoeken beantwoorden accepteren negeren koffie' },
    { title: t('ik.tabPrivacy'), where: set, href: '/ik/privacy', words: 'privacy blokkeren geblokkeerd vindbaar' },
    { title: t('menu.account'), where: set, href: '/ik/account', words: 'account inloggen wachtwoord passkey sleutel' },
    { title: t('account.hadBefore'), where: acc, href: '/ik/account', at: '[data-row=return]', words: t('account.hadBeforeSearch') },
    { title: t('account.phraseH'), where: acc, href: '/ik/account', words: 'herstelcode herstel recovery code kwijt' },
    { title: t('account.devicesH'), where: P(set, t('set.gApparaten')), href: '/ik/instellingen#apparaten', at: '#myDevices', words: 'mijn apparaten devices sessies afmelden' },
    { title: t('account.signOut'), where: P(set, t('set.gApparaten')), href: '/ik/instellingen#apparaten', at: '[data-row=out]', words: 'uitloggen afmelden logout' },
    { title: t('menu.settings'), where: ik, href: '/ik/instellingen', words: 'instellingen settings voorkeuren' },
    // Ik → Instellingen, outside the settings list
    { title: t('set.pedal'), where: dev, href: '/ik/instellingen', at: '[data-ik=pedal]', words: 'pedaal pedal bluetooth voetpedaal voetschakelaar bladomslaan pagina omslaan podium toets' },
    { title: t('set.widths'), where: dev, href: '/ik/instellingen', at: '[data-ik=widths]', words: 'paneelbreedtes breedte zijpaneel lijst' },
    { title: 'Offline', where: dev, href: '/ik/instellingen', at: '.ikoff', words: 'zonder internet offline bewaren cache opslag' },
    { title: t('set.notifyH'), where: meld, href: '/ik/instellingen#meldingen', at: '#ikNotify', words: 'meldingen op dit apparaat notificaties push meldingen browser' },
    { title: t('set.mailNotifyH'), where: meld, href: '/ik/instellingen#meldingen', at: '#ikMail', words: 'meldingen per e-mail mail email e-mail afmelden uitschrijven' },
    { title: t('set.mailH'), where: acc, href: '/ik/account', at: '#aMail', words: 'e-mailadres mail email e-mail adres herstellen inloggen' },
    { title: 'Tips op het juiste moment', where: meld, href: '/ik/instellingen#meldingen', at: '[data-field=moments]', words: 'tips momentkaarten' },
    { title: 'Installeren als app', where: dev, href: '/ik/instellingen#dit-apparaat', words: 'app beginscherm installeren homescreen ipad iphone android' },
    { title: t('set.tune'), where: 'Oefenen', href: '/oefenen', at: '#prTune', words: 'stemmen stemapparaat tuner stemmen' },
  ];
}

let extra: () => Place[] = () => [];
/** The settings list of Ik → Instellingen adds its fields (ik.ts). */
export function registerPlaces(p: Place[] | (() => Place[])) { extra = typeof p === 'function' ? p : () => p }

export const norm = (s: string) => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9#♯♭ ]+/g, ' ');

/** The places matching q, best first: title start, title word, title, keywords. */
export function placeHits(q: string, list: Place[] = [...base(), ...extra()], max = 6): Place[] {
  const words = norm(q).split(/\s+/).filter(w => w.length >= 2);
  if (!words.length) return [];
  const scored: [number, Place][] = [];
  for (const p of list) {
    const t = norm(p.title), all = `${t} ${norm(p.words ?? '')} ${norm(p.where)}`;
    if (!words.every(w => all.includes(w))) continue;
    const w0 = words[0];
    const s = t.startsWith(w0) ? 0 : t.split(' ').some(x => x.startsWith(w0)) ? 1 : t.includes(w0) ? 2 : 3;
    scored.push([s, p]);
  }
  return scored.sort((a, b) => a[0] - b[0] || a[1].title.length - b[1].title.length).slice(0, max).map(x => x[1]);
}

// The dialog also receives band results. A setting matching on keywords
// must not win over the exact title a musician just typed. On a tie
// keep all choices visible and wait for an explicit selection.
export function preferredHit<T extends { title: string; kind?: string }>(q: string, matches: T[]): T | undefined {
  if (matches.length <= 1) return matches[0];
  const title = q.trim().toLowerCase();
  const exact = matches.filter(h => h.title.trim().toLowerCase() === title);
  // A published take often repeats the chart's title. Go directly to
  // a unique chart on Enter. Two bands with that chart need a choice.
  if (exact.length > 1 && exact.every(h => h.kind === 'song' || h.kind === 'recording')) {
    const songs = exact.filter(h => h.kind === 'song');
    if (songs.length === 1) return songs[0];
  }
  return exact.length === 1 ? exact[0] : undefined;
}

/** After going to a place: scroll to its spot and highlight it for a moment.
 * The page may still redraw itself after it first shows (Instellingen does
 * once its server switches arrive), replacing the field; keep the field in
 * view and highlighted until the moment is over, whichever node holds it. */
export function land(p: Place) {
  const sel = p.at ?? (p.href.includes('#') ? '' : '');
  if (!sel) return;
  const t0 = Date.now();
  let box: HTMLElement | null = null, until = 0;
  // A row of Instellingen lights up as a whole; a folded one unfolds first.
  const find = () => { const el = document.querySelector<HTMLElement>(sel); if (el) reveal(el); return el?.closest<HTMLElement>('.srow') ?? el?.closest<HTMLElement>('.field') ?? el };
  const tick = () => {
    const now = Date.now();
    if (box?.isConnected) { if (now >= until) { box.classList.remove('plflash'); return } }
    else {
      const b = find();
      if (b && b.offsetParent) {
        b.scrollIntoView({ block: 'center', behavior: box ? 'auto' : 'smooth' });
        b.classList.add('plflash');
        if (!box) until = now + 2200;
        box = b;
      } else if (!box && now - t0 >= 3000) return;
      else if (box && now >= until) return;
    }
    setTimeout(tick, 100);
  };
  setTimeout(tick, 50);
}
