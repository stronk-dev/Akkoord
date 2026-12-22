import { locale, t as uiText, uiTable } from './i18n.ts';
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
const names:Record<string,string> = uiTable(() => ({musicbrainz:uiText('uiBeheer.lokaleMusicBrainzIndex'), chordonomicon:uiText('uiBeheer.akkoordenUitChordonomicon'), choco:uiText('uiBeheer.akkoordenUitChoCo')}));
const adds:Record<string,string> = uiTable(() => ({
  musicbrainz:uiText('uiBeheer.extraZoekenZonderExterneDienst'),
  chordonomicon:uiText('uiBeheer.extraAkkoordschemaSZoekenBij'),
  choco:uiText('uiBeheer.extraAkkoordschemaSZoekenOp'),
}));

// Catalogue datasets are optional extras. One that is off is proposed with
// the same disk check a refresh applies; it is never started from here. When
// it does not fit, the action opens the disk status instead.
function dataset(c:NonNullable<SetupFacts['catalogue']>, id:string):SetupItem {
  const where = c.location?.where ?? 'local', remote = where === 'worker' ? c.location?.worker : undefined;
  const local = c.datasets.find(x => x.id === id);
  const d = remote ? {...local, ...remote.datasets.find(x => x.id === id)} as typeof local : local;
  const free = remote ? remote.free : c.free;
  const enabled = !!c.config[id as keyof typeof c.config];
  const base = {label:names[id], optional:true, need:'schijfruimte' as Need, to:TO.index, action:uiText('copy.viewCat')};
  if (where === 'off' && enabled) return {...base, on:false, to:TO.where, action:uiText('journeyAdmin.where'),
    note:uiText('uiBeheer.uitDeOpslagmachineIsIngetrokken')};
  if (!remote && c.available === false) return {...base, on:false, note:uiText('uiBeheer.nietBeschikbaarDeServerDraait')};
  const at = remote ? ' · ' + uiText('journeyAdmin.storage') : '';
  // A network cause points to the connection test (a local build only:
  // the storage machine's own reachability is not this server's).
  const net = !remote && NETWORK.has(d?.cause ?? '') ? {action:uiText('uiBeheer.verbindingTesten'), to:TO.net} : {};
  const busy = d?.running ? short(d as DatasetStatus) : '';
  if (enabled && d?.rows) return {...base, on:true, note:d.rows.toLocaleString(locale()) + ' items' + at +
    (busy ? ` ${uiText('uiBeheer.wordtBijgewerkt')} ` + busy : d.error ? ` ${uiText('uiBeheer.laatsteUpdateMislukt')} ` + d.error : '')};
  if (enabled) return {...base, on:false, ...(d?.error && !d.running ? net : {}),
    note: d?.running ? `${uiText('uiBeheer.aangezet')} ` + (busy || uiText('uiBeheer.eersteDownloadBezig')) + '.' : d?.error ? `${uiText('uiBeheer.aangezetNogNietGelukt')} ` + d.error : uiText('uiBeheer.aangezetWachtOpDeEerste')};
  const need = d?.need ?? 0;
  const head = `${adds[id]} ${uiText('journeyAdmin.size',{size:bytes(d?.download ?? 0),need:bytes(need)})}`;
  if (free == null) return {...base, on:false, to:TO.health, action:uiText('journeyAdmin.checkDisk'),
    note:`${head} ${uiText('uiBeheer.vrijeRuimteOnbekendDusEen')}`};
  if (free < need) return {...base, on:false, to:remote ? TO.index : TO.health, action:remote ? uiText('copy.viewCat') : uiText('journeyAdmin.disk'),
    note:`${head} · ${uiText('journeyAdmin.space',{free:bytes(free)})}${at} ${uiText('uiBeheer.maakNog',{size:bytes(need - free)})}`};
  return {...base, on:false, action:uiText('journeyAdmin.download'), note:`${head} · ${uiText('journeyAdmin.space',{free:bytes(free)})}${at} · ${uiText('journeyAdmin.fits')}`};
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
  const open = items.find(i => !i.on && !i.optional) ?? items.find(i => !i.on && i.action !== uiText('copy.viewCat'));
  return {id, title, items, state: state(items, known), action: open ? {label:open.action, to:open.to} : fallback};
}

// Spotify's dashboard asks for a redirect URI: the callback members use to
// link their own account (DESIGN §7.0c). The app runs in Spotify's personal
// tier: its owner needs Premium, and each member who links is added by hand.
export function spotifyHint(origin?:string) {
  return uiText('journeyAdmin.spotHelp',{uri:`${origin ? origin.replace(/\/$/, '') : uiText('uiBeheer.hetAdresVanDezeServer')}/api/oauth/spotify/callback`});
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
  return bad.length ? [{label:uiText('live.protocol'), on:false, need:'netwerk', note:bad.map(r => r.text).join(' '), to:TO.net, action:uiText('uiBeheer.verbindingTesten')}] : [];
}

