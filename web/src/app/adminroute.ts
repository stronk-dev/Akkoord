import { t, uiTable } from './i18n.ts';

// Published links, notifications and bookmarks must keep their focus,
// pagination, machine and band context after a change of navigation.
export const tabs = [
  ['overzicht','Overzicht'], ['toelaten','Toelaten'], ['bewaken','Bewaken'], ['inrichten','Inrichten'], ['publiek','Publiek'],
  ['bands','Bands'], ['plannen','Plannen'], ['mensen','Mensen'], ['moderatie','Moderatie'], ['machines','Machines'], ['logboek','Logboek']
] as const;
export type Tab = typeof tabs[number][0];
export const views: Partial<Record<Tab, string[][]>> = uiTable(() => ({
  bewaken: [['status',t('beheerRoute.statusBackups')],['taken',t('beheerRoute.jobs')],['problemen',t('beheerRoute.problems')],['afgeweerd',t('afweer.title')]],
  inrichten: [['liedjes',t('beheerRoute.songs')],['spotify','Spotify'],['partijen',t('uiBeheer.partijen')],['meldingen',t('beheerRoute.notices')],['email',t('beheerRoute.email')],['video',t('uiBeheer.videoEnLive')],['overdragen',t('terms.lifecycle')]],
  publiek: [['informatie',t('beheerRoute.serverSupport')],['agenda',t('beheerRoute.agenda')],['luisteren',t('beheerRoute.listening')],['covers',t('uiBeheer.coversUitbrengen')],['beleid',t('beheerRoute.policy')]],
  mensen: [['accounts',t('beheerRoute.accounts')],['keten',t('beheer.chain')]],
  moderatie: [['meldingen',t('beheerRoute.reports')],['pleinen',t('talk.pleinen')],['geschiedenis',t('beheerRoute.history')]],
}));
const legacy: Record<string,[Tab,string?]> = {
  algemeen:['overzicht'], aanvragen:['toelaten','aanvragen'], beheerders:['mensen','accounts'],
  meldingen:['moderatie','meldingen'], pleinen:['moderatie','pleinen'], beleid:['publiek','beleid'],
};
const focusRoutes: Record<string,[Tab,string?]> = {
  admAccess:['toelaten'], admPauses:['toelaten'], admNums:['toelaten'],
  admReqs:['toelaten','aanvragen'], admHeld:['toelaten','uitnodigingen'], admProbs:['bewaken','problemen'],
  admRuns:['bewaken','taken'], admJobs:['bewaken','taken'], admPartPolicy:['inrichten','partijen'], admSpotify:['inrichten','spotify'], admSpotifyKeys:['inrichten','spotify'],
  admCatalogue:['inrichten','liedjes'], admDiscovery:['inrichten','liedjes'], admIndex:['inrichten','liedjes'],
  admAbuse:['bewaken','afgeweerd'], admAbuseBox:['bewaken','afgeweerd'], admPushBox:['inrichten','meldingen'], admMailBox:['inrichten','email'], admFWBox:['inrichten','video'], admNotice:['publiek','informatie'],
  admAgendaBox:['publiek','agenda'], admHosting:['plannen'], admDiscoverBox:['publiek','luisteren'], admCoversBox:['publiek','covers']
};
export function adminRoute(search:string) {
  const params = new URLSearchParams(search);
  const old = params.get('tab') || '', focus = params.get('focus') || '';
  let tab:Tab = tabs.find(([k])=>k===old)?.[0] ?? 'overzicht';
  let view = params.get('view') || '';
  if (Object.hasOwn(legacy,old)) [tab,view=''] = legacy[old];
  if (old==='server') {
    tab = view==='overdragen' ? 'inrichten' : 'bewaken';
    if (params.has('kind')) view='taken';
  }
  if (old==='machines' && (params.has('jobs') || params.has('machine'))) {tab='bewaken';view='taken'}
  if (old==='mensen' && ['aanvragen','uitnodigingen'].includes(view)) tab='toelaten';
  if (old==='moderatie' && view==='problemen') tab='bewaken';
  if (Object.hasOwn(focusRoutes,focus)) [tab,view=''] = focusRoutes[focus];
  const sub = views[tab];
  view = tab==='toelaten' && ['aanvragen','uitnodigingen','toegangslijst'].includes(view)
    ? view : sub?.find(([k])=>k===view)?.[0] ?? sub?.[0]?.[0] ?? '';
  return { tab, view, params };
}
