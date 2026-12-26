import { fmtDate, locale, t as uiText, uiTable } from './i18n.ts';
// "Server inrichten": first the Basis every server needs (its address, HTTPS,
// the reverse proxy, a contact and a backup), then the Uitbreidingen, each
// optional: per journey what is on, what is missing and what it needs,
// derived only from the server's own settings and status and from what this
// browser's own requests showed. Pure, so the states can be tested without a
// browser. Every action opens an existing Beheer control or the manual;
// nothing here changes a setting or starts a download.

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
  health?: { ffmpeg:boolean; backup:{ configured:boolean; stale?:boolean; missing?:boolean; folder?:string; machine?:string; s3?:string; copies?:number; away?:string; away_kind?:string; error?:string; recovery?:boolean; one_disk?:boolean;
    check?:'failed'|'never'; check_where?:string; originals_away?:boolean };
    stems_worker?:{ paused?:boolean; model?:string; stale?:boolean } };
  storage?: { default:string; s3:boolean; worker?:{ healthy:boolean; revoked:boolean; machine?:string; name?:string } };
  parts:{ available:boolean; online:boolean };
  // The result of "Verbinding testen", once the admin ran it on this page.
  net?:{ host:string; group:string; use:string; cause:string; text:string }[];
  // What this browser's request to the server showed (GET /api/admin/basics).
  basics?: Basics;
  // Infrastructure beyond one box that the operator set up (GET /api/admin).
  advanced?: { machines:boolean; video:boolean };
  parts_ready?: boolean; // Partijen run here without a machine (a test stand-in)
}
export interface Basics {
  public_url:string; host:string; secure:boolean; proto:string; forwarded:boolean; real_ip:boolean;
  peer:string; trusted_proxy:string; trusted:boolean; chunk:number;
  last?:{ at:number; upload:boolean; stream:boolean; status?:number };
}
// The manual: SELFHOST's two parts, Eenvoudig (one box) and Uitgebreid.
export const MANUAL = 'https://github.com/stronk-dev/Akkoord/blob/master/SELFHOST.md';
export const MANUAL_SIMPLE = MANUAL + '#eenvoudig', MANUAL_ADVANCED = MANUAL + '#uitgebreid';
// The Proxy item's action runs the browser test on Overzicht itself.
export const PROXY_TEST = '#proxytest';
export type Need = 'sleutel'|'schijfruimte'|'machine'|'instelling'|'serverprogramma'|'netwerk';
export interface SetupItem { label:string; on:boolean; note?:string; need?:Need; optional?:boolean; to:string; action:string; partial?:boolean }
export type SetupState = 'aan'|'deels'|'uit'|'onbekend';
export interface Journey { id:string; title:string; state:SetupState; items:SetupItem[]; action:{ label:string; to:string } }

