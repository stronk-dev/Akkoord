// "Server inrichten": per journey what is on, what is missing and what it
// needs, derived only from the server's own settings and status. Pure, so the
// states can be tested without a browser. Every action opens an existing
// Beheer control; nothing here changes a setting or starts a download.

export interface SetupFacts {
  lookup?: { deezer:boolean; spotify:boolean; youtube:boolean };
  catalogue?: {
    available?:boolean; free?:number;
    config:{ musicbrainz:boolean; chordonomicon:boolean; choco:boolean };
    datasets:{ id:string; download:number; need?:number; rows:number; running:boolean; error?:string }[];
  };
  push:boolean; agenda:boolean;
  about?: { operator_name:string; operator_contact:string };
  health?: { ffmpeg:boolean; backup:{ configured:boolean; stale?:boolean; missing?:boolean };
    stems_worker?:{ paused?:boolean; model?:string; stale?:boolean } };
  storage?: { default:string; s3:boolean; worker?:{ healthy:boolean; revoked:boolean } };
  parts:{ available:boolean; online:boolean };
}
export type Need = 'sleutel'|'schijfruimte'|'werker'|'instelling'|'serverprogramma';
export interface SetupItem { label:string; on:boolean; note?:string; need?:Need; optional?:boolean; to:string; action:string }
export type SetupState = 'aan'|'deels'|'uit'|'onbekend';
export interface Journey { id:string; title:string; state:SetupState; items:SetupItem[]; action:{ label:string; to:string } }

const url = (tab:string, focus:string) => '/beheer?' + new URLSearchParams({tab, focus});
const TO = {
  lookup:url('server','admDiscovery'), index:url('server','admIndex'), push:url('server','admPushBox'),
  agenda:url('server','admAgendaBox'), about:url('publiek','admAbout'), health:url('server','admHealth'),
  backup:url('server','admBackup'), storage:url('server','admStorage'), mirror:url('server','admMirror'),
  compute:url('server','admCompute'),
};
export function bytes(n:number) {
  const k = n >= 1e9 ? 1e9 : 1e6;
  return !n ? '0 B' : (n/k).toLocaleString('nl-NL', {maximumFractionDigits: n >= 1e10 ? 0 : 1}) + (k === 1e9 ? ' GB' : ' MB');
}
const names:Record<string,string> = {musicbrainz:'Lokale MusicBrainz-index', chordonomicon:'Akkoorden uit Chordonomicon', choco:'Akkoorden uit ChoCo'};

// A dataset that is off is proposed with the same disk check a refresh
// applies. It is never started from here.
function dataset(c:NonNullable<SetupFacts['catalogue']>, id:string):SetupItem {
  const d = c.datasets.find(x => x.id === id);
  const enabled = !!c.config[id as keyof typeof c.config];
  const base = {label:names[id], to:TO.index, action:'Catalogus bekijken'};
  if (c.available === false) return {...base, on:false, optional:true, note:'Niet beschikbaar: de server draait zonder datamap.'};
  if (enabled && d?.rows) return {...base, on:true, note:d.rows.toLocaleString('nl-NL') + ' items'};
  if (enabled) return {...base, on:false, need:'schijfruimte',
    note: d?.running ? 'Aangezet · eerste download bezig.' : d?.error ? 'Aangezet · nog niet gelukt: ' + d.error : 'Aangezet · wacht op de eerste download.'};
  const need = d?.need ?? 0;
  const disk = c.free == null ? 'vrije ruimte onbekend, dus een download start niet'
    : `${bytes(c.free)} vrij · ${c.free >= need ? 'past' : 'te weinig ruimte'}`;
  return {...base, on:false, need:'schijfruimte', action:'Download voorstellen',
    note:`Download ca. ${bytes(d?.download ?? 0)} · vraagt ${bytes(need)} vrij · ${disk}.`};
}

function state(items:SetupItem[], known = true):SetupState {
  if (!known) return 'onbekend';
  const counted = items.filter(i => !i.optional);
  const on = counted.filter(i => i.on).length;
  return on === counted.length ? 'aan' : on ? 'deels' : 'uit';
}
function journey(id:string, title:string, items:SetupItem[], fallback:{label:string;to:string}, known = true):Journey {
  const open = items.find(i => !i.on && !i.optional);
  return {id, title, items, state: state(items, known), action: open ? {label:open.action, to:open.to} : fallback};
}

