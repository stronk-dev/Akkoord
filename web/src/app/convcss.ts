// Styles for conversations, cards, the chat popovers and the Overleg area,
// injected once. Forms use the app's shared primitives (.field, .check,
// .actions in app.html), not their own.

const CSS = `
.cv{display:grid;gap:4px;min-width:0;grid-template-rows:auto 1fr auto}
.cvtop{display:grid;justify-items:center}
.cvl{list-style:none;margin:0;padding:0 0 8px;display:grid;align-content:start;outline:none}
.cvl:focus-visible{box-shadow:inset 0 0 0 2px var(--sup);border-radius:8px}
.cvday,.cvnew{display:flex;align-items:center;gap:10px;margin:14px 0 6px;font-size:12px;font-weight:700;color:var(--mut)}
.cvday::before,.cvday::after,.cvnew::before,.cvnew::after{content:"";flex:1;height:1px;background:var(--line)}
.cvday span{border:1px solid var(--line);border-radius:12px;padding:1px 10px;background:var(--bg);text-transform:capitalize}
.cvnew{color:var(--acc);margin:6px 0}.cvnew::before,.cvnew::after{background:var(--acc)}
.cvm{position:relative;display:grid;grid-template-columns:40px minmax(0,1fr);gap:0 8px;padding:6px 8px 4px;border-radius:8px;outline:none}
.cvm.cont{padding-top:1px}
.cvm:hover,.cvm:focus-within,.cvm:focus{background:color-mix(in srgb,var(--card) 75%,transparent)}
.cvm:focus-visible{box-shadow:inset 0 0 0 2px var(--sup)}
.cvm>.av{margin-top:2px}
.cvgt{font-size:11px;color:var(--mut);text-align:right;padding-top:3px;opacity:0;font-variant-numeric:tabular-nums}
.cvm:hover .cvgt,.cvm:focus-within .cvgt{opacity:1}
.cvm.at{background:color-mix(in srgb,var(--acc) 9%,transparent);box-shadow:inset 3px 0 0 var(--acc)}
.cvm.flash{background:color-mix(in srgb,var(--sup) 22%,transparent);transition:background .6s}
.cvm.del{opacity:.7}
.cvmb{display:grid;gap:3px;min-width:0}
.cvh{display:flex;gap:6px;align-items:baseline;flex-wrap:wrap;line-height:1.3}
.cvname{font-weight:700}
.cvedited{font-size:12px;color:var(--mut)}
.cvband{font-size:11.5px;font-weight:600;padding:0 6px;border-radius:6px;background:var(--bg);border:1px solid var(--line);color:var(--mut)}
.cvbody{overflow-wrap:anywhere;line-height:1.5;white-space:normal}
.cvbody .ln{display:block;white-space:pre-wrap}
.cvbody a{color:var(--sup);text-decoration:underline;text-underline-offset:2px}
.cvbody code{font:12.5px ui-monospace,Menlo,Consolas,monospace;background:var(--bg);border:1px solid var(--line);border-radius:5px;padding:0 4px}
.cvbody pre{margin:4px 0;background:var(--bg);border:1px solid var(--line);border-radius:8px;padding:8px 10px;overflow:auto;max-width:100%}
.cvbody pre code{border:0;padding:0;background:none;white-space:pre}
.cvbody blockquote{margin:2px 0;border-left:3px solid var(--line);padding:0 0 0 10px;color:var(--mut)}
.cvbody ul,.cvbody ol{margin:2px 0;padding-left:22px}
.cvbody del{opacity:.75}
.cvat{font-weight:600;color:var(--sup)}.cvat.me{background:color-mix(in srgb,var(--acc) 22%,transparent);border-radius:4px;padding:0 2px;color:inherit}
.cvq{display:flex;gap:5px;align-items:center;text-align:left;border:0;border-left:3px solid var(--line);background:none;border-radius:0;padding:0 0 0 8px;min-height:0;font-size:12.5px;font-weight:400;color:var(--mut);max-width:100%;cursor:pointer;overflow:hidden}
.cvq span{white-space:nowrap;overflow:hidden;text-overflow:ellipsis;min-width:0}.cvq b{flex:none}
.cvq .ic{width:13px;height:13px;flex:none}
.cvrs{display:flex;gap:4px;flex-wrap:wrap;margin-top:2px}
.cvr{min-height:0;height:26px;padding:0 8px;border-radius:13px;display:inline-flex;gap:5px;align-items:center;font-size:12.5px;font-weight:600;background:var(--bg)}
.cvr .e{font-size:15px;line-height:1}
.cvr.on{border-color:var(--sup);background:color-mix(in srgb,var(--sup) 16%,var(--bg))}
.cvr.add{opacity:0;padding:0 7px}.cvr.add .ic{width:15px;height:15px}
.cvm:hover .cvr.add,.cvm:focus-within .cvr.add{opacity:1}
.cvbar{position:absolute;top:-16px;right:10px;display:none;gap:1px;background:var(--card);border:1px solid var(--line);border-radius:9px;padding:2px;box-shadow:0 3px 12px rgba(0,0,0,.18);z-index:2}
.cvm:hover>.cvbar,.cvm:focus-within>.cvbar{display:flex}
.cvm.editing>.cvbar,.cvm.del>.cvbar{display:none}
.cvtb{min-height:0;height:30px;min-width:30px;padding:0 6px;border:0;background:none;border-radius:7px;display:inline-flex;align-items:center;justify-content:center;gap:5px;font-weight:500;color:inherit}
.cvtb:hover,.cvtb:focus-visible{background:var(--bg)}
.cvtb .ic{width:17px;height:17px}.cvtb.e{font-size:16px}
.cvtb code{font:600 11.5px ui-monospace,Menlo,monospace;background:none;border:0;padding:0}
.cvtb .q{font-size:17px;line-height:1}.cvtb .ol{font-size:12.5px;font-weight:700}
.cvextra{gap:6px}
.cvconfirm{display:flex;flex-wrap:wrap;gap:6px;align-items:center;background:color-mix(in srgb,var(--acc) 12%,var(--bg));border-radius:8px;padding:6px 8px;font-size:13px}
button.danger{background:var(--acc);border-color:var(--acc);color:#fff}
.cvedit{display:grid;gap:6px}
.cvedit textarea,.cvf textarea{width:100%;border:0;background:none;padding:8px 10px;resize:none;line-height:1.45;min-height:40px;max-height:40vh;outline:none;display:block}
.cvedit textarea{border:1px solid var(--line);border-radius:9px;background:var(--bg)}
.cvdock{position:sticky;bottom:0;z-index:3;background:var(--bg);padding:4px 0 8px}
.cvjump{position:absolute;right:12px;top:-44px;min-height:34px;border-radius:17px;box-shadow:0 4px 14px rgba(0,0,0,.25);display:inline-flex;align-items:center;gap:6px;background:var(--sup);border-color:var(--sup);color:#fff;font-size:13px}
.cvjump .ic{width:16px;height:16px}
.cvf{display:grid;gap:4px;position:relative}
.cvbox{position:relative;border:1px solid var(--line);border-radius:12px;background:var(--card);display:grid}
.cvbox:focus-within{border-color:var(--sup);box-shadow:0 0 0 1px var(--sup)}
.cvtools{display:flex;gap:1px;align-items:center;padding:3px 4px;border-bottom:1px solid var(--line);flex-wrap:wrap}
.cvfmt{display:inline-flex;gap:1px;flex-wrap:wrap}
.cvaa{display:none}
.cvshare{margin-left:auto;font-size:13px}
.cvta{display:flex;align-items:flex-end;gap:6px;padding-right:6px}
.cvta textarea{flex:1}
.cvsend{min-height:34px;width:38px;padding:0;margin-bottom:4px;border-radius:9px;display:inline-flex;align-items:center;justify-content:center;flex:none}
.cvsend .ic{width:18px;height:18px}
.cvhint{margin:0;font-size:11.5px;padding:0 4px}.cvhint code{font-size:11px}
.cvac{position:absolute;bottom:100%;left:8px;margin-bottom:4px;max-width:300px;width:max-content;display:grid;gap:2px;z-index:5}
.cvac button{display:flex;gap:6px;align-items:center;text-align:left;justify-content:flex-start;min-height:32px}
.cvac button.on{background:var(--bg);color:var(--ink);border-color:var(--sup);outline:1px solid var(--sup)}
.cvac .e{font-size:17px}
.cvctx{display:flex;flex-wrap:wrap;gap:6px;align-items:center}
.cvchip{display:inline-flex;gap:6px;align-items:center;font-size:12.5px;background:var(--card);border:1px solid var(--line);border-radius:14px;padding:2px 4px 2px 9px;max-width:100%}
.cvchip>span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;min-width:0}
.cvchip .ic{width:14px;height:14px;flex:none}
.cvclosed{display:flex;gap:6px;align-items:center}
.lnk{border:0;background:none;padding:0;min-height:0;color:var(--sup);font-size:13px;cursor:pointer}
/* cards: an embed with the type, the title, its facts and an action */
.cvcard{display:grid;grid-template-columns:auto minmax(0,1fr);gap:10px;align-items:start;border:1px solid var(--line);border-left:4px solid var(--sup);border-radius:10px;padding:9px 12px;background:var(--card);max-width:460px;margin-top:3px}
.cvcard.k-event{border-left-color:#2f9e44}.cvcard.k-recording{border-left-color:var(--acc)}.cvcard.k-setlist{border-left-color:#b07cd8}
.cvcard.gone{opacity:.7;border-left-color:var(--line)}
.cvci{width:34px;height:34px;border-radius:9px;background:var(--bg);display:inline-flex;align-items:center;justify-content:center;color:var(--sup);flex:none}
.cvci .ic{width:19px;height:19px}
.cvdate{width:38px;border-radius:9px;background:var(--bg);border:1px solid var(--line);display:grid;justify-items:center;line-height:1.1;padding:3px 0;overflow:hidden}
.cvdate small{font-size:10px;font-weight:700;text-transform:uppercase;color:#2f9e44}.cvdate b{font-size:17px}
.cvplay{width:38px;height:38px;min-height:0;padding:0;border-radius:50%;background:var(--acc);border-color:var(--acc);color:#fff;display:inline-flex;align-items:center;justify-content:center}
.cvplay .ic{width:18px;height:18px;margin-left:2px}
.cvcm{display:grid;gap:3px;min-width:0}
.cvck{font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:.04em;color:var(--mut)}
.cvck .cvband{text-transform:none;letter-spacing:0}
.cvctitle{font-weight:700;font-size:15px;color:inherit;text-decoration:none;justify-self:start;text-align:left;overflow-wrap:anywhere}
a.cvctitle:hover,button.cvctitle:hover{text-decoration:underline;color:var(--sup)}
button.cvctitle{color:inherit;font-size:15px}
.cvcf{font-size:13px;color:var(--mut);overflow-wrap:anywhere}.cvcf i{font-style:normal}
.cvcl{margin:2px 0 0;padding-left:20px;font-size:13px;display:grid;gap:1px}.cvcl li.small{list-style:none;margin-left:-20px}
.cvtakes{padding-left:0;list-style:none}.cvtakes li{display:flex;gap:4px;align-items:center;flex-wrap:wrap}.cvtakes a,.cvcm-n{color:var(--sup)}.cvtakes .lnk{line-height:0;padding:2px}.cvtakes .ic{width:14px;height:14px}.cvcm-n{display:inline-flex;gap:4px;align-items:center}.cvcm-n .ic{width:13px;height:13px}
.cvwave{width:100%;max-width:280px;height:26px;fill:var(--acc);opacity:.75}
.cvcm .small .ic{width:13px;height:13px;vertical-align:-2px}
.cvrsvp{gap:4px}.cvrsvp .on{border-color:#2f9e44;background:color-mix(in srgb,#2f9e44 18%,var(--bg))}
.cvrsvp .cnt{font-weight:700;margin-left:3px}
/* popovers: emoji picker and Delen… */
.pop.cvpop{max-width:none;padding:8px;gap:6px;z-index:70}
.cvemoji{width:min(344px,calc(100vw - 12px));grid-template-rows:auto auto 1fr auto;height:min(380px,70vh)}
.cvemoji .emq,.cvshare input{width:100%}
.emtabs{display:flex;gap:1px;overflow-x:auto;scrollbar-width:none}
.emtabs button{min-height:30px;min-width:30px;padding:0 4px;border:0;background:none;font-size:16px;border-radius:7px}
.emtabs button:hover{background:var(--bg)}.emtabs .ic{width:16px;height:16px}
.emgrid{overflow:auto;min-height:0}
.emgrid h5{margin:8px 2px 3px;font-size:11.5px;color:var(--mut);font-weight:700}
.emset{display:grid;grid-template-columns:repeat(8,1fr);gap:1px}
.emset .em{min-height:0;height:36px;padding:0;border:0;background:none;font-size:21px;border-radius:7px;line-height:1}
.emset .em:hover,.emset .em:focus-visible{background:var(--bg)}
.emname{min-height:18px;padding:0 2px}
.cvpop.cvshare{width:min(440px,calc(100vw - 12px));gap:8px}
.shhead{display:grid;gap:1px}
.shtabs{flex-wrap:wrap;justify-self:start}.shtabs button{font-size:12.5px;min-height:28px;padding:0 8px}
.pop .shlist.plist{max-height:min(46vh,360px)}
.pop .plist .shopt{display:flex;gap:10px;align-items:center;text-align:left;justify-content:flex-start;min-height:0;padding:6px 8px;border-color:transparent;background:none;white-space:normal;font-size:14px}
.shopt:hover,.shopt:focus-visible{background:var(--bg);border-color:var(--line)}
.shopt .grow{display:grid;min-width:0}.shopt .grow b{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.shopt .cvci{width:30px;height:30px}
/* the Overleg area */
#vTalk{overflow:hidden;width:100%;}#vTalk.active{display:grid;grid-template-columns:minmax(200px,var(--tw,260px)) minmax(0,1fr)}
.tkside{border-right:1px solid var(--line);overflow:auto;padding:10px 8px 40px;display:grid;gap:2px;align-content:start;background:var(--card)}
.tkside h4{margin:12px 6px 2px;font-size:12px;text-transform:uppercase;letter-spacing:.04em;color:var(--mut);display:flex;align-items:center;gap:6px}
.tkside h4 .sp{flex:1}.tkside h4 .btn{min-height:26px;padding:0 6px}
.tkside .tch{display:flex;gap:8px;align-items:center;text-align:left;justify-content:flex-start;border:0;background:none;border-radius:8px;padding:7px 8px;min-height:0;width:100%;font-weight:500;color:inherit;text-decoration:none}
.tkside .tch:hover{background:var(--bg)}
.tkside .tch .ic{width:16px;height:16px;flex:none;color:var(--mut)}
.tkside .tch.on{background:var(--bg);box-shadow:inset 0 0 0 1px var(--line);color:var(--acc)}
.tkside .tch.unread{font-weight:700}.tkside .tch .udot{position:static;margin:0 0 0 auto}
.tkside .tch.sub{padding-left:28px}
.tkside .tch .grow{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.tkside details summary{padding:6px 8px;cursor:pointer}
.tkmain{overflow:auto;padding:12px 18px 0;display:grid;align-content:start;gap:12px;min-width:0}
.tkmain:has(#tConv){display:flex;flex-direction:column;gap:10px}
#tConv{flex:1 0 auto;display:flex;flex-direction:column}#tConv>.cv{flex:1}
.tkmain>header{display:flex;gap:8px;align-items:center;flex-wrap:wrap;position:sticky;top:-12px;z-index:4;background:var(--bg);padding:12px 0 8px;margin-top:-12px;border-bottom:1px solid var(--line)}
.tkmain>header h2{margin:0;font-size:20px;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.tkmain>header .sp{flex:1}.tkmain>header>.ic{width:20px;height:20px;color:var(--mut);flex:none}
.tkmain>header .tkacts{display:flex;gap:6px;flex-wrap:wrap}
.tkback{display:none}
.tkpanel{max-width:820px;width:100%;display:grid;gap:10px;align-content:start}
#tConv.tkpanel{max-width:none}
.tkpanel h3{margin:10px 0 0;display:flex;gap:8px;align-items:center}
.tkcards{list-style:none;margin:0;padding:0;display:grid;gap:6px}
.tkcards>li{display:flex;gap:8px 10px;align-items:center;flex-wrap:wrap;border:1px solid var(--line);border-radius:10px;padding:8px 10px;background:var(--card);min-width:0}
.tkcards>li .grow{flex:1 1 180px;min-width:0;overflow-wrap:anywhere}
.tkcards>li>.cvcard{flex:1 1 260px;margin:0;border-top:0;border-right:0;border-bottom:0;border-radius:6px;padding:2px 0 2px 10px;background:none}
.tkcards>li .acts{display:flex;gap:6px;flex-wrap:wrap;margin-left:auto}
.tkcards a.grow{color:inherit;text-decoration:none;display:flex;gap:6px;align-items:center}.tkcards a.grow .ic{width:16px;height:16px;color:var(--mut)}
.tkask{max-width:560px;border:1px solid var(--line);border-radius:12px;background:var(--card);padding:12px 14px}
#noticeBtn{margin-left:auto}#noticeBtn:not([hidden])~#who{margin-left:0}#here:not([hidden])~#noticeBtn{margin-left:0}
#noticeBtn{position:relative;background:none;border:0;color:#f4ece4;min-height:0;padding:4px;margin-right:4px}
#noticeBtn .ic{width:22px;height:22px}
#noticeBtn .nb{position:absolute;top:-2px;right:-4px;border-radius:10px;min-width:17px;line-height:17px;font-size:11px;background:var(--acc);color:#fff;text-align:center;padding:0 3px}
.ntl{list-style:none;margin:0;padding:0;display:grid;gap:4px}
.ntl button{display:grid;grid-template-columns:auto 1fr;gap:2px 8px;text-align:left;width:100%;min-height:0;padding:7px 9px;background:none;border:1px solid transparent;border-radius:10px;align-items:center;white-space:normal}
.ntl button.unread{background:var(--card);border-color:var(--line)}
.ntl button .ic{width:18px;height:18px;grid-row:span 2;color:var(--sup)}
#insp .cvdock{background:var(--card)}
@media (pointer:coarse){.cvbar{display:none!important}.cvr.add{opacity:1}.cvgt{opacity:1}}
@media (max-width:700px){
  #vTalk.active{grid-template-columns:minmax(0,1fr)}
  #vTalk.open .tkside{display:none}#vTalk:not(.open) .tkmain{display:none}
  .tkback{display:inline-flex}
  .tkmain{padding:10px 10px 0}
  .tkmain>header{top:-10px;margin-top:-10px;padding-top:10px}
  .tkmain>header .tkacts .lbl{display:none}.tkmain>header .tkacts button{min-width:36px}
  .cvm{grid-template-columns:32px minmax(0,1fr);padding:6px 4px 4px}
  .cvm>.av{width:30px;height:30px}
  .cvtools .cvfmt{display:none}.cvtools.show .cvfmt{display:inline-flex}.cvaa{display:inline-flex}
  .cvhint{display:none}
  .cvcard{max-width:100%}
}
body.kb nav.rail{display:none}
@media (max-width:700px){body.kb{grid-template-rows:auto minmax(0,1fr)}}
`;

export function convCss() {
  if (document.getElementById('convCss')) return;
  document.head.append(Object.assign(document.createElement('style'), { id: 'convCss', textContent: CSS }));
}