const url = (tab:string, focus:string) => '/beheer?' + new URLSearchParams({tab, focus});
const TO = {
  lookup:url('inrichten','admDiscovery'), index:url('inrichten','admIndex'), push:url('inrichten','admPushBox'),
  agenda:url('publiek','admAgendaBox'), mail:url('inrichten','admMailBox'), frameworks:url('inrichten','admFWBox'), about:url('publiek','admAbout'), health:url('bewaken','admHealth'),
  backup:url('bewaken','admBackup'), recovery:url('bewaken','admBackup')+'&row=recovery', storage:url('machines','admStorage'), mirror:url('machines','admMachSummary'),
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

// A browser on this computer: passkeys and secure cookies work over plain
// HTTP here, but nobody else can reach the server this way.
const loopback = (origin:string) => { try { return /^(localhost|127\.\d+\.\d+\.\d+|\[::1\])$/.test(new URL(origin).hostname) } catch { return false } };

// Basis: what every server needs before bands use it. The card closes when
// all five are on. Address, HTTPS and proxy come from this very request, so
// they are a measurement, never a stored tick; the proxy test keeps its date.
export function basis(f:SetupFacts):Journey {
  const b = f.basics, origin = (f.origin ?? '').replace(/\/$/, ''), h = f.health;
  const docs = (anchor:string) => MANUAL + anchor;
  const items:SetupItem[] = [];
  if (!b) {
    items.push({label:uiText('basis.address'), on:false, need:'instelling', note:uiText('basis.unknown'), to:url('overzicht','admSetup'), action:uiText('uiLiedjes.vernieuwen')});
  } else {
    const local = loopback(origin);
    // The address people use: set, and the one this browser came in on.
    items.push(!b.public_url
      ? {label:uiText('basis.address'), on:false, need:'instelling', note:uiText('basis.addressNone'), to:docs('#the-public-address'), action:uiText('basis.howTo')}
      : b.public_url !== origin
        ? {label:uiText('basis.address'), on:false, need:'instelling', note:uiText('basis.addressOther', {here:origin, url:b.public_url}), to:b.public_url + '/beheer', action:uiText('basis.openThere')}
        : {label:uiText('basis.address'), on:true, note:b.public_url, to:docs('#the-public-address'), action:uiText('basis.howTo')});
    // HTTPS: the browser's own connection and what reached Akkoord.
    const https = origin.startsWith('https:');
    items.push(b.secure && (https || local)
      ? {label:'HTTPS', on:true, note:uiText('basis.httpsOn'), to:docs('#the-public-address'), action:uiText('basis.howTo')}
      : {label:'HTTPS', on:false, need:'instelling', to:docs('#the-public-address'), action:uiText('basis.howTo'),
        note: https ? uiText('basis.httpsNoProto') : local ? uiText('basis.httpsLocal') : uiText('basis.httpsPlain')});
    // The proxy: its headers on this request, then the browser's upload and stream test.
    const proxy = {label:uiText('basis.proxy'), need:'instelling' as Need, to:docs('#reverse-proxy-and-https'), action:uiText('basis.howTo')};
    const last = b.last, when = last ? fmtDate(last.at, {day:'numeric', month:'long', hour:'2-digit', minute:'2-digit'}) : '';
    if (!b.forwarded) items.push({...proxy, on:false, note:uiText('basis.proxyNone')});
    else if (!b.real_ip) items.push({...proxy, on:false, note:uiText('basis.proxyRealIP')});
    else if (!b.trusted_proxy) items.push({...proxy, on:false, note:uiText('basis.proxyTrustNone', {peer:b.peer})});
    else if (!b.trusted) items.push({...proxy, on:false, note:uiText('basis.proxyTrustOther', {set:b.trusted_proxy, peer:b.peer})});
    else if (!last) items.push({...proxy, on:false, note:uiText('basis.proxyUntested'), to:PROXY_TEST, action:uiText('basis.test')});
    else if (!last.upload || !last.stream) items.push({...proxy, on:false, to:PROXY_TEST, action:uiText('basis.retest'),
      note:[!last.upload ? uiText('basis.proxyUpload', {status:last.status || '?'}) : '', !last.stream ? uiText('basis.proxyStream') : '', uiText('basis.tested', {when})].filter(Boolean).join(' ')});
    else items.push({...proxy, on:true, to:PROXY_TEST, action:uiText('basis.retest'), note:uiText('basis.proxyOn') + ' ' + uiText('basis.tested', {when})});
  }
  items.push({label:uiText('uiBeheer.naamEnContact'), on:!!(f.about?.operator_name && f.about.operator_contact), need:'instelling', note:f.about?.operator_name && f.about.operator_contact ? uiText('uiBeheer.staatOpDePubliekePagina') : uiText('uiBeheer.nodigWieDeServerBeheert'), to:TO.about, action:uiText('journeyAdmin.contact')});
  // The backup: a folder on this server is the one-box way (it leads to the
  // folder form on the Back-up card), the S3 bucket, machines or the
  // operator's own job (-backup-stamp) count too. With several targets
  // every one must be recent; one that cannot be reached is named.
  const bk = h?.backup, folderAway = ['folder_missing', 'not_mounted', 'other_key', 'full'].includes(bk?.error ?? '');
  const away = folderAway ? uiText('bfolder.basisAway') : bk?.away ? uiText('bpolicy.basisAway', {name:bk.away_kind === 's3' ? uiText('bs3.name') : bk.away}) : '';
  // It counts only once the recovery sheet is kept (E20): without the keys
  // outside the database no backup opens.
  const fresh = !!bk && bk.configured && !bk.stale && !bk.missing;
  // A backup that failed its Hersteltest, was never tested after a week, or
  // misses originals kept elsewhere is never "in orde" (OPR-2).
  const doubt = !bk?.check ? '' : bk.check === 'failed' ? uiText('bcheck.basisFailed') : uiText('bcheck.basisNever');
  const short = doubt || (bk?.originals_away ? uiText('bcheck.basisAway') : '');
  // The only copy on the database's own disk counts for half (R2-6, "Telt
  // als 'Deels'"): it is a backup, but not against a broken disk.
  if (fresh && bk?.recovery && !short && bk.one_disk) {
    items.push({label: uiText('copy.backup'), on:false, partial:true, need:'instelling', to:TO.backup, action:uiText('bfolder.basisSecondDisk'), note:uiText('bfolder.basisOneDisk')});
    return journey('basis', uiText('basis.title'), items, {label:uiText('basis.howTo'), to:MANUAL_SIMPLE}, !!b && !!h && !!f.about);
  }
  items.push({label: uiText('copy.backup'), on:fresh && !!bk?.recovery && !short, need:'instelling', to:fresh && !bk?.recovery ? TO.recovery : TO.backup,
    action:fresh && !bk?.recovery ? uiText('recsheet.basisAction') : bk?.configured ? uiText('bfolder.basisOpen') : uiText('journeyAdmin.backup'),
    note:!bk?.configured ? uiText('bfolder.basisNone') : away ? away : bk.missing ? uiText('uiBeheer.nogNooitGemeld') : bk.stale ? uiText('uiBeheer.teOud2')
      : !bk.recovery ? uiText('recsheet.basisNote') : short ? short : (bk.copies ?? 0) > 1 ? uiText('bpolicy.basisOn', {n:bk.copies}) : bk.folder ? uiText('bfolder.basisOn', {path:bk.folder}) : uiText('journeyAdmin.recent')});
  return journey('basis', uiText('basis.title'), items, {label:uiText('basis.howTo'), to:MANUAL_SIMPLE}, !!b && !!h && !!f.about);
}

// One line under Basis (E63): what anyone can see on this server, each
// surface as the server serves it now, and who moderates: the
// administrators, a plein's own moderators, and the Café's by name (none:
// beheer). Derived from the server's switches, never a stored claim.
export interface PublicFacts { pages:boolean; agenda:boolean; discover:boolean; musician:boolean; cafe:string[] }
export function publicLine(p:PublicFacts):string {
  const list = (xs:string[]) => new Intl.ListFormat(locale(), {type:'conjunction'}).format(xs);
  const what = [p.pages && uiText('modr.pubPages'), p.musician && uiText('modr.pubMusician'), p.discover && uiText('modr.pubDiscover'), p.agenda && uiText('modr.pubAgenda')].filter((x):x is string => !!x);
  const cafe = p.cafe.length ? uiText('modr.cafeWith', {names:list(p.cafe)}) : uiText('modr.cafeAdmin');
  return uiText('modr.publicLine', {what: what.length ? list(what) : uiText('modr.pubNone')}) + ' ' + uiText('modr.modLine', {cafe});
}

// Uitbreidingen: everything beyond Basis, each optional. Machines and video
// via Frameworks stay out of sight until the operator set them up.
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
    // Local storage is complete on its own; a paired storage machine is an
    // extra, but once paired an unreachable or revoked one is a real problem.
    worker?.machine
      ? {label: uiText('copy.storage'), on:worker.healthy, need:'machine', note:(worker.name ? worker.name+': ' : '')+(worker.healthy ? uiText('journeyAdmin.connected') : uiText('uiBeheer.nietBereikbaar3')), to:TO.mirror, action:uiText('journeyAdmin.worker')}
      : {label:uiText('ov.storage'), on:!!s, note:!s ? uiText('journeyAdmin.unknown') : s.s3 ? uiText('uiBeheer.s3OpslagIngesteld') : uiText('uiBeheer.opDezeServerEenMachine'), to:TO.storage, action:uiText('uiBeheer.opslagBekijken')},
  ];
  const pub:SetupItem[] = [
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
    {label:uiText('uiBeheer.machineVoorPartijen'), on:partsOn, need:'machine', to:TO.compute, action:f.parts.available ? uiText('uiBeheer.machineControleren') : uiText('uiBeheer.machineKoppelen'),
      note:!f.parts.available ? uiText('uiBeheer.nodigEenGekoppeldeMachineMet')
        : w?.stale ? uiText('uiBeheer.contactVerlopen2') : w?.model === 'missing' ? uiText('uiBeheer.modelOntbreekt') : w?.model === 'failed' ? uiText('uiBeheer.modelcontroleMislukt3')
        : f.parts.online ? uiText('uiBeheer.verbondenSplitstOpnamesInPartijen') : uiText('journeyAdmin.offline')},
  ];
  const adv = f.advanced ?? {machines:true, video:true};
  return [
    journey('liedjes', uiText('uiBeheer.liedjesVinden'), songs, {label:uiText('uiBeheer.zoekdienstenBekijken'), to:TO.lookup}, !!l),
    journey('akkoorden', uiText('uiBeheer.akkoorden'), chords, {label: uiText('copy.viewCat'), to:TO.index}, !!c),
    journey('meldingen', uiText('shell.noticesLabel'), push, {label: uiText('copy.viewNotices'), to:TO.push}),
    journey('email', uiText('tune.mail'), mail, {label: uiText('copy.viewMail'), to:TO.mail}, !!m),
    ...!adv.video ? [] : [journey('video', uiText('uiBeheer.videoEnLive'), [{label:'Frameworks', on:!!f.frameworks?.ready, need:'instelling', to:TO.frameworks, action:f.frameworks?.connected?uiText('uiBeheer.verbindingControleren'):uiText('uiBeheer.frameworksKoppelen'),
      note:!f.frameworks?.connected?uiText('uiBeheer.voorLiveEnExternAfspelen'):f.frameworks.failures>=3?uiText('uiBeheer.deVerbindingIsVerstoord'):!f.frameworks.verified?uiText('uiBeheer.hetAccountIsNogNiet'):f.frameworks.ready?uiText('uiBeheer.gekoppeldEnGeverifieerd'):uiText('uiBeheer.deKoppelingStaatUit')},...reach(f,'video')],
      {label: uiText('copy.viewVideo'), to:TO.frameworks}, !!f.frameworks)],
    journey('opnames', uiText('uiBeheer.opnamesEnOpslag'), recordings, {label:uiText('uiBeheer.opslagBekijken'), to:TO.storage}, !!h && !!s),
    journey('publiek', uiText('journeyAdmin.public'), pub, {label: uiText('copy.viewPublic'), to:TO.about}, !!f.about),
    ...!adv.machines && !f.parts_ready ? [] : [journey('partijen', uiText('journeyAdmin.stems'), parts, {label: uiText('copy.viewMachines'), to:TO.runs})],
  ];
}
