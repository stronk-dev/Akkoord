// Responses already passed the audience check. In particular, do not
// derive a playback URL from the event or the recording's internal ID.
export type Performance={
  id:number; title:string; followed:boolean; can_follow?:boolean;
  band?:number;card?:number;event?:number;day?:string;part?:string;start?:string;
  started?:number;until?:number;seconds?:number;path?:string;release?:number;audio?:boolean;
};
export type LiveFeed={live:Performance[];upcoming:Performance[];earlier:Performance[]};
export type Channel={kind:'card'|'band';id:number};

export function archivePath(p:Performance,now:number){
  if(p.until&&p.until<=now)return '';
  const path=p.path||'';
  if(!p.audio&&/^\/kijken\/[0-9a-f]{32}$/.test(path))return path;
  // A published release has its own access check and separate URL.
  const rel=/^\/scene\/(bands|muzikanten)\/([1-9]\d*)\/r\/([1-9]\d*)$/.exec(path);
  return rel&&Number(rel[3])===p.release&&Number(rel[2])===(rel[1]==='bands'?p.band:p.card)?path:'';
}
export function performances(feed:Partial<LiveFeed>,now:number){
  const followed:Performance[]=[],others:Performance[]=[];
  const live=feed.live||[],active=new Set(live.map(p=>p.event).filter(Boolean));
  for(const p of live)(p.followed?followed:others).push(p);
  const upcoming=(feed.upcoming||[]).filter(p=>p.event&&!active.has(p.event));
  const earlier=(feed.earlier||[]).filter(p=>archivePath(p,now));
  return {followed,others,upcoming,earlier};
}
