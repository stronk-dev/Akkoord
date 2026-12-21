// "Server inrichten": per journey what is on, what is missing and what it
// needs, derived only from the server's own settings and status. Pure, so the
// states can be tested without a browser. Every action opens an existing
// Beheer control; nothing here changes a setting or starts a download.

import { short, NETWORK, type DatasetStatus } from './catstatus.ts';

export interface SetupFacts {
  lookup?: { deezer:boolean; spotify:boolean; youtube:boolean };
  catalogue?: {
    available?:boolean; free?:number;
    config:{ musicbrainz:boolean; chordonomicon:boolean; choco:boolean };
    datasets:(Partial<DatasetStatus> & { id:string; download:number; rows:number; running:boolean })[];
    // Where the index lives (M03): on this server, on the storage machine,
    // or off after that machine's access was revoked.
    location?:{ where:'local'|'worker'|'off'; worker?:{ free:number; datasets:(Partial<DatasetStatus> & { id:string; rows:number; running:boolean })[] } };
  };
  push:boolean; agenda:boolean;
  frameworks?: { connected:boolean; ready:boolean; verified:boolean; failures:number };
  // E-mail (adminmail.ts): the relay, its last test and the uses.
  mail?: { configured:boolean; on:boolean; test_ok:boolean; env:boolean; notices:boolean; digest:boolean; recovery:boolean };
  origin?:string; // this server's address, for the Spotify redirect URI hint
  about?: { operator_name:string; operator_contact:string };
  health?: { ffmpeg:boolean; backup:{ configured:boolean; stale?:boolean; missing?:boolean };
    stems_worker?:{ paused?:boolean; model?:string; stale?:boolean } };
  storage?: { default:string; s3:boolean; worker?:{ healthy:boolean; revoked:boolean; machine?:string; name?:string } };
  parts:{ available:boolean; online:boolean };
  // The result of "Verbinding testen", once the admin ran it on this page.
  net?:{ host:string; group:string; use:string; cause:string; text:string }[];
}
export type Need = 'sleutel'|'schijfruimte'|'machine'|'instelling'|'serverprogramma'|'netwerk';
export interface SetupItem { label:string; on:boolean; note?:string; need?:Need; optional?:boolean; to:string; action:string }
export type SetupState = 'aan'|'deels'|'uit'|'onbekend';
export interface Journey { id:string; title:string; state:SetupState; items:SetupItem[]; action:{ label:string; to:string } }

const url = (tab:string, focus:string) => '/beheer?' + new URLSearchParams({tab, focus});
const TO = {
  lookup:url('inrichten','admDiscovery'), index:url('inrichten','admIndex'), push:url('inrichten','admPushBox'),
  agenda:url('publiek','admAgendaBox'), mail:url('inrichten','admMailBox'), frameworks:url('inrichten','admFWBox'), about:url('publiek','admAbout'), health:url('bewaken','admHealth'),
  backup:url('bewaken','admBackup'), storage:url('machines','admStorage'), mirror:url('machines','admMachSummary'),
  compute:url('machines','admMachSummary'), where:url('machines','admCatWhere'), runs:url('machines','admMachSummary'),
  net:url('overzicht','admNetCheck'),
};
export { bytes } from './units.ts';
import { bytes } from './units.ts';
const names:Record<string,string> = {musicbrainz:'Lokale MusicBrainz-index', chordonomicon:'Akkoorden uit Chordonomicon', choco:'Akkoorden uit ChoCo'};
const adds:Record<string,string> = {
  musicbrainz:'Extra: zoeken zonder externe dienst en sneller koppelen aan opnames.',
  chordonomicon:'Extra: akkoordschema’s zoeken bij een Spotify-link.',
  choco:'Extra: akkoordschema’s zoeken op titel.',
};

