// Styles for the rehearsal view, threads and proposals, kept with their code
// (injected once) so the app shell stays as it is.

const CSS = `
#vReh{overflow:auto;width:100%}
.rwrap{margin-inline:auto;padding:14px 18px 60px;max-width:900px;width:100%;display:grid;gap:10px;align-content:start}
#vReh .rhead{display:flex;gap:10px;align-items:center}#vReh .rhead h2{margin:0}
#rPrep:empty,#rRoles:empty{display:none}
.rAgendaHead,.rTool header,.rTool footer{display:flex;align-items:center;gap:8px}
.rAgendaHead{flex-wrap:wrap}
.rAgendaHead h3{margin:0 auto 0 0}
.rAgendaHead .ic,.rTool .ic{width:17px;height:17px;vertical-align:-3px}
dialog.dlg.rTool{width:min(540px,var(--safe-w));overflow:hidden;overflow-wrap:anywhere}
dialog.dlg.rTool[open]{display:flex;flex-direction:column}
.rTool header,.rTool footer{padding:10px 16px;justify-content:space-between}
.rTool header{border-bottom:1px solid var(--line)}
.rTool footer{border-top:1px solid var(--line)}
.rTool button{min-height:44px;min-width:44px}
.rtBody{padding:16px;overflow:auto;overscroll-behavior:contain}
.rtBody section{margin-top:16px}
.rtBody h3{font-size:16px;margin:0 0 4px}
.rtBody small{display:block;color:var(--mut);margin-top:2px}
.rtChoice{display:flex;align-items:center;gap:12px;padding:8px 10px;min-height:52px;cursor:pointer;border-bottom:1px solid var(--line)}
.rtChoice:has(:checked){background:color-mix(in srgb,var(--sup) 9%,var(--card))}
.rtChoice:has(:disabled){color:var(--mut);cursor:default}
.rtChoice input{width:20px;height:20px;flex-shrink:0;accent-color:var(--sup)}
.rtOrder{list-style:none;padding:0;margin:12px 0 0;display:grid;grid-template-columns:minmax(0,1fr);gap:8px}
.rtOrder li{display:grid;grid-template-columns:auto minmax(0,1fr) auto auto;gap:4px;align-items:center;padding:6px;border:1px solid var(--line);border-radius:12px;background:var(--card)}
.rtOrder button{background:transparent;padding:0}
.rtOrder .rtGrab{touch-action:none;cursor:grab;user-select:none;-webkit-touch-callout:none;display:flex;gap:6px;align-items:center;justify-content:center;min-width:52px;font-variant-numeric:tabular-nums;border-color:transparent}
.rtGrab i{width:12px;height:18px;background:radial-gradient(currentColor 1.5px,transparent 1.7px) 0 0/6px 6px}
.rtOrder li.dragging{position:relative;z-index:2;box-shadow:0 4px 14px #0004;border-color:var(--sup)}
.rtOrder li.dragging .rtGrab{cursor:grabbing}
.rtOrder li.before{box-shadow:0 -4px 0 var(--sup)}
.rtOrder li.after{box-shadow:0 4px 0 var(--sup)}
.rtAnnounce{display:block;min-height:20px;margin-top:8px;font-size:13px;color:var(--mut)}
@media(max-width:700px){
 .rAgendaHead button{min-height:44px}
 .rTool footer,.rTool:not(:has(footer:not([hidden]))) .rtBody{padding-bottom:calc(12px + var(--safe-b))}
 .rtOrder .rtGrab{min-width:46px}
}
@media (pointer:coarse){.rAgendaHead button{min-height:44px}} /* COH-12: the same targets for a finger at any width */
.rnowbar{display:flex;flex-wrap:wrap;gap:8px;align-items:center;background:#1f45c7;color:#fff;border-radius:12px;padding:8px 12px;position:sticky;top:0;z-index:5}
.rnowbar.idle{background:var(--card);color:inherit;position:static}
.rnowbar .ic{width:16px;height:16px;vertical-align:-3px}
.rnowbar button:not(.pri){background:rgba(255,255,255,.15);color:#fff;border-color:rgba(255,255,255,.4)}
.rleft{font-variant-numeric:tabular-nums;font-weight:600}.rleft.over{background:var(--action);border-radius:6px;padding:0 6px}
.ritems{list-style:none;margin:0;padding:0;display:grid;gap:6px}
.ritem{display:grid;grid-template-columns:auto minmax(0,1fr);gap:10px;background:var(--card);border:1px solid var(--line);border-radius:12px;padding:8px 10px}
.ritem.cur{border-color:var(--sup);box-shadow:inset 0 0 0 1px var(--sup)}
.ritem.done .rtitle a,.ritem.done .rtitle b{text-decoration:line-through;color:var(--mut)}
.ritem.moved{opacity:.6}
.rchk{width:38px;height:38px;padding:0;color:transparent;align-self:start}.rchk[aria-pressed=true]{background:var(--ok-fill);border-color:var(--ok-fill);color:#fff}
.rchk .ic{width:20px;height:20px}
.rmain{display:grid;gap:6px}
.ritemHead{display:flex;align-items:center;gap:6px;min-width:0;min-height:38px}
.ritemHead .rtitle{flex:1;align-items:center;min-width:0}
.ritemHead .rtitle .dot{top:50%;transform:translateY(-50%)}
.ritemHead .ic{width:16px;height:16px}
.ritemHead button{flex:none;min-height:36px}
.ritemHead [aria-expanded=true]{border-color:var(--sup);color:var(--sup)}
.rctl[hidden]{display:none}
.rctl:not([hidden]){display:flex;flex-wrap:wrap;align-items:center;gap:6px;padding:8px;border-radius:10px;background:var(--bg)}
.rctl .rmin{margin-right:auto;white-space:nowrap}
.rctl select{flex:1;min-width:0}
.rctl [data-a=del]{margin-left:auto}
.ritem .rchk[aria-pressed=false]{border:2px solid color-mix(in srgb,var(--mut) 55%,var(--line));border-radius:8px}
.ritem .rchk[aria-pressed=false]:hover{color:var(--mut)}
.ritem .jlinks{margin:0}
.rtitle{display:flex;flex-wrap:wrap;gap:8px;align-items:baseline;position:relative;padding-left:14px}
.rtitle .dot{left:0;top:7px}.rtitle a{color:inherit;font-weight:700}
.rsec{font-size:12px;border:1px solid var(--line);border-radius:6px;padding:0 6px;background:var(--bg)}
.rnow{font-size:12px;font-weight:700;color:var(--sup)}.rnow .ic{width:12px;height:12px}
.rctl select{min-height:32px}.rmin input{width:64px;min-height:32px}
.rctl .ic,.rnotes .ic,.tk .ic{width:15px;height:15px;vertical-align:-3px}
.rnotes{list-style:none;margin:0;padding:0;display:grid;gap:4px}
.rnotes li{display:flex;flex-wrap:wrap;gap:4px 10px;align-items:baseline;border-left:3px solid var(--line);padding:2px 8px}
.rntext{flex:1 1 200px;font-family:var(--hand,inherit)}
.rin{color:var(--ok)}
.rbounced{display:grid;gap:8px;margin:0 0 10px}.rbitem{border:1px dashed var(--line);border-radius:8px;padding:8px 10px;display:grid;gap:4px}.rbhead{display:flex;flex-wrap:wrap;align-items:center;gap:6px}.rbhead .rbt{flex:1 1 auto;min-width:0}.rbhead a{color:inherit}
.rprev{font-size:13px;color:var(--mut)}.rprev summary{cursor:pointer;display:flex;align-items:center;min-height:32px;width:max-content;max-width:100%}
.rprev .rnotes li{border-left-style:dashed}.rprev .rntext{color:var(--ink)}.rprevline{margin:0}.rprevline a{color:inherit;font-weight:600}
@media (max-width:700px){.rprev summary{min-height:44px}}
@media (pointer:coarse){.rprev summary{min-height:44px}} /* COH-12: the same targets for a finger at any width */
#vReh .rnote,.rnedit,#rTopicF{display:flex;gap:6px;align-items:flex-start}#vReh .rnote .mfw,.rnedit .mfw,#rTopic{flex:1;min-width:0;min-height:32px}#vReh .rnote textarea,.rnedit textarea{display:block;width:100%;min-height:32px;resize:none;overflow-y:auto;line-height:1.35}
.radd{display:grid;gap:6px;grid-template-columns:minmax(0,1fr) minmax(0,1fr)}
@media (max-width:700px){.radd{grid-template-columns:minmax(0,1fr)}}
.rsum{background:var(--card);border:1px solid var(--line);border-radius:12px;padding:8px 12px}
.rsum summary{font-weight:700;cursor:pointer}.rsl{margin:0;padding-left:20px}.rsum .rnotes li{border:0}
.ragslot{display:grid;gap:4px}.ragmini{margin:0;padding-left:20px;font-size:13px}.ragmini .done{text-decoration:line-through;color:var(--mut)}.ragmini .cur{font-weight:700;color:var(--sup)}
.rbtn{justify-self:start;display:inline-flex;align-items:center;gap:4px;min-height:32px;padding:0 9px;font-size:13px;border-radius:9px;border:1px solid var(--line);background:var(--bg);color:inherit;text-decoration:none;font-weight:500}
.rbtn .ic{width:15px;height:15px}
#sRecBtn[hidden]{display:none}#sTalk,#sRecBtn{display:inline-flex;align-items:center;gap:4px;position:relative}#sTalk .ic,#sRecBtn .ic{width:18px;height:18px}
#sTalk .tkn,#sRecBtn .tkn{font-size:12px;font-weight:700;background:var(--line);border-radius:9px;padding:0 6px;white-space:nowrap}#sRecBtn .tkl{display:inline}
#sTalk.unread::after,.udot{content:"";position:absolute;top:4px;right:4px;width:9px;height:9px;border-radius:50%;background:var(--acc)}
.udot{top:50%;right:8px;left:auto;margin-top:-4px}
@media (max-width:1100px){#sTalk .tkl,#sRecBtn .tkl{display:none}}
.tk{display:grid;gap:8px}.tk h3{margin:8px 0 0}
[data-nav="overleg"].tkunread::after{content:"";position:absolute;top:6px;left:8px;width:9px;height:9px;border-radius:50%;background:var(--acc)}
.tknewrow{flex-wrap:wrap;gap:6px}
@media(max-width:700px){
  .tknewrow{display:grid;grid-template-columns:repeat(2,minmax(0,1fr))}
  .tknewrow button{min-width:0;white-space:normal;line-height:1.25;padding:6px}
  .tknewrow button:first-child:nth-last-child(odd),.tknewrow button:nth-child(2):last-child{grid-column:1/-1}
}
.tkl{list-style:none;margin:0;padding:0;display:grid;gap:6px}
.tkrow{position:relative;width:100%;display:grid;grid-template-columns:auto minmax(0,1fr) auto;gap:8px;align-items:start;text-align:left;white-space:normal;padding:8px 24px 8px 10px;min-height:0;height:auto;font-weight:400}
.tkrow.unread .tkm>b{font-weight:800}.tkrow .udot{top:12px;margin-top:0;right:8px}
.tki .ic{width:18px;height:18px}.tkm{display:grid;gap:2px;min-width:0}.tkm b{font-weight:600}
.tklast{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.tkago{white-space:nowrap}
.tkst{font-size:11px;font-weight:700;border-radius:6px;padding:0 6px;background:var(--line);color:var(--ink)}
.tkst.st-accepted,.tkst.st-applied{background:var(--ok-fill);color:#fff}.tkst.st-rejected{background:var(--action);color:#fff}
.tkp{border:1px solid var(--line);border-left:4px solid var(--sup);border-radius:10px;padding:8px 10px;display:grid;gap:8px;background:var(--card)}
.tkp.st-accepted,.tkp.st-applied{border-left-color:#2f9e44}.tkp.st-rejected,.tkp.st-closed{border-left-color:var(--mut)}.tkp p{margin:0}
.tkp a{color:var(--sup)}
.tkDecision{grid-template-columns:minmax(0,1fr);padding:12px;gap:10px;font-size:14px;line-height:1.45}
.tkDecision[data-state=applied]{border-left-color:#2f9e44}
.tkDecisionStatus,.tkDecisionTools,.tkReply{display:flex;align-items:center;gap:6px;flex-wrap:wrap}
.tkDecisionStatus{justify-content:space-between}
.tkDecision time{color:var(--mut);font-variant-numeric:tabular-nums}
.tkPart{display:grid;grid-template-columns:24px minmax(0,1fr);gap:8px;align-items:start}
.tkPart>.ic{width:24px;height:24px;color:var(--accent-text)}
.tkPart>div{display:grid;grid-template-columns:minmax(0,1fr);gap:3px}
.tkPlayers,.tkPerson,.tkOffer{display:flex;align-items:center;gap:6px;flex-wrap:wrap}
.tkPerson{flex-wrap:nowrap;min-width:0}
.tkOffer{justify-content:space-between}
.tkOffer .small{flex:1 1 124px}
.tkDecision summary{cursor:pointer;min-height:38px;line-height:1.45;padding:8px 0;font-weight:600}
.tkDecision details[open] .tkPart,.tkResolve .tkReply{margin-top:8px}
.tkWas{color:var(--mut)}
.tkResult{border-top:1px solid var(--line);padding-top:10px}
.tkDelta,.tkChange label,.tkChange [data-fields]{display:grid;gap:6px;overflow-wrap:anywhere}
.tkChange [data-fields]{gap:12px}
.tkChange :is(input,select,button){min-height:44px;max-width:100%}
.tkChange :is(input,select){width:100%;font-size:16px}
.tkChange [role=alert]{color:var(--warn)}
.tkConfirm{overflow-wrap:anywhere}
.tkConfirm .dlga{display:flex;flex-wrap:wrap;gap:8px}
.tkConfirm button,.tkOffer button{min-height:44px}
.tkDecision .tkObjection{font-weight:600;color:var(--accent-text)}
.tkDecisionTools{border-top:1px solid var(--line);padding-top:8px}
.tkDecisionTools button,.tkReply button{white-space:normal;height:auto;min-height:40px;padding:7px 10px;line-height:1.25}
.tkReply button{flex:1;min-height:44px}
.tkReply button[aria-pressed=true]{color:var(--bg);background:var(--ink)}
.tkvotes{display:grid;gap:6px}.tkvote{display:flex;flex-wrap:wrap;gap:6px;align-items:center}
.tkvote button{display:inline-flex;gap:6px;align-items:center;min-width:140px;justify-content:space-between}.tkvote button:disabled{opacity:1}
.tkvote .cnt{font-weight:700;font-variant-numeric:tabular-nums;background:var(--bg);border-radius:8px;padding:0 6px;color:var(--ink)}
.tkwho{display:flex;flex-wrap:wrap;gap:4px 10px}.tkav{display:inline-flex;flex-wrap:wrap;gap:4px;align-items:center;font-size:13px}.tkundo{min-height:32px;padding:0 8px;font-size:12px}.tkundo svg{width:14px;height:14px}
.tkpl{display:grid;border:1px solid var(--line);border-radius:10px;background:var(--card);min-width:0}
.tkpl>.tkrow{border:0;background:none;border-radius:10px 10px 0 0}
.tkpoll{display:grid;gap:6px;padding:0 10px 10px 36px;min-width:0}
.tkp .tkwait,.tkpoll p{margin:0}
.tkbar{display:flex;gap:2px;height:10px;border-radius:5px;overflow:hidden}
.tkbar i,.tkbarw i{display:block;background:var(--mut)}
.tkbar .tb-ja,.tkbarw .tw-ja i{background:#2f9e44}.tkbar .tb-nee,.tkbarw .tw-nee i{background:var(--acc)}
.tkbar .tb-nog,.tkbarw .tw-nog i{background:repeating-linear-gradient(135deg,var(--line) 0 3px,transparent 3px 6px);box-shadow:inset 0 0 0 1px var(--line)}
.tkbarw{display:flex;flex-wrap:wrap;gap:2px 12px}.tkbarw span{display:inline-flex;gap:5px;align-items:center;white-space:nowrap}
.tkbarw i{width:10px;height:10px;border-radius:3px}.tkbarw b{font-variant-numeric:tabular-nums;color:var(--ink)}
.tkwait{display:flex;gap:8px;align-items:center;min-width:0}.tkwaitw{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.tkfaces{display:inline-flex;flex:none}.tkfaces .av{box-shadow:0 0 0 2px var(--card)}.tkfaces .av+.av{margin-left:-6px}
.tkquick{display:flex;gap:6px;flex-wrap:wrap}.tkquick button{flex:1 1 0;min-width:0;min-height:40px;white-space:normal;line-height:1.2}
.tkquick button.on{background:var(--ink);color:var(--bg);border-color:var(--ink)}
@media(max-width:700px){.tkpoll{padding-left:10px}.tkquick button{min-height:44px}}
@media (pointer:coarse){.tkquick button{min-height:44px}} /* COH-12: the same targets for a finger at any width */
.tkback{justify-self:start}.tknsb{color:inherit;text-decoration:none}.tknsb:hover{text-decoration:underline}.tkkind{display:flex;gap:4px;align-items:center}.tkh{display:flex;gap:6px;align-items:center;margin:0}
.tkren input{flex:1;min-height:32px}
.tkform{display:grid;gap:8px}.tkform label{display:grid;gap:3px;font-size:13px}.tkform input,.tkform select{min-height:34px}
.tkform textarea,.tkf textarea,.tkedit textarea{width:100%;border:1px solid var(--field);border-radius:9px;background:var(--bg);padding:6px 10px;resize:vertical}
.tkarchnote{border:1px solid var(--line);border-radius:10px;padding:8px 10px;margin:0;background:var(--card)}
/* Waarover? (E70): the thing first, the whole band last and quiet. */
.tkabout h3{margin:0}.tkabout>p{margin:0}
.tkabg{display:grid;gap:4px}.tkabg h4{margin:6px 0 0;font-size:12.5px;font-weight:600;color:var(--mut);text-transform:none}
.tkab{display:grid;grid-template-columns:auto minmax(0,1fr) auto;gap:10px;align-items:center;width:100%;min-height:44px;height:auto;padding:6px 10px;text-align:left;white-space:normal;font-weight:400;border:1px solid var(--line);border-radius:10px;background:var(--card);color:var(--ink)}
.tkab b{font-weight:600}.tkab small{display:block;color:var(--mut);font-size:12.5px}.tkab svg{width:18px;height:18px;color:var(--mut)}
.tkab:hover{border-color:var(--accent-text)}
.tkabband{margin-top:8px;background:none;border-style:dashed}.tkabband b{font-weight:500}
.tkabother select{width:100%;min-height:44px}
.tkover{display:flex;align-items:center;gap:6px;flex-wrap:wrap;margin:0}
.tkthing{display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin:8px 0 6px;padding:6px 10px;border-radius:10px;background:color-mix(in srgb,var(--ink) 4%,transparent);color:var(--mut);font-size:13.5px}.tkthing span{flex:1;min-width:12em}.tkthing svg{width:16px;height:16px;flex:none}
/* Kiezen on a Suggestie song (kiezen.ts): listen first, then react. */
.kzbox{padding:8px 12px 0}
.kzcard{display:grid;gap:8px;border:1px solid var(--line);border-left:4px solid var(--accent-text,var(--acc));border-radius:12px;background:var(--card);padding:10px 12px;max-width:760px}
.kzcard p{margin:0}
.kzhead{display:flex;gap:8px;align-items:baseline;flex-wrap:wrap}.kzhead .ic{width:18px;height:18px;align-self:center;color:var(--accent-text,var(--acc))}
.kzrow{display:flex;gap:8px;align-items:center;flex-wrap:wrap}
.kzrow .kzvote{flex:1 1 260px}
.kzlisten{min-height:40px}.kzthen{flex:none}
.kzdlg textarea{width:100%;font-size:16px;font-weight:400;color:var(--ink);border:1px solid var(--field);border-radius:9px;background:var(--bg);padding:6px 10px;resize:vertical}
@media(max-width:700px){.kzbox{padding:6px 8px 0}.kzlisten{flex:1 1 100%;min-height:44px}.kzthen{flex:1 1 100%}}
@media (pointer:coarse){.kzlisten{min-height:44px}} /* COH-12: the same targets for a finger at any width */
.tkdone summary{cursor:pointer;font-size:13px;color:var(--mut);margin:6px 0}
.tkarch{list-style:none;margin:0;padding:0;display:grid;gap:4px}.tkarch li{display:flex;gap:8px;align-items:center}.tkarch a{color:var(--sup)}
.tkc{list-style:none;margin:0;padding:0;display:grid;gap:8px}
.tkc>li{border-bottom:1px solid var(--line);padding-bottom:6px;display:grid;gap:3px}
.tkc a{color:var(--sup)}.tkbody{white-space:pre-wrap;overflow-wrap:anywhere}
.tkf{display:grid;gap:6px}
#bTalk{margin-top:10px}
.tk .tkback,.tkform .tkback{max-width:100%;white-space:normal;overflow-wrap:anywhere;text-align:left}
.tk,.tkform,.tkform label,.tkconv,.rwrap,.rmain,.ritems,.rnotes{grid-template-columns:minmax(0,1fr);overflow-wrap:anywhere}
/* The composer stays at the inspector's bottom however short the conversation (S69): a sticky box never
   leaves its parent, so the conversation's wrappers give way and the whole topic is its parent. */
#inspB .tkthread>.tkconv,#inspB .tkthread>.tkconv>.cv{display:contents}
.tk .rsec{display:inline-flex;align-items:center;min-height:28px;max-width:100%;white-space:normal}
.tkform select,.tkform input,.rctl select,.rprom select{max-width:100%;min-width:0}
@media (max-width:700px){
  .rwrap{padding:10px 8px 26px;gap:8px}
  #vReh .rhead button{min-height:38px;min-width:38px}
  #vReh .rhead a,.plpart .plev a{display:inline-block;min-height:24px}
  .ritem{padding:8px;gap:6px 8px}
  .ritem>.rmain{display:contents}
  .ritem .ritemHead{grid-column:2;align-self:center}
  .ritem .rtitle{gap:4px}
  .ritemHead button,.ritem .rchk{min-width:42px;min-height:42px}
  .ritem .rctl:not([hidden]) button{min-width:42px;min-height:42px}
  .ritem :is(.rctl,.rnotes,.rnote,.jlinks,.rprev){grid-column:1/-1;min-width:0}
  .rctl .rmin{margin-right:auto;white-space:nowrap}
  .rctl:has(select) .rmin{margin:0}
  .rctl select{flex:1 1 calc(100% - 100px);min-width:102px;max-width:calc(100% - 98px)}
  .ritem .rnedit{width:100%;display:grid;grid-template-columns:repeat(2,minmax(0,1fr))}
  .ritem .rnedit .mfw{grid-column:1/-1}
  .rprom{flex-basis:100%}
  .rprom label{flex:1 1 100%;min-width:0;display:grid;grid-template-columns:auto minmax(0,1fr);align-items:center;gap:8px}
  .rnotes li>.row{max-width:100%}
  .rnotes .rntext{flex-basis:100%}
  .ritem .rctl,.ritem .rnotes li{gap:5px}
  .ritem .rctl button,.ritem .rnotes button,.ritem .rctl input,.ritem .rctl select,.ritem .rnote button{min-height:36px}
  .ritem .rctl button,.ritem .rnotes button{padding-inline:7px;min-width:36px}
  .rnote textarea,.rnedit textarea,#rTopic,#rAdd{min-width:0;font-size:16px}
  #vReh .rnote textarea{min-height:38px}
  #vReh .rnowbar{gap:4px 6px;padding:7px}
  .rnowbar:not(.idle)>span:first-child{flex-basis:100%;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;line-height:1.2}
  .rnowbar .rleft{font-size:12px}
  .rnowbar .rleft:empty{display:none}
  .rnowbar .sp{flex:1}
  #rAddRes{width:100%;position:relative;top:0;margin-top:4px;max-height:min(300px,38dvh)}
  #rAddRes button{display:grid;gap:0;min-height:44px;white-space:normal;overflow-wrap:anywhere}
  .tkthread>p.small{margin:0}
  .tk .tkback,.tkform .tkback{min-height:38px}
  .tkform :is(input,textarea,select){font-size:16px}
  .tknewrow button,.tkrow{min-height:36px}
}
@media (pointer:coarse){#rAddRes button{min-height:44px}} /* COH-12: the same targets for a finger at any width */
`;

export function overlegCss() {
  if (document.getElementById('overlegCss')) return;
  document.head.append(Object.assign(document.createElement('style'), { id: 'overlegCss', textContent: CSS }));
}
