export const BROADCAST_CSS=`
.bc,.bc-stage{font-size:16px}
.bc [hidden],.bc-stage [hidden],.bc-event[hidden]{display:none!important}
.bc-event,.bc .row,.bc-stage .row{flex-wrap:wrap;gap:8px}
.bc button,.bc-stage button,.bc-event button{min-height:44px;white-space:normal;overflow-wrap:anywhere;line-height:1.25}
.bc-layout,.bc-stage{display:grid;grid-template-columns:minmax(0,1.3fr) minmax(0,1fr);gap:20px;align-items:start;min-width:0;min-height:0;padding:20px;overflow:auto;overscroll-behavior:contain}
.bc-layout{flex:1}
.bc-camblock{background:var(--card);border:1px solid var(--line);border-radius:12px;padding:12px 14px;margin:8px 0;display:grid;gap:8px;min-width:0}
.bc-camblock[hidden]{display:none!important}
.bc-camblock button{min-height:44px;white-space:normal;overflow-wrap:anywhere}
.bc-camblock .bc-who{margin:0;display:grid}.bc-camblock .bc-who small,.bc-cams small{color:var(--muted,var(--mut));font-size:14px}
.bc-cams{list-style:none;margin:0;padding:0;display:grid;gap:10px}
.bc-cams li{display:grid;grid-template-columns:auto minmax(0,1fr);gap:4px 10px;align-items:center;padding:8px 0;border-top:1px solid var(--line)}
.bc-cams li>div:first-of-type{display:grid;min-width:0;overflow-wrap:anywhere}.bc-cams li .row{grid-column:1/-1}
.bc-dot{width:10px;height:10px;border-radius:50%;background:var(--line)}.bc-dot.on{background:var(--acc)}
.bc-camgive{display:grid;gap:12px;padding:16px 20px;min-width:0}
.bc-ro{list-style:none;margin:0;padding:10px 12px;display:grid;gap:6px;background:var(--card);border-radius:10px}
.bc-ro li{display:flex;gap:8px;align-items:center;overflow-wrap:anywhere}
.bc-camgive input[data-url]{width:100%}
.bc-hints button{min-height:44px}
.bc .bc-target{padding:10px 20px 0;flex:none}
.bc-stage [data-emergency]{margin-inline-start:auto;border-color:#bc3149;color:light-dark(#a11d34,#fba7b6)}
#archivePublic :is(button,.btn){white-space:normal;overflow-wrap:anywhere;min-height:44px}
#archivePublic section+section{padding-top:12px;border-top:1px solid var(--line);margin-top:12px}
#archivePublic .check{display:flex;align-items:center;gap:8px;min-height:44px}
#archivePublic .check input{width:22px;height:22px;flex-shrink:0}
:is(#vScene,#vBand) .bc-link{display:flex;align-items:center;gap:12px;padding:12px 14px;min-height:52px;color:var(--ink);background:var(--card);border:1px solid var(--line);border-radius:12px;text-decoration:none;margin:8px 0}
:is(#vScene,#vBand) .bc-link:is(:hover,:focus-visible){border-color:var(--acc)}
.bc-link .bc-play{display:grid;place-items:center;flex:none;width:36px;height:36px;border-radius:50%;background:var(--action);color:white}
#vScene :is(#mpTitle,#tCardName,.mphero .mkn){min-width:0;max-width:100%;overflow-wrap:anywhere}
.bc-channel>div{min-width:0}
.bc-link .bc-label{display:grid;gap:3px;overflow-wrap:anywhere;min-width:0;flex:1}
.bc-link .bc-act{max-width:38%;overflow-wrap:anywhere;color:var(--accent-text);font-weight:600;font-size:14px;text-align:right}
.bc-channel:not([hidden]){display:grid;gap:16px;min-width:0;margin:16px 0}
.bc-channel h3,#lsLive h3{margin:8px 0;font-size:16px}
#lsLive h3{font-size:14px;color:var(--mut);margin-top:16px}
.bc-next{display:flex;flex-wrap:wrap;gap:8px 16px;align-items:center;padding:12px 14px;border:1px solid var(--line);border-radius:12px;background:var(--card)}
.bc-next>span{display:grid;flex:1 1 190px}
.bc-next a{font-weight:600;min-height:44px;display:inline-flex;align-items:center;color:var(--accent-text)}
.bc-channel button,[data-live-chip]{min-height:44px}
.bc-channel button{max-width:100%;overflow-wrap:anywhere;white-space:normal}
.bc-channel[hidden],[data-event-live][hidden]{display:none!important}
.bc-fields,.bc-preview section,.bc fieldset,.bc label,.bc-footer,.bc-main,.bc-stage [data-controls]{display:grid;gap:12px;min-width:0;align-content:start;margin:0}
.bc .bc-fields,.bc-preview{padding:16px;border:1px solid var(--line);border-radius:16px;background:var(--card)}
.bc .bc-fields{overflow:auto}
.bc fieldset{border:0;padding:0}
.bc label{gap:4px;font-weight:600}
.bc :is(select,input:not([type=checkbox])){width:100%;min-width:0;max-width:100%;min-height:40px}
.bc .bc-tick{display:flex;align-items:center;gap:10px;min-height:36px}
.bc .bc-tick input{width:22px;height:22px;flex-shrink:0;margin:0}
.bc [data-mods] .bc-tick{min-height:44px}
.bc [data-mods] .bc-tick span{min-width:0;overflow-wrap:anywhere}
.bc [data-mods] .bc-tick small{display:block}
.bc [data-mods] legend{font-weight:600}
.bc p,.bc-stage p,.bc h2,.bc-stage h2{margin:0}
.bc-edit .bc-layout{display:block}
dialog.bc-edit[open]{--ov-width:580px}
.bc-footer{padding:12px 20px;gap:6px;border-top:1px solid var(--line);flex:none;font-size:14px}
.bc-footer .pri{margin-left:auto;min-width:120px;min-height:48px}
.bc-footer [role=status]:empty,[data-cover]:empty{display:none}
.bc video,.bc-stage video,.bc-screen{width:100%;aspect-ratio:16/9;object-fit:contain;display:block;border-radius:12px;background:#111;min-height:0}
.bc-screen{position:relative;display:grid;place-items:center;overflow:hidden}
.bc-screen video{position:absolute;height:100%}
.bc-screen video.bc-hidden{visibility:hidden}
.bc-screen [data-cover]{position:relative;padding:14px;background:#111b;color:#fff;text-align:center;max-width:38ch;pointer-events:none}
.bc [data-turn]{display:none}
#vLive{overflow:auto}
.bc-stage{width:100%;height:100%;grid-template-columns:minmax(0,1fr) 380px;grid-template-rows:minmax(0,1fr) auto;align-items:stretch}
.bc-stage:has(.bc-chat[hidden]){grid-template-columns:minmax(0,1fr)}
.bc-main{overflow:auto;align-content:start}
.bc-main .bc-screen{max-height:62dvh;justify-self:center;width:100%;max-width:111dvh}
.bc-chat{grid-row:1/-1;grid-column:2;min-width:0;min-height:0;font-size:16px;overflow:auto}
.bc-stat{display:flex;align-items:center;gap:12px;flex-wrap:wrap;font-size:17px;font-weight:600;font-variant-numeric:tabular-nums}
.bc-stat b{padding:6px 10px;color:white;background:#ad1f37;border-radius:8px}
.bc-stat span:empty{display:none}
.bc-stage [data-seek] input{display:block;width:100%;min-height:44px;margin:0}
#vLive [data-quality],#vLive [data-replay]{min-height:44px;max-width:100%}
#vLive .bc-main h2{overflow-wrap:anywhere;min-width:0}
#vLive .bc-main{grid-template-columns:minmax(0,1fr)}
@media(min-width:851px){
  #vLive .bc-stage{grid-template-rows:minmax(0,1fr)}
  #vLive .bc-main{grid-template-rows:auto minmax(180px,1fr) auto auto}
  #vLive .bc-screen{height:100%;max-height:none;max-width:none;aspect-ratio:auto}
  #vLive [data-controls]{grid-template-columns:minmax(0,1fr) auto;align-items:end;row-gap:6px}
  #vLive [data-controls]>.row:first-child,#vLive [data-off],#vLive [data-seek] input{grid-column:1/-1}
  #vLive [data-seek]{display:contents}
  #vLive [data-moments]{justify-content:flex-end}
}
.bc-stage .bc-keys{display:flex;gap:8px}
/* The Kijklinks sheet (E79): who, until when, revoke; terms as large choices.
   Prefixed with .bc to win over the sheet's grid labels and full-width inputs. */
.bc .bc-kijk{display:grid;gap:10px;min-width:0;padding:4px 16px 16px}
.bc .bc-kijk-list{list-style:none;margin:0;padding:0;display:grid;gap:0}
.bc .bc-kijk-list:empty{display:none}
.bc .bc-kijk-list li{display:flex;align-items:center;justify-content:space-between;gap:10px;padding:6px 0;border-bottom:1px solid var(--line)}
.bc .bc-kijk-list li>span{display:grid;min-width:0;overflow-wrap:anywhere}
.bc .bc-kijk-list button{min-height:44px;flex:none}
.bc .bc-kijk :is(form,[data-kijk-made]){display:grid;gap:10px;min-width:0}
.bc .bc-kijk :is(form,[data-kijk-made])[hidden]{display:none}
.bc .bc-kijk :is(input[name=label],input[data-kijk-url]){box-sizing:border-box;min-height:44px}
.bc .bc-kijk-term{display:flex;flex-wrap:wrap;gap:8px}
.bc .bc-kijk-term legend{padding:0;margin-bottom:6px;font-weight:600;width:100%}
.bc .bc-kijk-term label{display:flex;align-items:center;gap:8px;min-height:44px;padding:0 14px;border:1px solid var(--line);border-radius:10px;cursor:pointer;font-weight:500}
.bc .bc-kijk-term label:has(:checked){border-color:var(--acc);box-shadow:inset 0 0 0 1px var(--acc)}
.bc .bc-kijk-term input[type=radio]{width:20px;height:20px;min-height:0;margin:0;flex:none}
.bc .bc-kijk .row{display:flex;flex-wrap:wrap;gap:8px}
.bc .bc-kijk .row button{min-height:44px}
/* Link delen and Kijklinks (E79) share one cell of the controls. */
.bc-stage .bc-keys [data-share-slot]{display:flex;flex-wrap:wrap;gap:8px;min-width:0}
dialog.bc-air .bc-stage .bc-keys [data-share-slot] button{flex:1 1 7em}
.bc-stage .bc-keys [data-share-slot]:empty{display:none}
dialog.bc-air .bc-stage .bc-keys button{min-height:58px;min-width:0;flex:1;padding:8px;font-size:16px}
.bc-stage [data-stop]{background:#9e2039;color:white;touch-action:none;user-select:none;-webkit-user-select:none}
.bc-stage [data-stop].holding{background:linear-gradient(#761428,#761428) no-repeat #9e2039;animation:bcStop 1s linear forwards}
@keyframes bcStop{from{background-size:0 100%}to{background-size:100% 100%}}
dialog.bc-air[open]{--ov-width:1440px}
.bc-air .ovHead{display:none}
.bc-air .bc-stage{flex:1}
.bc-air .bc-main{grid-template-rows:auto minmax(0,1fr) auto auto auto;align-content:stretch;gap:6px}
.bc-air .bc-screen{max-width:none;max-height:none;aspect-ratio:auto}
@media(max-width:850px){
  .bc .bc-layout,.bc-stage{grid-template-columns:minmax(0,1fr);padding:12px;gap:10px}
  .bc-stage{display:flex;flex-direction:column;justify-content:flex-start}
  .bc-stage .bc-main{flex:none}
  .bc-stage .bc-chat{flex:1;min-height:240px}
  .bc-air .bc-main{flex:2;min-height:175px}
  .bc-air .bc-chat{min-height:0}
  .bc-stage .bc-keys{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));flex:none}
  .bc-stage .bc-keys button:last-child:nth-child(odd of button:not([hidden])){grid-column:1/-1}
  .bc .ovHead h2{font-size:16px}
  .bc-footer{padding:10px 12px}
  .bc [data-turn]{display:block}
  .bc .bc-fields,.bc-preview{padding:12px}
}
@media(orientation:landscape) and (max-height:560px){
  .bc-air .bc-stage{display:flex;flex-direction:row;align-items:stretch;padding:6px;gap:6px}
  .bc-air .bc-stage .bc-main{flex:2;min-height:0}
  .bc-air .bc-chat{flex:1}
  .bc-air .bc-keys{display:flex;flex-direction:column;width:130px}
  dialog.bc-air .bc-stage .bc-keys button{min-height:52px;font-size:14px}
  .bc-stat{font-size:14px;gap:6px}
}
`;
