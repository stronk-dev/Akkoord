// Conservative review candidates, not a translation percentage. Source
// counts include repeated controls on different lines. A destination counts
// each distinct rendered snippet once, even if it is also a tooltip.
import { readFileSync, readdirSync } from 'node:fs';

const areas = {
  Liedjes: /^(aanvullen|akkoorden|arrange|bronnen|bulk|changeproposal|choose|chordpro|clicksettings|demaat|dupes|edition|editor|gereedschap|grepen|histdiff|import|ink|instpick|instrumentfor|kantbar|kiezen|lanefold|lesbrief|lookup|meetikken|metronome|oefenmaten|part|performance|pitch|practice|prepare|reading|repertoire|roleicon|secbar|seclist|set|sheet|sing|song|source|speed|staff|stage|tabedit|takenrol|tuner|versions|volgen|work|wrapup)/,
  Agenda: /^(afspraak|afspraken|aftellen|agenda|availability|avond|brief|draaiboek|firstday|gigannounce|hostnight|invaller|invalreason|lineup|needs|planner|played|playlog|quorum|reeks|rehearsal|reminders|repetitie|reppure|sessies|session|travel|upcoming|weekly)/,
  Opnames: /^(archive|audio|camera|capture|embedhint|fwhls|knip|listen|media|mic|mini|moments|nowplaying|ownlibrary|playback|player|playstate|plot|premiere|rec(?!laim|ommend)|release|spoor|spotify(?!admin)|stemload|strook|take(?!nrol)|thumbwave|toonmix|track|uitlijnen|video|wavegesture)/,
  Overleg: /^(conv|emoji|filespanel|gesprek|kanaal|overleg|plein|talk|threads)/,
  Scene: /^(askline|bemiddeling|boekbaar|broadcast|coffee|live|luisteren|muzikant|places|prikbord|region|scene)/,
  Band: /^(band(?!switch)|costnotice|crew|fanjoin|gear|growth|pot|stats|uitnodigen|wbw)/,
  Ik: /^(account|avatar|badges|cardpublish|datarights|ik|install|language|mail|notify|offline|passkey|prefs|profile|reclaim|recoverywords|security|settingsui|today)/,
  Beheer: /^(admin|beheer|catalogueadmin|catstatus|jobsview|machinesview|netcheckview|serversetup|spotifyadmin)/,
  Landing: /^(aanvraag|about|demo|gone|landing|login|privacy|trialinvite)/,
};
export function areaOf(file) {
  const name = file.split('/').at(-1);
  return Object.keys(areas).find(key => areas[key].test(name)) ?? 'Shell';
}

const dutch = /\b(?:speelt|opent|maakt|analyseren|bewaard|uitvoeringen?|gepubliceerde|(?<!-)voorstel|verstuurd|gekoppeld|ontkoppeld|koppeling|aan|alle|alleen|alles|als|al|ander[es]?|anders|andere|ben|bezig|bij|binnen|buiten|deze|dit|doen|door|een|eerste|geen|gebruiken|geef|geweest|heb|hebben|heeft|het|hoe|hier|iedereen|iets|ik|is er|je|jij|jouw|kan|kies|klaar|klopt|kom|komt|krijg|kun|later|laatste|leden|liever|maar|mijn|misschien|moet|naar|niet|niets|nog|nu|of je|om te|onze|ook|opnieuw|over|per liedje|persoon|stap|terug|toe|uit|uitnodigen|van|verder|voor|waar|waarom|wanneer|wat|wel|wij|wil|wordt|zien|zijn|zo|zonder|zou|afspraak|afspraken|afspelen|akkoorden|annuleren|antwoord|bandlid|bandleden|bedrag|beheer|bevestigen|bewerken|bijwerken|delen|dempen|gesprek|gewijzigd|greep|grepen|instellingen|koppelen|laden|leeg|liedjes?|luisteren|maand|maken|meer|melding|mislukt|naam|nieuw|nieuwe|oefenen|omlaag|omhoog|opname[ns]?|opslaan|optreden|opnieuw|overleg|plaatsen|privé|repetitie|sessie|setlijst|sluiten|speel|spelen|spreken|stemmen|toevoegen|verwijderen|volgen|volgende|voorbeeld|vorige|wijzigen|wacht|wachtwoord|zang|zoeken)\b/iu;

// Source only (never the rendered check, where French and English share
// them): short Dutch words that join a sentence around a value (W63).
const dutchSource = /\b(?:de|die|dat|en|er|na|op|te|tot|uit|met|dan|nog|wie|elke?|eigen|jullie|tussen|onder|vraagt|vragen|volgt|tijd|regels?|gewijzigde|bandpagina)\b/iu;

// Legitimate Dutch in the app source, never shown as a translatable label:
// music terms that stay as written, and the Dutch fallback of a catalogue
// line. Search words (`words: '…'`) match what a person types and are
// skipped wholesale. Add here only what must stay Dutch in every language.
export const ALLOW = new Set([
  'Gitaar', // a default part name, stored with the song (Bas, Gitaar, Drums)
  'na na na, du-wa dei', // the landing page's scat sample: never lyrics, never translated
  'De Wolven', // fictional band name in the landing page's command example
]);

