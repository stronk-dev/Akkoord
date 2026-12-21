// The discussion is local to Akkoord and independent of the media peer.
export function mountBroadcastChat(el:HTMLElement, id:number, owner:boolean, enabled:boolean):()=>void {
  el.hidden=true;
  return ()=>el.replaceChildren();
}