export function journeys(f:SetupFacts):Journey[] {
  const l = f.lookup, c = f.catalogue, h = f.health, s = f.storage;
  const songs:SetupItem[] = [
    {label:uiText('uiBeheer.musicbrainzEnITunes'), on:true, note:uiText('uiBeheer.zonderSleutelAlsEenLid'), to:TO.lookup, action:uiText('uiBeheer.zoekdienstenBekijken')},
    {label:'Deezer', on:!!l?.deezer, need:'instelling', note:l?.deezer ? uiText('uiBeheer.zonderSleutel') : uiText('uiBeheer.uitgezetWerktZonderSleutel'), to:TO.lookup, action:uiText('journeyAdmin.deez')},
    {label:'Spotify', on:!!l?.spotify, optional:true, need:'sleutel', note:l?.spotify ? uiText('uiBeheer.sleutelsIngesteld') : `${uiText('uiBeheer.extraSpotifyLinksEnSpelers')} ` + spotifyHint(f.origin), to:url('inrichten','admSpotifyKeys'), action:uiText('journeyAdmin.spotify')},
    {label:uiText('uiBeheer.youtubeZoeken'), on:!!l?.youtube, optional:true, need:'sleutel',
      note:l?.youtube ? uiText('uiBeheer.sleutelIngesteld') : uiText('uiBeheer.extraVideoSZoekenVanuit'), to:TO.lookup, action:uiText('journeyAdmin.youtube')},
    ...(c ? [dataset(c,'musicbrainz')] : []), ...reach(f, 'liedjes'),
  ];
  const chords:SetupItem[] = [
    {label:uiText('uiBeheer.grepenBladenEnTransponeren'), on:true, note:uiText('uiBeheer.werktAltijdZonderDownloads'), to:TO.index, action:uiText('copy.viewCat')},
    ...(c ? [dataset(c,'chordonomicon'), dataset(c,'choco')] : []), ...reach(f, 'akkoorden'),
  ];
  const push:SetupItem[] = [
    {label:uiText('uiBeheer.meldingenInEenOpenTabblad'), on:true, note:uiText('uiBeheer.zonderExterneDienst'), to:TO.push, action:uiText('copy.viewNotices')},
    {label:uiText('uiBeheer.webPush'), on:f.push, optional:true, need:'instelling', note:f.push ? uiText('uiBeheer.ookAlsAkkoordDichtIs') : uiText('uiBeheer.extraMeldingenOokAlsAkkoord'), to:TO.push, action:uiText('journeyAdmin.push')},
    ...reach(f, 'meldingen'),
  ];
  const worker = s?.worker;
  const recordings:SetupItem[] = [
    {label:'ffmpeg', on:!!h?.ffmpeg, need:'serverprogramma', note:h?.ffmpeg ? uiText('uiBeheer.afspeelkopieenGolfvormenEnRenders') : uiText('uiBeheer.nodigVoorAfspeelkopieenEnGolfvormen'), to:TO.health, action:uiText('journeyAdmin.ffmpeg')},
    {label: uiText('copy.backup'), on:!!h && h.backup.configured && !h.backup.stale && !h.backup.missing, need:'instelling',
      note:!h?.backup.configured ? uiText('uiBeheer.nodigBackupStampAangeraaktNa') : h.backup.missing ? uiText('uiBeheer.nogNooitGemeld') : h.backup.stale ? uiText('uiBeheer.teOud2') : uiText('journeyAdmin.recent'), to:TO.backup, action:uiText('journeyAdmin.backup')},
    // Local storage is complete on its own; a paired storage machine is an
    // extra, but once paired an unreachable or revoked one is a real problem.
    worker?.machine
      ? {label: uiText('copy.storage'), on:worker.healthy, need:'machine', note:(worker.name ? worker.name+': ' : '')+(worker.healthy ? uiText('journeyAdmin.connected') : uiText('uiBeheer.nietBereikbaar3')), to:TO.mirror, action:uiText('journeyAdmin.worker')}
      : {label:uiText('ov.storage'), on:!!s, note:!s ? uiText('journeyAdmin.unknown') : s.s3 ? uiText('uiBeheer.s3OpslagIngesteld') : uiText('uiBeheer.opDezeServerEenMachine'), to:TO.storage, action:uiText('uiBeheer.opslagBekijken')},
  ];
  const pub:SetupItem[] = [
    {label:uiText('uiBeheer.naamEnContact'), on:!!(f.about?.operator_name && f.about.operator_contact), need:'instelling', note:f.about?.operator_name && f.about.operator_contact ? uiText('uiBeheer.staatOpDePubliekePagina') : uiText('uiBeheer.nodigWieDeServerBeheert'), to:TO.about, action:uiText('journeyAdmin.contact')},
    {label:uiText('uiBeheer.openbareAgenda'), on:f.agenda, optional:true, need:'instelling', note:f.agenda ? uiText('uiBeheer.bandsKunnenEenEvenementOpenbaar') : uiText('uiBeheer.extraBandsMakenEvenementenOpenbaar'), to:TO.agenda, action:uiText('journeyAdmin.calendar')},
  ];
  const m = f.mail;
  const mail:SetupItem[] = [
    {label: uiText('uiBeheer.mailserver'), on:!!m?.configured, need:'instelling', to:TO.mail, action:uiText('journeyAdmin.mail'),
      note:!m?.configured ? uiText('uiBeheer.nodigDeMailserverSMTPVan') : m.env ? uiText('uiBeheer.ingesteldOpDeServer2') : uiText('uiBeheer.ingesteldInBeheer')},
    {label: uiText('copy.testMail'), on:!!m?.configured && m.test_ok, need:'instelling', to:TO.mail, action:uiText('uiBeheer.testmailSturen'),
      note:m?.test_ok ? uiText('uiBeheer.aangekomenBijDeMailserver') : uiText('uiBeheer.nodigEenTestmailDieDe')},
    ...(m?.configured && !m.on ? [{label:uiText('uiBeheer.eMailAan'), on:false, need:'instelling' as Need, to:TO.mail, action:uiText('journeyAdmin.enableMail'), note:uiText('uiBeheer.uitgezetErGaatNietsDe')}] : []),
    {label:uiText('uiBeheer.meldingenPerEMail'), on:!!m?.notices, optional:true, need:'instelling', to:TO.mail, action:uiText('journeyAdmin.notices'), note:m?.notices ? uiText('uiBeheer.ledenKiezenZelfWelke') : uiText('uiBeheer.extraMeldingenPerMailVoor')},
    {label: uiText('uiAgenda.weekoverzicht'), on:!!m?.digest, optional:true, need:'instelling', to:TO.mail, action:uiText('journeyAdmin.digest'), note:m?.digest ? uiText('uiBeheer.maandag800') : uiText('uiBeheer.extraMaandagochtendEenOverzichtVan')},
    {label:uiText('uiBeheer.herstellenPerEMail'), on:!!m?.recovery, optional:true, need:'instelling', to:TO.mail, action:uiText('journeyAdmin.recovery'), note:m?.recovery ? uiText('uiBeheer.eenHerstellinkLogtMeteenIn') : uiText('uiBeheer.extraWeerInloggenMetEen')},
  ];
  const w = h?.stems_worker;
  const partsOn = f.parts.available && f.parts.online && !w?.stale && w?.model !== 'missing' && w?.model !== 'failed';
  const parts:SetupItem[] = [
    {label:uiText('uiBeheer.machineVoorSporen'), on:partsOn, need:'machine', to:TO.compute, action:f.parts.available ? uiText('uiBeheer.machineControleren') : uiText('uiBeheer.machineKoppelen'),
      note:!f.parts.available ? uiText('uiBeheer.nodigEenGekoppeldeMachineMet')
        : w?.stale ? uiText('uiBeheer.contactVerlopen2') : w?.model === 'missing' ? uiText('uiBeheer.modelOntbreekt') : w?.model === 'failed' ? uiText('uiBeheer.modelcontroleMislukt3')
        : f.parts.online ? uiText('uiBeheer.verbondenSplitstOpnamesInSporen') : uiText('journeyAdmin.offline')},
  ];
  return [
    journey('liedjes', uiText('uiBeheer.liedjesVinden'), songs, {label:uiText('uiBeheer.zoekdienstenBekijken'), to:TO.lookup}, !!l),
    journey('akkoorden', uiText('uiBeheer.akkoorden'), chords, {label: uiText('copy.viewCat'), to:TO.index}, !!c),
    journey('meldingen', uiText('shell.noticesLabel'), push, {label: uiText('copy.viewNotices'), to:TO.push}),
    journey('email', uiText('tune.mail'), mail, {label: uiText('copy.viewMail'), to:TO.mail}, !!m),
    journey('video', uiText('uiBeheer.videoEnLive'), [{label:'Frameworks', on:!!f.frameworks?.ready, need:'instelling', to:TO.frameworks, action:f.frameworks?.connected?uiText('uiBeheer.verbindingControleren'):uiText('uiBeheer.frameworksKoppelen'),
      note:!f.frameworks?.connected?uiText('uiBeheer.voorLiveEnExternAfspelen'):f.frameworks.failures>=3?uiText('uiBeheer.deVerbindingIsVerstoord'):!f.frameworks.verified?uiText('uiBeheer.hetAccountIsNogNiet'):f.frameworks.ready?uiText('uiBeheer.gekoppeldEnGeverifieerd'):uiText('uiBeheer.deKoppelingStaatUit')},...reach(f,'video')],
      {label: uiText('copy.viewVideo'), to:TO.frameworks}, !!f.frameworks),
    journey('opnames', uiText('uiBeheer.opnamesEnOpslag'), recordings, {label:uiText('uiBeheer.opslagBekijken'), to:TO.storage}, !!h && !!s),
    journey('publiek', uiText('journeyAdmin.public'), pub, {label: uiText('copy.viewPublic'), to:TO.about}, !!f.about),
    journey('partijen', uiText('journeyAdmin.stems'), parts, {label: uiText('copy.viewMachines'), to:TO.runs}),
  ];
}