// Letter pairs English words seldom have and Dutch words often do.
const dutchSpelling = /ij|ee|oe|aa|uu|ui|sch|eu/i;

// A sentence may name a website (spotify.com); that alone is not code.
const site = text => / /.test(text) ? text.replace(/\b[a-z][\w-]*\.(?:com|nl|org|net|io)\b/g, 'site') : text;

export function scan(source, shell = false) {
  const found = [];
  const patterns = {
    // A translated suffix can otherwise mask a Dutch prefix before a dynamic value.
    template: /(?:`|>)([\p{L}][\p{L} ,:!?-]{1,70})\$\{/gu,
    attribute: /(?:aria-label|placeholder|data-tip|title|alt)="([^"<>]{2,350})"/g,
    markup: />([^<>\n]{2,350})</g,
    literal: /(?<![\w-])['"]([^'"\n<>]{1,260})['"]/g,
    // A short label handed to a helper (a toast, a button's tip) may be one
    // word or miss the common words above; Dutch spelling gives it away.
    argument: /(?<!\b(?:el|getElementById|querySelector|closest))[(,]\s*['"]([A-Z][\p{Ll}]+(?: [\p{Ll}]+){0,5}[.!?]?)['"]\s*(?=[,)])/gu,
  };
  for (const [i, full] of source.split(/\r?\n/).entries()) {
    if (/^\s*(?:\/\/|\/\*|\*|import |export type )/.test(full)) continue;
    const line = full.replace(/\bwords:\s*(['"`])[^'"`]*\1/g, '');
    if (shell && line.includes('data-i18n')) continue; // translated fallback labels
    const seen = new Set();
    for (const [kind, pattern] of Object.entries(patterns)) {
      for (const [, raw] of line.matchAll(pattern)) {
        const text = raw.replace(/\$\{[^{}]*\}/g, '…').trim().replace(/\s+/g, ' ');
        if (!(dutch.test(text) || dutchSource.test(text) || (kind === 'argument' && dutchSpelling.test(text))) || seen.has(text) || ALLOW.has(text) || /[{};]|^[./#]|\w\.\w|\w\(|=>|\b(?:const|return|data-|if\s*\()/.test(site(text)) || /^[a-z0-9-]+(?: [a-z0-9-]+)*$/.test(text) && text.includes('-')) continue;
        // One word counts when it is a fragment joined to a value (' opnames').
        if (kind === 'literal' && (raw.length < 3 || !text.includes(' ') && raw === raw.trim())) continue;
        if (kind === 'template' && text.endsWith('-') && /\.download\s*=/.test(line)) continue; // filename prefix
        seen.add(text);
        found.push({ line: i + 1, kind, text });
      }
    }
  }
  return found;
}

const root = new URL('../', import.meta.url);
// The app's files, plus the pure modules whose return values are shown as
// they are (the sheet notes of reading.ts and vorm.ts, E74).
export function appFiles() {
  return ['web/app.html', ...readdirSync(new URL('web/src/app/', root)).sort()
    .filter(name => name.endsWith('.ts') && !name.endsWith('.test.ts') && !/^(?:emojidata|icons|netherlands)\.ts$/.test(name))
    .map(name => 'web/src/app/' + name), 'web/src/song/reading.ts', 'web/src/song/vorm.ts'];
}

export function sources() {
  const files = appFiles();
  const counts = {}, snippets = [];
  for (const file of files) {
    const matches = scan(readFileSync(new URL(file, root), 'utf8'), file.endsWith('.html'));
    if (!matches.length) continue;
    const area = areaOf(file);
    (counts[area] ??= {})[file] = matches.length;
    for (const hit of matches) snippets.push({ area, file, ...hit });
  }
  return { counts, snippets };
}

export function changes(before, after) {
  const diffs = [];
  for (const area of new Set([...Object.keys(before), ...Object.keys(after)])) {
    const a = before[area] ?? {}, b = after[area] ?? {};
    for (const file of new Set([...Object.keys(a), ...Object.keys(b)])) {
      const delta = (b[file] ?? 0) - (a[file] ?? 0);
      if (delta) diffs.push({ area, file, delta });
    }
  }
  return diffs;
}

// Compare whole controls against the target catalogue first. Some words
// occur naturally in both languages (e.g. French "je" and German "hier").
export function remainder(strings, nl, translated) {
  const normal = s => s.replace(/<[^>]*>/g, '').trim().replace(/\s+/g, ' ');
  const known = new Set(Object.values(translated).map(normal));
  const labels = new Set(Object.values(nl).map(normal).filter(s => s.length >= 3 && !s.includes('{')));
  return [...new Set(strings.map(normal))].filter(s => !known.has(s) &&
    (labels.has(s) || dutch.test(s))).sort();
}

// node test/dutchleft.mjs --list for review; --counts for a new baseline
// after reviewing decreases. Never update the baseline during a test.
if (import.meta.main) {
  const { counts, snippets } = sources();
  if (process.argv.includes('--counts')) console.log(JSON.stringify(counts, null, 2));
  else for (const {area, file, line, kind, text} of snippets) console.log(`${area}\t${file}:${line}\t${kind}\t${text}`);
}