// Catalogue datasets are optional extras. One that is off is proposed with
// the same disk check a refresh applies; it is never started from here. When
// it does not fit, the action opens the disk status instead.
function dataset(c:NonNullable<SetupFacts['catalogue']>, id:string):SetupItem {
  const where = c.location?.where ?? 'local', remote = where === 'worker' ? c.location?.worker : undefined;
  const local = c.datasets.find(x => x.id === id);
  const d = remote ? {...local, ...remote.datasets.find(x => x.id === id)} as typeof local : local;
  const free = remote ? remote.free : c.free;
  const enabled = !!c.config[id as keyof typeof c.config];
  const base = {label:names[id], optional:true, need:'schijfruimte' as Need, to:TO.index, action:'Catalogus bekijken'};
  if (where === 'off' && enabled) return {...base, on:false, to:TO.where, action:'Plek kiezen',
    note:'Uit: de opslagmachine is ingetrokken. Kies waar de catalogus staat; zoeken gebruikt intussen de online bronnen.'};
  if (!remote && c.available === false) return {...base, on:false, note:'Niet beschikbaar: de server draait zonder datamap.'};
  const at = remote ? ' · op de opslagmachine' : '';
  // A network cause points to the connection test (a local build only:
  // the storage machine's own reachability is not this server's).
  const net = !remote && NETWORK.has(d?.cause ?? '') ? {action:'Verbinding testen', to:TO.net} : {};
  const busy = d?.running ? short(d as DatasetStatus) : '';
  if (enabled && d?.rows) return {...base, on:true, note:d.rows.toLocaleString('nl-NL') + ' items' + at +
    (busy ? ' · wordt bijgewerkt: ' + busy : d.error ? ' · laatste update mislukt: ' + d.error : '')};
  if (enabled) return {...base, on:false, ...(d?.error && !d.running ? net : {}),
    note: d?.running ? 'Aangezet · ' + (busy || 'eerste download bezig') + '.' : d?.error ? 'Aangezet · nog niet gelukt: ' + d.error : 'Aangezet · wacht op de eerste download.'};
  const need = d?.need ?? 0;
  const head = `${adds[id]} Download ca. ${bytes(d?.download ?? 0)} · vraagt ${bytes(need)} vrij`;
  if (free == null) return {...base, on:false, to:TO.health, action:'Schijfruimte controleren',
    note:`${head} · vrije ruimte onbekend, dus een download start niet.`};
  if (free < need) return {...base, on:false, to:remote ? TO.index : TO.health, action:remote ? 'Catalogus bekijken' : 'Schijfruimte bekijken',
    note:`${head} · ${bytes(free)} vrij${at} · maak nog ${bytes(need - free)} vrij.`};
  return {...base, on:false, action:'Download voorstellen', note:`${head} · ${bytes(free)} vrij${at} · past.`};
}

// Only required items decide the state. Optional extras are listed with what
// they add and never make a card Deels.
function state(items:SetupItem[], known = true):SetupState {
  if (!known) return 'onbekend';
  const counted = items.filter(i => !i.optional);
  const on = counted.filter(i => i.on).length;
  return on === counted.length ? 'aan' : on ? 'deels' : 'uit';
}
function journey(id:string, title:string, items:SetupItem[], fallback:{label:string;to:string}, known = true):Journey {
  // A missing requirement first, then the first extra with a next step
  // (an unavailable or already enabled dataset has none).
  const open = items.find(i => !i.on && !i.optional) ?? items.find(i => !i.on && i.action !== 'Catalogus bekijken');
  return {id, title, items, state: state(items, known), action: open ? {label:open.action, to:open.to} : fallback};
}

// Spotify's dashboard asks for a redirect URI: the callback members use to
// link their own account (DESIGN §7.0c). The app runs in Spotify's personal
// tier: its owner needs Premium, and each member who links is added by hand.
export function spotifyHint(origin?:string) {
  return `Maak een app op developer.spotify.com en kies Web API. Vul als redirect-URI ${origin ? origin.replace(/\/$/, '') : 'het adres van deze server'}/api/oauth/spotify/callback in en kopieer Client ID en Client Secret. De eigenaar van de app heeft Spotify Premium nodig, anders stopt ook het zoeken. Leden koppelen hun eigen Spotify pas als je Spotify koppelen per lid aanzet en hun account toevoegt bij User Management in het dashboard.`;
}

// Which journey a probed host serves, and whether that part is in use.
function serves(f:SetupFacts, use:string, group:string):string|undefined {
  const l = f.lookup, c = f.catalogue, local = (c?.location?.where ?? 'local') === 'local';
  if (group === 'catalogue') {
    if (!local || !c?.config[use as keyof typeof c.config]) return undefined;
    return use === 'musicbrainz' ? 'liedjes' : 'akkoorden';
  }
  if (group === 'frameworks') return f.frameworks?.ready ? 'video' : undefined;
  if (group === 'push') return f.push ? 'meldingen' : undefined;
  if (group !== 'lookup') return undefined;
  return use === 'always' || l?.[use as keyof typeof l] ? 'liedjes' : undefined;
}
// After a connection test: one required item per journey whose hosts in use
// the server cannot reach.
function reach(f:SetupFacts, id:string):SetupItem[] {
  const bad = (f.net ?? []).filter(r => r.cause !== 'ok' && serves(f, r.use, r.group) === id);
  if (!f.net) return [];
  return bad.length ? [{label:'Verbinding', on:false, need:'netwerk', note:bad.map(r => r.text).join(' '), to:TO.net, action:'Verbinding testen'}] : [];
}