export function journeys(f:SetupFacts):Journey[] {
  const l = f.lookup, c = f.catalogue, h = f.health, s = f.storage;
  const songs:SetupItem[] = [
    {label:'MusicBrainz en iTunes', on:true, note:'Zonder sleutel, als een lid zoekt.', to:TO.lookup, action:'Zoekdiensten bekijken'},
    {label:'Deezer', on:!!l?.deezer, need:'instelling', note:l?.deezer ? 'Zonder sleutel.' : 'Uitgezet. Werkt zonder sleutel.', to:TO.lookup, action:'Deezer aanzetten'},
    {label:'Spotify', on:!!l?.spotify, need:'sleutel', note:l?.spotify ? 'Sleutels ingesteld.' : 'Nodig: een Client ID en Client Secret.', to:TO.lookup, action:'Spotify-sleutels invullen'},
    {label:'YouTube zoeken', on:!!l?.youtube, optional:true, need:'sleutel',
      note:l?.youtube ? 'Sleutel ingesteld.' : 'Optioneel. Geplakte YouTube-links werken zonder sleutel.', to:TO.lookup, action:'YouTube-sleutel invullen'},
    ...(c ? [dataset(c,'musicbrainz')] : []),
  ];
  const chordSets = c ? [dataset(c,'chordonomicon'), dataset(c,'choco')] : [];
  // Either chord dataset is enough for chord search.
  if (chordSets.some(i => i.on)) for (const i of chordSets) if (!i.on) i.optional = true;
  const chords:SetupItem[] = [
    {label:'Grepen, bladen en transponeren', on:true, note:'Werkt altijd, zonder downloads.', to:TO.index, action:'Catalogus bekijken'},
    ...chordSets,
  ];
  const push:SetupItem[] = [
    {label:'Meldingen in een open tabblad', on:true, note:'Zonder externe dienst.', to:TO.push, action:'Meldingen bekijken'},
    {label:'Web Push', on:f.push, need:'instelling', note:f.push ? 'Ook als Akkoord dicht is, als iemand het op een apparaat aanzet.' : 'Uit: alleen meldingen zolang Akkoord open is.', to:TO.push, action:'Web Push aanzetten'},
  ];
  const worker = s?.worker;
  const recordings:SetupItem[] = [
    {label:'ffmpeg', on:!!h?.ffmpeg, need:'serverprogramma', note:h?.ffmpeg ? 'Afspeelkopieën, golfvormen en renders.' : 'Nodig voor afspeelkopieën en golfvormen. Installeer ffmpeg op de server.', to:TO.health, action:'ffmpeg controleren'},
    {label:'Back-up', on:!!h && h.backup.configured && !h.backup.stale && !h.backup.missing, need:'instelling',
      note:!h?.backup.configured ? 'Nodig: -backup-stamp, aangeraakt na elke geslaagde back-up.' : h.backup.missing ? 'Nog nooit gemeld.' : h.backup.stale ? 'Te oud.' : 'Recent.', to:TO.backup, action:'Back-up instellen'},
    {label:'Opslag', on:!!s && (!worker || (worker.healthy && !worker.revoked)), need:'werker',
      note:!s ? 'Onbekend.' : worker ? (worker.revoked ? 'Opslagwerker ingetrokken.' : worker.healthy ? 'Opslagwerker verbonden.' : 'Opslagwerker niet bereikbaar.') : s.s3 ? 'S3-opslag ingesteld.' : 'Op deze server. Een opslagwerker is optioneel.',
      to:worker ? TO.mirror : TO.storage, action:worker ? 'Opslagwerker controleren' : 'Opslag bekijken'},
  ];
  const pub:SetupItem[] = [
    {label:'Naam en contact', on:!!(f.about?.operator_name && f.about.operator_contact), need:'instelling', note:f.about?.operator_name && f.about.operator_contact ? 'Staat op de publieke pagina’s.' : 'Nodig: wie de server beheert en hoe je die bereikt.', to:TO.about, action:'Contact invullen'},
    {label:'Openbare agenda', on:f.agenda, need:'instelling', note:f.agenda ? 'Bands kunnen een evenement openbaar maken.' : 'Uit: /uitagenda en de feeds geven 404.', to:TO.agenda, action:'Agenda aanzetten'},
  ];
  const w = h?.stems_worker;
  const partsOn = f.parts.available && f.parts.online && !w?.paused && !w?.stale && w?.model !== 'missing' && w?.model !== 'failed';
  const parts:SetupItem[] = [
    {label:'Verwerker', on:partsOn, need:'werker', to:TO.compute, action:f.parts.available ? 'Verwerker controleren' : 'Verwerker koppelen',
      note:!f.parts.available ? 'Nodig: een gekoppelde verwerker (make stems). Zonder werkt alles behalve Partijen.'
        : w?.paused ? 'Gepauzeerd.' : w?.stale ? 'Contact verlopen.' : w?.model === 'missing' ? 'Model ontbreekt.' : w?.model === 'failed' ? 'Modelcontrole mislukt.'
        : f.parts.online ? 'Verbonden. Splitst opnames in partijen.' : 'Offline.'},
  ];
  return [
    journey('liedjes', 'Liedjes vinden', songs, {label:'Zoekdiensten bekijken', to:TO.lookup}, !!l),
    journey('akkoorden', 'Akkoorden', chords, {label:'Catalogus bekijken', to:TO.index}, !!c),
    journey('meldingen', 'Meldingen', push, {label:'Meldingen bekijken', to:TO.push}),
    journey('opnames', 'Opnames en opslag', recordings, {label:'Opslag bekijken', to:TO.storage}, !!h && !!s),
    journey('publiek', 'Publieke pagina’s', pub, {label:'Publiek bekijken', to:TO.about}, !!f.about),
    journey('partijen', 'Verwerker en Partijen', parts, {label:'Verwerker bekijken', to:TO.compute}),
  ];
}
