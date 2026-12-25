import nl from '../../i18n/nl.json' with { type: 'json' };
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
// Preserve Dutch search aliases even when the displayed setting is translated.
export function keywords(key: keyof typeof nl) {
  return [t(key), nl[key]].join(' ');
}

function base(): Place[] {
  const page = t('places.page'), ik = t('rail.ik'), set = P(ik, t('menu.settings')), acc = P(set, t('menu.account')), dev = P(set, t('set.device')), meld = P(set, t('set.gMeldingen'));
  const band = t('rail.band'), bandSettings = P(band, t('menu.settings'));
  return [
    // Pages and tabs
    { title: t('rail.liedjes'), where: page, href: '/liedjes', words: keywords('uiScene.liedjesSongsNummersRepertoire') },
    { title: t('rail.setlijsten'), where: page, href: '/setlijsten', words: keywords('uiScene.setlijstenSetlistSetsOptredenVolgorde') },
    { title: t('rail.planner'), where: page, href: '/planner', words: [keywords('uiScene.plannerAgendaRoosterBeschikbaarheidKalender'), 'planner'].join(' ') },
    { title: t('rail.oefenen'), where: page, href: '/oefenen', words: keywords('uiScene.oefenenWerklijstTrainerWisseltrainerPractice') },
    { title: t('rail.opnames'), where: page, href: '/opnames', words: keywords('uiScene.opnamesRecordingsSessiesTakesAudio') },
    { title: t('rail.overleg'), where: page, href: '/overleg', words: [keywords('uiScene.overlegChatKanalenBerichtenOnderwerpen'), 'alle', 'gesprekken'].join(' ') },
    { title: t('rail.scene'), where: page, href: '/scene', words: 'scene agenda jams uitgaan optredens' },
    { title: t('talk.pleinen'), where: t('rail.scene'), href: '/scene/pleinen', words: 'pleinen forum plein café regio genre instrument onderwerp muzikanten' },
    { title: t('landing.ss2H'), where: t('rail.scene'), href: '/scene/prikbord', words: keywords('uiScene.bandlidZoekenGezochtInvallerProject') },
    { title: t('venue.people'), where: t('rail.scene'), href: '/scene/muzikanten', words: keywords('uiScene.muzikantkaartZoeken') },
    { title: t('uiScene.bandsEnDeBandgids'), where: t('rail.scene'), href: '/scene/bands', words: keywords('uiScene.bandgidsDirectoryVerbindenContactAndere') },
    { title: t('rail.grepen'), where: page, href: '/grepen', words: keywords('uiScene.grepenAkkoordenChordsBibliotheekCollecties') },
    { title: t('rail.band'), where: page, href: '/band', words: 'band overzicht galerij statistiek kroniek' },
    { title: t('bandtab.leden'), where: band, href: '/band/leden', words: keywords('uiScene.ledenMembersRollenInvallersAanhang') },
    { title: t('bandset.waiting'), where: P(band, t('bandtab.leden')), href: '/band/leden#wacht', words: keywords('uiScene.wachtOpJullieAanvragenGoedkeuren') },
    { title: t('firstday.invite'), where: P(band, t('bandtab.leden')), href: '/band/leden#uitnodigen', words: keywords('uiScene.iemandUitnodigenUitnodigingLinkInvite') },
    { title: t('bandset.links'), where: P(band, t('bandtab.leden')), href: '/band/leden#links', at: '#activeLinks', words: 'actieve links intrekken uitnodigingen deellinks apparaatcodes' },
    { title: t('bandtab.bandpagina'), where: band, href: '/band/bandpagina', words: keywords('uiScene.bandpaginaOpenbaarLogoBioOver') },
    { title: t('firstchannel.releases'), where: P(band, t('bandtab.bandpagina')), href: '/band/bandpagina#uitgaven', words: keywords('publish.guideWords') + ' ' + keywords('uiScene.eenTakeVanDeBand') },
    { title: t('bandset.directory'), where: P(band, t('bandtab.bandpagina')), href: '/band/bandpagina#bandgids', words: 'vermelding in de bandgids vindbaar directory listing gevonden worden' },
    { title: t('bandset.shared'), where: P(band, t('bandtab.bandpagina')), href: '/band/bandpagina#gevonden', words: 'repertoire-overlap repertoire kent nummers invaller prikbord' },
    { title: t('bandset.available'), where: P(band, t('bandtab.bandpagina')), href: '/band/bandpagina#boekbaar', words: keywords('uiScene.boekbaarBemiddelingOrganisatorBoekenOptreden') },
    { title: t('bandtab.instellingen'), where: band, href: '/band/instellingen', words: keywords('uiScene.bandinstellingenInstellingenBand') },
    { title: t('bandset.name'), where: bandSettings, href: '/band/instellingen#bandnaam', words: keywords('uiScene.bandnaamNaamHernoemen') },
    { title: t('bandset.admit'), where: P(bandSettings, t('bandset.access')), href: '/band/instellingen#nieuweLeden', words: keywords('uiScene.wieLaatIemandToeGoedkeuring') },
    { title: t('bandset.plan'), where: bandSettings, href: '/band/instellingen#plan', words: keywords('uiScene.planEnGebruikOpslagRuimte') },
    { title: t('bandset.downloadBand'), where: P(bandSettings, t('bandset.data')), href: '/band/instellingen#gegevens', words: 'band exporteren export backup download zip' },
    { title: t('bandset.rest'), where: P(bandSettings, t('set.gIngrijpend')), href: '/band/instellingen#rusten', words: 'de band laten rusten stoppen wekken pauze' },
    { title: t('bandset.close'), where: P(bandSettings, t('set.gIngrijpend')), href: '/band/instellingen#opheffen', words: keywords('uiScene.bandOpheffenVerwijderenStoppen') },
    { title: t('bandset.rules'), where: band, href: '/band/afspraken', words: [keywords('uiScene.bandafsprakenAfsprakenRegels'), 'bandafspraken'].join(' ') },
    { title: t('bandset.history'), where: band, href: '/band/kroniek', words: 'kroniek geschiedenis tijdlijn' },
    { title: t('bandset.learn'), where: band, href: '/band/leerlijst', words: keywords('uiScene.leerlijstLerenNieuweNummers') },
    { title: t('bandtab.podium'), where: band, href: '/band/podiumplan', words: 'podiumplan stage plot inputlijst stageplot podium' },
    { title: t('bandtab.spullen'), where: band, href: '/band/spullen', words: 'spullen lenen uitlenen uitleen apparatuur inventaris versterker terugbrengen' },
    { title: t('bandtab.pot'), where: band, href: '/band/geld', words: 'pot geld kas kosten saldo' },
    { title: t('bandset.stats'), where: band, href: '/band/statistiek', words: 'statistiek stats cijfers jaar' },
    { title: t('rail.ik'), where: page, href: '/ik', words: keywords('uiScene.ikOverzichtMijMijnBands') },
    { title: t('ov.editProfile'), where: set, href: '/ik/profiel', words: keywords('uiScene.profielNaamFotoRollenInstrumenten') },
    { title: t('agenda.mine'), where: ik, href: '/ik/agenda', words: keywords('uiScene.mijnAgendaAgendaAlleBands') },
    { title: t('personalMusic.title'), where: P(ik, t('ov.own')), href: '/ik/opnames#releases', words: keywords('publish.myReleases') + ' ' + keywords('uiIk.uitbrengen') },
    { title: t('ik.tabCard'), where: ik, href: '/ik/muzikantkaart', words: 'muzikantkaart profiel instrumenten regio vindbaar' },
    { title: t('ik.tabInvite'), where: ik, href: '/ik/uitnodigen', words: keywords('uiScene.uitnodigenMuzikantUitnodigingLinkVriend') },
    { title: t('firstsub.list'), where: P(ik, t('ik.tabCard')), href: '/ik/muzikantkaart#invallerlijst', words: 'invaller beschikbaar last-minute' },
    { title: t('firstbook.heading'), where: P(ik, t('ik.tabCard')), href: '/ik/muzikantkaart', words: 'repertoire lijst covers' },
    { title: t('ik.tabMoney'), where: ik, href: '/ik/geld', words: keywords('uiScene.wieBetaaldeWatWbwKosten') },
    { title: t('dep.title'), where: ik, href: '/ik/invalwerk', words: keywords('dep.search') },
    { title: t('talk.contactRequests'), where: P(t('rail.overleg'), t('talk.inbox')), href: '/overleg/inbox#pvIn', words: 'contactverzoeken verzoeken beantwoorden accepteren negeren koffie' },
    { title: t('ik.tabPrivacy'), where: set, href: '/ik/privacy', words: 'privacy contact blokkeren geblokkeerd vindbaar' },
    { title: t('menu.account'), where: set, href: '/ik/account', words: keywords('uiScene.accountInloggenWachtwoordPasskeySleutel') },
    { title: t('account.hadBefore'), where: acc, href: '/ik/account', at: '[data-row=return]', words: t('account.hadBeforeSearch') },
    { title: t('account.phraseH'), where: acc, href: '/ik/account', words: 'herstelcode herstel recovery code kwijt' },
    { title: t('account.devicesH'), where: P(set, t('set.gApparaten')), href: '/ik/instellingen#apparaten', at: '#myDevices', words: keywords('uiScene.mijnApparatenDevicesSessiesAfmelden') },
    { title: t('account.signOut'), where: P(set, t('set.gApparaten')), href: '/ik/instellingen#apparaten', at: '[data-row=out]', words: 'uitloggen afmelden logout' },
    { title: t('menu.settings'), where: ik, href: '/ik/instellingen', words: keywords('uiScene.instellingenSettingsVoorkeuren') },
    // Ik → Instellingen, outside the settings list
    { title: t('set.pedal'), where: dev, href: '/ik/instellingen', at: '[data-ik=pedal]', words: 'pedaal pedal bluetooth voetpedaal voetschakelaar bladomslaan pagina omslaan podium toets midi drumpad pad programmawissel program change klank keyboard' },
    { title: t('set.widths'), where: dev, href: '/ik/instellingen', at: '[data-ik=widths]', words: 'paneelbreedtes breedte zijpaneel lijst' },
    { title: t('shell.offline'), where: dev, href: '/ik/instellingen', at: '.ikoff', words: keywords('uiScene.zonderInternetOfflineBewarenCache') },
    { title: t('set.notifyH'), where: meld, href: '/ik/instellingen#meldingen', at: '#ikNotify', words: keywords('uiScene.meldingenOpDitApparaatNotificaties') },
    { title: t('set.mailNotifyH'), where: meld, href: '/ik/instellingen#meldingen', at: '#ikMail', words: 'meldingen per e-mail mail email e-mail afmelden uitschrijven' },
    { title: t('set.mailH'), where: acc, href: '/ik/account', at: '#aMail', words: 'e-mailadres mail email e-mail adres herstellen inloggen' },
    { title: t('set.tipsRow'), where: meld, href: '/ik/instellingen#meldingen', at: '[data-field=moments]', words: 'tips momentkaarten' },
    { title: t('help.setting'), where: meld, href: '/ik/instellingen#meldingen', at: '[data-field=help]', words: t('help.button') },
    { title: t('uiScene.installerenAlsApp'), where: dev, href: '/ik/instellingen#dit-apparaat', words: 'app beginscherm installeren homescreen ipad iphone android' },
    { title: t('set.tune'), where: t('rail.oefenen'), href: '/oefenen', at: '#prTune', words: keywords('uiScene.stemmenStemapparaatTunerStemmen') },
  ];
}

const providers = new Map<string, () => Place[]>();
const extra = () => [...providers.values()].flatMap(f => f());
/** More places, one list per source: the settings list of Ik → Instellingen adds its fields
 *  (ik.ts), Hulp its chapters and explanations (hulp.ts). The same key replaces its list. */
export function registerPlaces(p: Place[] | (() => Place[]), key = 'ik') { providers.set(key, typeof p === 'function' ? p : () => p) }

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
