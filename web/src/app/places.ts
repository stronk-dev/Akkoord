// Pages and settings for the global search (search.ts): "pedaal" finds Ik →
// Instellingen → Pedaal, "uitnodigen" finds Band → Leden. Pure and local:
// no server query, works offline. The settings list of Ik → Instellingen adds
// its own fields (registerPlaces, ik.ts), so a new setting is found without
// touching this file; the hand-written list covers pages, tabs and the
// settings that are not in that list. `at` is a selector on the landing page:
// the app scrolls to it and highlights it briefly (land()).

export interface Place { title: string; where: string; href: string; words?: string; at?: string }

const BASE: Place[] = [
  // Pages and tabs
  { title: 'Liedjes', where: 'Pagina', href: '/liedjes', words: 'songs nummers repertoire' },
  { title: 'Setlijsten', where: 'Pagina', href: '/setlijsten', words: 'setlist sets optreden volgorde' },
  { title: 'Planner', where: 'Pagina', href: '/planner', words: 'agenda rooster beschikbaarheid kalender repetitie optreden kan' },
  { title: 'Oefenen', where: 'Pagina', href: '/oefenen', words: 'werklijst trainer wisseltrainer practice' },
  { title: 'Opnames', where: 'Pagina', href: '/opnames', words: 'recordings sessies takes audio' },
  { title: 'Overleg', where: 'Pagina', href: '/overleg', words: 'chat kanalen berichten onderwerpen gesprekken ruimtes' },
  { title: 'Scene', where: 'Pagina', href: '/scene', words: 'agenda jams uitgaan optredens' },
  { title: 'Prikbord', where: 'Scene', href: '/scene/prikbord', words: 'bandlid zoeken gezocht invaller project jammen oproep' },
  { title: 'Muzikanten', where: 'Scene', href: '/scene/muzikanten', words: 'muzikantkaart zoeken' },
  { title: 'Bands en de bandgids', where: 'Scene', href: '/scene/bands', words: 'bandgids directory verbinden contact andere bands vermelding' },
  { title: 'Grepen', where: 'Pagina', href: '/grepen', words: 'akkoorden chords bibliotheek collecties voicings diagrammen' },
  { title: 'Band', where: 'Pagina', href: '/band', words: 'profiel logo bio' },
  { title: 'Leden', where: 'Band', href: '/band/leden', words: 'members rollen invallers aanhang' },
  { title: 'Iemand uitnodigen', where: 'Band → Leden', href: '/band/leden', words: 'uitnodiging link invite lid invaller aanhang toevoegen' },
  { title: 'Bandinstellingen', where: 'Band', href: '/band/instellingen', words: 'instellingen band' },
  { title: 'Wie laat iemand toe', where: 'Band → Instellingen', href: '/band/instellingen', words: 'goedkeuring tweede lid toelaten keuren' },
  { title: 'Vermelding in de bandgids', where: 'Band → Instellingen', href: '/band/instellingen#bandgids', words: 'bandgids vindbaar directory listing' },
  { title: 'Repertoire-overlap', where: 'Band → Instellingen', href: '/band/instellingen', words: 'repertoire kent nummers invaller prikbord' },
  { title: 'Band exporteren', where: 'Band → Instellingen', href: '/band/instellingen', words: 'export backup download zip' },
  { title: 'Bandafspraken', where: 'Band', href: '/band/afspraken', words: 'afspraken regels' },
  { title: 'Kroniek', where: 'Band', href: '/band/kroniek', words: 'geschiedenis tijdlijn' },
  { title: 'Leerlijst', where: 'Band', href: '/band/leerlijst', words: 'leren nieuwe nummers' },
  { title: 'Podiumplan', where: 'Band', href: '/band/podiumplan', words: 'stage plot inputlijst stageplot podium' },
  { title: 'Spullen', where: 'Band', href: '/band/spullen', words: 'lenen uitlenen uitleen apparatuur inventaris versterker terugbrengen' },
  { title: 'Pot', where: 'Band', href: '/band/pot', words: 'geld kas kosten saldo' },
  { title: 'Statistiek', where: 'Band', href: '/band/statistiek', words: 'stats cijfers jaar' },
  { title: 'Ik', where: 'Pagina', href: '/ik', words: 'profiel mij mijn' },
  { title: 'Mijn agenda', where: 'Ik', href: '/ik/agenda', words: 'agenda alle bands rooster' },
  { title: 'Muzikantkaart', where: 'Ik', href: '/ik/muzikantkaart', words: 'profiel instrumenten regio vindbaar' },
  { title: 'Invallerlijst', where: 'Ik → Muzikantkaart', href: '/ik/muzikantkaart#invallerlijst', words: 'invaller beschikbaar last-minute' },
  { title: 'Nummers die ik ken', where: 'Ik → Muzikantkaart', href: '/ik/muzikantkaart', words: 'repertoire lijst covers' },
  { title: 'Wie betaalde wat', where: 'Ik', href: '/ik/wiebetaaldwat', words: 'wbw kosten delen schulden betalen' },
  { title: 'Privacy', where: 'Ik', href: '/ik/privacy', words: 'contactverzoeken blokkeren geblokkeerd vindbaar' },
  { title: 'Account', where: 'Ik', href: '/ik/account', words: 'inloggen wachtwoord passkey sleutel' },
  { title: 'Herstelcode', where: 'Ik → Account', href: '/ik/account', words: 'herstel recovery code kwijt' },
  { title: 'Mijn apparaten', where: 'Ik → Account', href: '/ik/account', words: 'devices sessies afmelden' },
  { title: 'Uitloggen', where: 'Ik → Account', href: '/ik/account', words: 'afmelden logout' },
  { title: 'Instellingen', where: 'Ik', href: '/ik/instellingen', words: 'settings voorkeuren' },
  // Ik → Instellingen, outside the settings list
  { title: 'Pedaal', where: 'Ik → Instellingen → Dit apparaat', href: '/ik/instellingen', at: '[data-ik=pedal]', words: 'pedal bluetooth voetpedaal voetschakelaar bladomslaan pagina omslaan podium toets' },
  { title: 'Paneelbreedtes', where: 'Ik → Instellingen → Dit apparaat', href: '/ik/instellingen', at: '[data-ik=widths]', words: 'breedte zijpaneel lijst' },
  { title: 'Offline', where: 'Ik → Instellingen → Dit apparaat', href: '/ik/instellingen', at: '.ikoff', words: 'zonder internet offline bewaren cache opslag' },
  { title: 'Meldingen op dit apparaat', where: 'Ik → Instellingen', href: '/ik/instellingen', at: '#ikNotify', words: 'notificaties push meldingen browser' },
  { title: 'Meldingen per e-mail', where: 'Ik → Instellingen', href: '/ik/instellingen', at: '#ikMail', words: 'mail email e-mail weekoverzicht afmelden uitschrijven' },
  { title: 'E-mailadres', where: 'Ik → Account', href: '/ik/account', at: '#aMail', words: 'mail email e-mail adres herstellen inloggen' },
  { title: 'Tips op het juiste moment', where: 'Ik → Instellingen', href: '/ik/instellingen', words: 'tips momentkaarten' },
  { title: 'Installeren als app', where: 'Ik → Instellingen', href: '/ik/instellingen', words: 'app beginscherm installeren homescreen ipad iphone android' },
  { title: 'Stemmen', where: 'Ik → Instellingen → Dit apparaat', href: '/ik/instellingen', words: 'stemapparaat tuner stemmen' },
];

let extra: Place[] = [];
/** The settings list of Ik → Instellingen adds its fields (ik.ts). */
export function registerPlaces(p: Place[]) { extra = p }

export const norm = (s: string) => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9#♯♭ ]+/g, ' ');

/** The places matching q, best first: title start, title word, title, keywords. */
export function placeHits(q: string, list: Place[] = [...BASE, ...extra], max = 6): Place[] {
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

/** After going to a place: scroll to its spot and highlight it for a moment.
 * The page may still redraw itself after it first shows (Instellingen does
 * once its server switches arrive), replacing the field; keep the field in
 * view and highlighted until the moment is over, whichever node holds it. */
export function land(p: Place) {
  const sel = p.at ?? (p.href.includes('#') ? '' : '');
  if (!sel) return;
  const t0 = Date.now();
  let box: HTMLElement | null = null, until = 0;
  const find = () => { const el = document.querySelector<HTMLElement>(sel); return el?.closest<HTMLElement>('.field') ?? el };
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