export function journeys(f:SetupFacts):Journey[] {
  const l = f.lookup, c = f.catalogue, h = f.health, s = f.storage;
  const songs:SetupItem[] = [
    {label:'MusicBrainz en iTunes', on:true, note:'Zonder sleutel, als een lid zoekt.', to:TO.lookup, action:'Zoekdiensten bekijken'},
    {label:'Deezer', on:!!l?.deezer, need:'instelling', note:l?.deezer ? 'Zonder sleutel.' : 'Uitgezet. Werkt zonder sleutel.', to:TO.lookup, action:'Deezer aanzetten'},
    {label:'Spotify', on:!!l?.spotify, optional:true, need:'sleutel', note:l?.spotify ? 'Sleutels ingesteld.' : 'Extra: Spotify-links en -spelers bij zoekresultaten. ' + spotifyHint(f.origin), to:url('inrichten','admSpotifyKeys'), action:'Spotify-sleutels invullen'},
    {label:'YouTube zoeken', on:!!l?.youtube, optional:true, need:'sleutel',
      note:l?.youtube ? 'Sleutel ingesteld.' : 'Extra: video’s zoeken vanuit Akkoord. Geplakte YouTube-links werken zonder sleutel.', to:TO.lookup, action:'YouTube-sleutel invullen'},
    ...(c ? [dataset(c,'musicbrainz')] : []), ...reach(f, 'liedjes'),
  ];
  const chords:SetupItem[] = [
    {label:'Grepen, bladen en transponeren', on:true, note:'Werkt altijd, zonder downloads.', to:TO.index, action:'Catalogus bekijken'},
    ...(c ? [dataset(c,'chordonomicon'), dataset(c,'choco')] : []), ...reach(f, 'akkoorden'),
  ];
  const push:SetupItem[] = [
    {label:'Meldingen in een open tabblad', on:true, note:'Zonder externe dienst.', to:TO.push, action:'Meldingen bekijken'},
    {label:'Web Push', on:f.push, optional:true, need:'instelling', note:f.push ? 'Ook als Akkoord dicht is, als iemand het op een apparaat aanzet.' : 'Extra: meldingen ook als Akkoord dicht is. Nu alleen zolang Akkoord open is.', to:TO.push, action:'Web Push aanzetten'},
    ...reach(f, 'meldingen'),
  ];
  const worker = s?.worker;
  const recordings:SetupItem[] = [
    {label:'ffmpeg', on:!!h?.ffmpeg, need:'serverprogramma', note:h?.ffmpeg ? 'Afspeelkopieën, golfvormen en renders.' : 'Nodig voor afspeelkopieën en golfvormen. Installeer ffmpeg op de server.', to:TO.health, action:'ffmpeg controleren'},
    {label:'Back-up', on:!!h && h.backup.configured && !h.backup.stale && !h.backup.missing, need:'instelling',
      note:!h?.backup.configured ? 'Nodig: -backup-stamp, aangeraakt na elke geslaagde back-up.' : h.backup.missing ? 'Nog nooit gemeld.' : h.backup.stale ? 'Te oud.' : 'Recent.', to:TO.backup, action:'Back-up instellen'},
    // Local storage is complete on its own; a paired storage machine is an
    // extra, but once paired an unreachable or revoked one is a real problem.
    worker?.machine
      ? {label:'Opslagmachine', on:worker.healthy, need:'machine', note:(worker.name ? worker.name+': ' : '')+(worker.healthy ? 'verbonden.' : 'niet bereikbaar.'), to:TO.mirror, action:'Opslagmachine controleren'}
      : {label:'Opslag', on:!!s, note:!s ? 'Onbekend.' : s.s3 ? 'S3-opslag ingesteld.' : 'Op deze server. Een machine met Kopie van opnames aangevinkt is een optionele extra kopie.', to:TO.storage, action:'Opslag bekijken'},
  ];
  const pub:SetupItem[] = [
    {label:'Naam en contact', on:!!(f.about?.operator_name && f.about.operator_contact), need:'instelling', note:f.about?.operator_name && f.about.operator_contact ? 'Staat op de publieke pagina’s.' : 'Nodig: wie de server beheert en hoe je die bereikt.', to:TO.about, action:'Contact invullen'},
    {label:'Openbare agenda', on:f.agenda, optional:true, need:'instelling', note:f.agenda ? 'Bands kunnen een evenement openbaar maken.' : 'Extra: bands maken evenementen openbaar op /uitagenda en in feeds. Nu uit.', to:TO.agenda, action:'Agenda aanzetten'},
  ];
  const m = f.mail;
  const mail:SetupItem[] = [
    {label:'Mailserver', on:!!m?.configured, need:'instelling', to:TO.mail, action:'E-mail instellen',
      note:!m?.configured ? 'Nodig: de mailserver (SMTP) van je mailprovider of hoster. Akkoord bezorgt nooit zelf.' : m.env ? 'Ingesteld op de server.' : 'Ingesteld in Beheer.'},
    {label:'Testmail', on:!!m?.configured && m.test_ok, need:'instelling', to:TO.mail, action:'Testmail sturen',
      note:m?.test_ok ? 'Aangekomen bij de mailserver.' : 'Nodig: een testmail die de mailserver aanneemt.'},
    ...(m?.configured && !m.on ? [{label:'E-mail aan', on:false, need:'instelling' as Need, to:TO.mail, action:'E-mail aanzetten', note:'Uitgezet: er gaat niets de deur uit.'}] : []),
    {label:'Meldingen per e-mail', on:!!m?.notices, optional:true, need:'instelling', to:TO.mail, action:'Meldingen aanzetten', note:m?.notices ? 'Leden kiezen zelf welke.' : 'Extra: meldingen per mail voor wie dat kiest.'},
    {label:'Weekoverzicht', on:!!m?.digest, optional:true, need:'instelling', to:TO.mail, action:'Weekoverzicht aanzetten', note:m?.digest ? 'Maandag 8:00.' : 'Extra: maandagochtend een overzicht van de week.'},
    {label:'Herstellen per e-mail', on:!!m?.recovery, optional:true, need:'instelling', to:TO.mail, action:'Herstellen aanzetten', note:m?.recovery ? 'Een herstellink logt meteen in.' : 'Extra: weer inloggen met een link per mail.'},
  ];
  const w = h?.stems_worker;
  const partsOn = f.parts.available && f.parts.online && !w?.stale && w?.model !== 'missing' && w?.model !== 'failed';
  const parts:SetupItem[] = [
    {label:'Machine voor Partijen', on:partsOn, need:'machine', to:TO.compute, action:f.parts.available ? 'Machine controleren' : 'Machine koppelen',
      note:!f.parts.available ? 'Nodig: een gekoppelde machine met de taak Partijen (Beheer → Machines). Zonder werkt alles behalve Partijen.'
        : w?.stale ? 'Contact verlopen.' : w?.model === 'missing' ? 'Model ontbreekt.' : w?.model === 'failed' ? 'Modelcontrole mislukt.'
        : f.parts.online ? 'Verbonden. Splitst opnames in partijen.' : 'Offline.'},
  ];
  return [
    journey('liedjes', 'Liedjes vinden', songs, {label:'Zoekdiensten bekijken', to:TO.lookup}, !!l),
    journey('akkoorden', 'Akkoorden', chords, {label:'Catalogus bekijken', to:TO.index}, !!c),
    journey('meldingen', 'Meldingen', push, {label:'Meldingen bekijken', to:TO.push}),
    journey('email', 'E-mail', mail, {label:'E-mail bekijken', to:TO.mail}, !!m),
    journey('video', 'Video en live', [{label:'FrameWorks', on:!!f.frameworks?.ready, need:'instelling', to:TO.frameworks, action:f.frameworks?.connected?'Verbinding controleren':'FrameWorks koppelen',
      note:!f.frameworks?.connected?'Voor live en extern afspelen. Lokale video werkt ook zonder koppeling.':f.frameworks.failures>=3?'De verbinding is verstoord.':!f.frameworks.verified?'Het account is nog niet geverifieerd.':f.frameworks.ready?'Gekoppeld en geverifieerd.':'De koppeling staat uit.'},...reach(f,'video')],
      {label:'Video en live bekijken', to:TO.frameworks}, !!f.frameworks),
    journey('opnames', 'Opnames en opslag', recordings, {label:'Opslag bekijken', to:TO.storage}, !!h && !!s),
    journey('publiek', 'Publieke pagina’s', pub, {label:'Publiek bekijken', to:TO.about}, !!f.about),
    journey('partijen', 'Bewerkingen en Partijen', parts, {label:'Machines bekijken', to:TO.runs}),
  ];
}
