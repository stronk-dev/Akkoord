// Styles for the rehearsal view, song threads and polls, kept with their code
// (injected once) so the app shell stays as it is.

const CSS = `
#vReh{overflow:auto;width:100%}
.rwrap{padding:14px 18px 60px;max-width:900px;width:100%;display:grid;gap:10px;align-content:start}
.rhead{display:flex;gap:10px;align-items:center}.rhead h2{margin:0}
.rnowbar{display:flex;flex-wrap:wrap;gap:8px;align-items:center;background:var(--sup);color:#fff;border-radius:12px;padding:8px 12px;position:sticky;top:0;z-index:5}
.rnowbar.idle{background:var(--card);color:inherit;position:static}
.rnowbar .ic{width:16px;height:16px;vertical-align:-3px}
.rnowbar button:not(.pri){background:rgba(255,255,255,.15);color:#fff;border-color:rgba(255,255,255,.4)}
.rleft{font-variant-numeric:tabular-nums;font-weight:600}.rleft.over{background:var(--acc);border-radius:6px;padding:0 6px}
.ritems{list-style:none;margin:0;padding:0;display:grid;gap:6px}
.ritem{display:grid;grid-template-columns:auto minmax(0,1fr);gap:10px;background:var(--card);border:1px solid var(--line);border-radius:12px;padding:8px 10px}
.ritem.cur{border-color:var(--sup);box-shadow:inset 0 0 0 1px var(--sup)}
.ritem.done .rtitle a,.ritem.done .rtitle b{text-decoration:line-through;color:var(--mut)}
.ritem.moved{opacity:.6}
.rchk{width:38px;height:38px;padding:0;color:transparent;align-self:start}.rchk[aria-pressed=true]{background:#2f9e44;border-color:#2f9e44;color:#fff}
.rchk .ic{width:20px;height:20px}
.rmain{display:grid;gap:6px}
.rtitle{display:flex;flex-wrap:wrap;gap:8px;align-items:baseline;position:relative;padding-left:14px}
.rtitle .dot{left:0;top:7px}.rtitle a{color:inherit;font-weight:700}
.rsec{font-size:12px;border:1px solid var(--line);border-radius:6px;padding:0 6px;background:var(--bg)}
.rnow{font-size:12px;font-weight:700;color:var(--sup)}.rnow .ic{width:12px;height:12px}
.rctl select{min-height:32px}.rmin input{width:64px;min-height:32px}
.rctl .ic,.rnotes .ic,.tk .ic{width:15px;height:15px;vertical-align:-3px}
.rnotes{list-style:none;margin:0;padding:0;display:grid;gap:4px}
.rnotes li{display:flex;flex-wrap:wrap;gap:4px 10px;align-items:baseline;border-left:3px solid var(--line);padding:2px 8px}
.rntext{flex:1 1 200px;font-family:var(--hand,inherit)}
.rin{color:#2f9e44}
.rnote,.rnedit,#rTopicF{display:flex;gap:6px}.rnote input,.rnedit input,#rTopic{flex:1;min-height:32px}
.radd{display:grid;gap:6px;grid-template-columns:minmax(0,1fr) minmax(0,1fr)}
@media (max-width:700px){.radd{grid-template-columns:minmax(0,1fr)}}
.rsum{background:var(--card);border:1px solid var(--line);border-radius:12px;padding:8px 12px}
.rsum summary{font-weight:700;cursor:pointer}.rsl{margin:0;padding-left:20px}.rsum .rnotes li{border:0}
.ragslot{display:grid;gap:4px}.ragmini{margin:0;padding-left:20px;font-size:13px}.ragmini .done{text-decoration:line-through;color:var(--mut)}.ragmini .cur{font-weight:700;color:var(--sup)}
.rbtn{justify-self:start;display:inline-flex;align-items:center;gap:4px;min-height:32px;padding:0 9px;font-size:13px;border-radius:9px;border:1px solid var(--line);background:var(--bg);color:inherit;text-decoration:none;font-weight:500}
.rbtn .ic{width:15px;height:15px}
#sTalk{display:inline-flex;align-items:center;gap:4px;position:relative}#sTalk .ic{width:18px;height:18px}
#sTalk .tkn{font-size:12px;font-weight:700;background:var(--line);border-radius:9px;padding:0 6px}
#sTalk.unread::after,.udot{content:"";position:absolute;top:4px;right:4px;width:9px;height:9px;border-radius:50%;background:var(--acc)}
.udot{top:50%;right:8px;left:auto;margin-top:-4px}
@media (max-width:1100px){#sTalk .tkl{display:none}}
.tk{display:grid;gap:8px}.tk h3{margin:8px 0 0}
.tkp{border:1px solid var(--line);border-left:4px solid var(--sup);border-radius:10px;padding:8px 10px;display:grid;gap:6px;background:var(--card)}
.tkp.closed{border-left-color:#2f9e44}.tkp p{margin:0}
.tkq a{color:var(--sup);font-size:13px}
.tkopts{display:flex;flex-wrap:wrap;gap:6px}.tkopts button{display:inline-flex;gap:6px;align-items:center;white-space:normal;text-align:left}
.tkopts .cnt{font-weight:700;font-variant-numeric:tabular-nums;background:var(--bg);border-radius:8px;padding:0 6px;color:var(--ink)}
.tkopts button.win{border-color:#2f9e44;box-shadow:inset 0 0 0 1px #2f9e44}.tkopts button:disabled{opacity:1}
.tkform{display:grid;gap:6px;border:1px dashed var(--line);border-radius:10px;padding:8px}
.tkform textarea,.tkf textarea,.tkedit textarea{width:100%;border:1px solid var(--line);border-radius:9px;background:var(--bg);padding:6px 10px;resize:vertical}
.tkdone summary{cursor:pointer;font-size:13px;color:var(--mut);margin-bottom:6px}.tkdone .tkp{margin-bottom:6px}
.tkc{list-style:none;margin:0;padding:0;display:grid;gap:8px}
.tkc>li{border-bottom:1px solid var(--line);padding-bottom:6px;display:grid;gap:3px}
.tkc a{color:var(--sup)}.tkbody{white-space:pre-wrap;overflow-wrap:anywhere}
.tkf{display:grid;gap:6px}
#bTalk{margin-top:10px}
`;

export function overlegCss() {
  if (document.getElementById('overlegCss')) return;
  document.head.append(Object.assign(document.createElement('style'), { id: 'overlegCss', textContent: CSS }));
}
