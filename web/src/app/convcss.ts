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
.cvnew{color:var(--accent-text);margin:6px 0}.cvnew::before,.cvnew::after{background:var(--acc)}
.cvm{position:relative;display:grid;grid-template-columns:40px minmax(0,1fr);gap:0 8px;padding:6px 8px 4px;border-radius:8px;outline:none}
.cvm.cont{padding-top:1px}
.cvm:hover,.cvm:focus-within,.cvm:focus{background:color-mix(in srgb,var(--card) 75%,transparent)}
.cvm:focus-visible{box-shadow:inset 0 0 0 2px var(--sup)}
.cvm>.av{margin-top:2px}
.cvgt{font-size:11px;color:var(--mut);text-align:right;padding-top:3px;opacity:0;font-variant-numeric:tabular-nums}
.cvm:focus-within .cvgt{opacity:1}@media not all and (hover:none) and (pointer:coarse){.cvm:hover .cvgt{opacity:1}} /* M72: iOS withholds the first tap where a hover reveals something */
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
.cvanc{display:inline-flex;justify-self:start;width:fit-content;align-items:center;gap:5px;max-width:100%;min-height:28px;margin:2px 0;padding:0 9px;border:1px solid var(--line);border-radius:999px;background:var(--bg);color:inherit;font-size:12.5px;font-weight:500;text-decoration:none;line-height:1.2}
.cvanc:hover,.cvanc:focus-visible{border-color:var(--ink);background:color-mix(in srgb,var(--ink) 6%,var(--bg))}
.cvanc span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;min-width:0}.cvanc .ic{width:14px;height:14px;flex:none;color:var(--rmc,currentColor)}
:root[data-theme=dark] .cvanc{--ak-ink-0:#f4efe9;--ak-ink-1:#ff8a7a;--ak-ink-2:#8fb0ff;--ak-ink-3:#6fdc9a}
@media(prefers-color-scheme:dark){:root:not([data-theme=light]) .cvanc{--ak-ink-0:#f4efe9;--ak-ink-1:#ff8a7a;--ak-ink-2:#8fb0ff;--ak-ink-3:#6fdc9a}}
.cvq span{white-space:nowrap;overflow:hidden;text-overflow:ellipsis;min-width:0}.cvq b{flex:none}
.cvq .ic{width:13px;height:13px;flex:none}
.cvrs{display:flex;gap:4px;flex-wrap:wrap;margin-top:2px}
.cvr{min-height:0;height:26px;padding:0 8px;border-radius:13px;display:inline-flex;gap:5px;align-items:center;font-size:12.5px;font-weight:600;background:var(--bg)}
.cvr .e{font-size:15px;line-height:1}
.cvr.on{border-color:var(--sup);background:color-mix(in srgb,var(--sup) 16%,var(--bg))}
.cvr.add{opacity:0;padding:0 7px}.cvr.add .ic{width:15px;height:15px}
.cvm:focus-within .cvr.add{opacity:1}@media not all and (hover:none) and (pointer:coarse){.cvm:hover .cvr.add{opacity:1}}
.cvbar{position:absolute;top:-16px;right:10px;display:none;gap:1px;background:var(--card);border:1px solid var(--line);border-radius:9px;padding:2px;box-shadow:0 3px 12px rgba(0,0,0,.18);z-index:2}
.cvm:focus-within>.cvbar{display:flex}@media not all and (hover:none) and (pointer:coarse){.cvm:hover>.cvbar{display:flex}}
.cvm.editing>.cvbar,.cvm.del>.cvbar{display:none}
.cvtb{min-height:0;height:30px;min-width:30px;padding:0 6px;border:0;background:none;border-radius:7px;display:inline-flex;align-items:center;justify-content:center;gap:5px;font-weight:500;color:inherit}
.cvtb:hover,.cvtb:focus-visible{background:var(--bg)}
.cvtb .ic{width:17px;height:17px}.cvtb.e{font-size:16px}
.cvtb code{font:600 11.5px ui-monospace,Menlo,monospace;background:none;border:0;padding:0}
.cvextra{gap:6px}
.cvedit{display:grid;gap:6px}
.cvedit textarea,.cvf textarea{width:100%;border:0;background:none;padding:8px 10px;resize:none;line-height:1.45;min-height:40px;max-height:40vh;outline:none;display:block}
.cvedit textarea{border:1px solid var(--field);border-radius:9px;background:var(--bg)}
.cvdock{position:sticky;bottom:0;z-index:3;background:var(--bg);padding:4px 0 8px}
.cvjump{position:absolute;right:12px;top:-44px;min-height:34px;border-radius:17px;box-shadow:0 4px 14px rgba(0,0,0,.25);display:inline-flex;align-items:center;gap:6px;background:var(--sup);border-color:var(--sup);color:#fff;font-size:13px}
.cvjump .ic{width:16px;height:16px}
.cvf{display:grid;gap:4px;position:relative}
.cvbox{position:relative;border:1px solid var(--line);border-radius:12px;background:var(--card);display:grid}
.cvbox:focus-within{border-color:var(--sup);box-shadow:0 0 0 1px var(--sup)}
.cvtools{display:flex;gap:1px;align-items:center;padding:3px 4px;border-bottom:1px solid var(--line);flex-wrap:wrap}
.cvfmt{display:inline-flex;gap:1px;flex-wrap:wrap}
.cvplus{display:none}
.cvshare{margin-left:auto;font-size:13px}
.cvannb{margin-left:auto;font-size:13px}.cvannb+.cvshare{margin-left:0}.cvannb.wait{opacity:.6}
.cvannb[aria-pressed=true]{background:color-mix(in srgb,var(--acc) 18%,var(--bg));color:var(--accent-text);font-weight:700}
.cvf.ann .cvbox{border-color:var(--acc);box-shadow:0 0 0 1px var(--acc)}
.cvchip.cvannl{border-color:var(--acc)}.cvchip.cvannl>span{white-space:normal}.cvchip.cvannl .ic{color:var(--acc)}
.cvann{display:inline-flex;gap:3px;align-items:center;font-size:11.5px;font-weight:700;color:var(--accent-text)}.cvann .ic{width:13px;height:13px}
.cvm.ann{background:color-mix(in srgb,var(--acc) 7%,transparent);box-shadow:inset 3px 0 0 var(--acc)}
.cvta{display:flex;align-items:flex-end;gap:6px;padding-right:6px}
.cvta textarea{flex:1}
.cvsend{min-height:34px;width:38px;padding:0;margin-bottom:4px;border-radius:9px;display:inline-flex;align-items:center;justify-content:center;flex:none}
.cvsend .ic{width:18px;height:18px}
.cvac{position:absolute;bottom:100%;left:8px;margin-bottom:4px;max-width:300px;width:max-content;display:grid;gap:2px;z-index:5}
.cvac button{display:flex;gap:6px;align-items:center;text-align:left;justify-content:flex-start;min-height:32px}
.cvac button.on{background:var(--bg);color:var(--ink);border-color:var(--sup);outline:1px solid var(--sup)}
.cvac .e{font-size:17px}
.cvctx{display:flex;flex-wrap:wrap;gap:6px;align-items:center}
.cvaud{margin:0 0 4px;color:var(--muted);display:flex;gap:6px;align-items:center;font-size:12.5px}
.cvaud svg{width:14px;height:14px;flex:none}
.cvatt{display:grid;gap:6px;margin-top:4px;max-width:460px}
.cvatt-g{display:grid;gap:4px;grid-template-columns:repeat(2,minmax(0,1fr))}
.cvatt-g.n1{grid-template-columns:minmax(0,1fr);max-width:320px}
.cvatt-t{position:relative;display:grid;place-items:center;aspect-ratio:4/3;padding:0;border:1px solid var(--line);border-radius:10px;overflow:hidden;background:var(--card);min-height:44px;cursor:zoom-in}
.cvatt-t img{width:100%;height:100%;object-fit:cover;display:block}
.cvatt-t.wait{cursor:default;gap:4px;color:var(--mut);align-content:center}
.cvatt-play{position:absolute;inset:auto;display:grid;place-items:center;width:44px;height:44px;border-radius:50%;background:rgb(0 0 0 / .55);color:#fff}
.cvvoice{display:flex;align-items:center;gap:8px;border:1px solid var(--line);border-radius:22px;padding:4px 10px 4px 12px;background:var(--card);min-width:0}
.cvvoice ak-preview{flex:1;min-width:0}.cvvoice ak-preview button[data-listen]{min-width:0;border:0;background:none}.cvvoice:has(ak-preview[data-current]) > .small{display:none}
.cvvoice .small{font-variant-numeric:tabular-nums;color:var(--mut)}
.cvfile{display:flex;align-items:center;gap:8px;border:1px solid var(--line);border-radius:10px;padding:8px 12px;background:var(--card);color:inherit;text-decoration:none;min-height:44px;min-width:0}
.cvfile:hover{border-color:var(--sup)}
.cvfile .cvfn{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-weight:600}
.cvfile .small{color:var(--mut);white-space:nowrap}
.cvchip.cvpick img{width:28px;height:28px;object-fit:cover;border-radius:6px;flex:none}
.cvchip.cvpick ak-preview{flex:none}.cvchip.cvpick ak-preview button[data-listen]{min-height:30px;min-width:0;padding:0 8px}
.cvchip.cvrec{border-color:#e03131;padding:2px 4px 2px 10px;flex-wrap:wrap}
.cvchip.cvrec>span{white-space:normal}
.cvrecdot{width:10px;height:10px;border-radius:50%;background:#e03131;animation:cvrec 1s steps(2) infinite}
@keyframes cvrec{50%{opacity:.2}}
@media (prefers-reduced-motion:reduce){.cvrecdot{animation:none}}
.cvrect{font-variant-numeric:tabular-nums}
.cvf.drop .cvbox{box-shadow:0 0 0 2px var(--sup)}
.cvmic{flex:none;align-self:end;min-width:40px;min-height:40px}
.cvout{opacity:.92}
.cvout-l{display:flex;flex-wrap:wrap;gap:6px;align-items:center;margin:4px 0 0}
.cvout-b{display:inline-block;width:120px;height:6px;border-radius:3px;background:var(--line);overflow:hidden}
.cvout-b i{display:block;height:100%;background:var(--sup)}
.cvout.failed .cvout-e{color:#e03131}
.cvchip{display:inline-flex;gap:6px;align-items:center;font-size:12.5px;background:var(--card);border:1px solid var(--line);border-radius:14px;padding:2px 4px 2px 9px;max-width:100%}
.cvchip>span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;min-width:0}
.cvchip button.lnk{display:grid;place-items:center;flex:none;min-width:32px;min-height:32px;padding:0;font-size:18px;border-radius:50%}
.cvchip .ic{width:14px;height:14px;flex:none}
.cvclosed{display:flex;gap:6px;align-items:center}
.lnk{border:0;background:none;padding:0;min-height:0;color:var(--sup);font-size:13px;cursor:pointer}
/* cards: an embed with the type, the title, its facts and an action */
.cvcard{display:grid;grid-template-columns:auto minmax(0,1fr);gap:10px;align-items:start;border:1px solid var(--line);border-left:4px solid var(--sup);border-radius:10px;padding:9px 12px;background:var(--card);max-width:460px;margin-top:3px}
.cvqrow{display:flex;flex-wrap:wrap;gap:6px;margin:6px 0 2px}.cvqrow :is(button,.btn){min-height:44px;display:inline-flex;align-items:center;gap:6px}
.cvqform{display:grid;gap:6px;margin:6px 0}.cvqform[hidden]{display:none}.cvqform label{display:grid;gap:4px;font-size:13px;min-width:0}
.cvqform textarea{width:100%;min-height:72px;font-size:16px;box-sizing:border-box}.cvqform input{min-height:44px;font-size:16px}.cvqform button{min-height:44px}
.cvqa{display:block;margin:4px 0;padding:6px 8px;border-radius:8px;background:color-mix(in srgb,var(--accent-text) 7%,transparent)}
.cvcard.k-event{border-left-color:#2f9e44}.cvcard.k-recording{border-left-color:var(--acc)}.cvcard.k-setlist{border-left-color:#b07cd8}
.cvcard.gone{opacity:.7;border-left-color:var(--line)}
.cvci{width:34px;height:34px;border-radius:9px;background:var(--bg);display:inline-flex;align-items:center;justify-content:center;color:var(--sup);flex:none}
.cvci .ic{width:19px;height:19px}
.cvdate{width:38px;border-radius:9px;background:var(--bg);border:1px solid var(--line);display:grid;justify-items:center;line-height:1.1;padding:3px 0;overflow:hidden}
.cvdate small{font-size:10px;font-weight:700;text-transform:uppercase;color:var(--ok)}.cvdate b{font-size:17px}
.cvplay{width:38px;height:38px;min-height:0;padding:0;border-radius:50%;background:var(--action);border-color:var(--action);color:#fff;display:inline-flex;align-items:center;justify-content:center}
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
.cvwho{display:inline-flex;align-items:center;gap:2px;min-height:32px;color:var(--accent-text);text-decoration:none;font-weight:600}.cvwho svg{width:14px;height:14px}
.cvrsvp{gap:4px}.cvrsvp .on{border-color:#2f9e44;background:color-mix(in srgb,#2f9e44 18%,var(--bg))}
.cvrsvp .cnt{font-weight:700;margin-left:3px}
/* popovers: emoji picker and Delen… */
.pop.cvpop{max-width:none;padding:8px;gap:6px;z-index:70}
.cvpopline{display:flex;align-items:center;gap:6px;justify-content:space-between}
.pop .cvpopclose{display:grid;place-items:center;flex:none;min-width:36px;min-height:36px;padding:0}
.cvpop .cvpopclose .ic{width:18px;height:18px}
.cvpopline input{flex:1;min-width:0}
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
.shopt.shoff{opacity:.85;cursor:default}.shopt.shoff b{color:var(--mut)}.shopt .shwhy a{display:inline-flex;align-items:center;gap:4px;min-height:44px}
/* the Overleg area */
#vTalk{overflow:hidden;width:100%;}#vTalk.active{display:grid;grid-template-columns:minmax(200px,var(--tw,260px)) minmax(0,1fr)}
.tkside{border-right:1px solid var(--line);overflow:auto;padding:10px 8px 40px;display:grid;gap:2px;align-content:start;background:var(--card)}
.tkside h4{margin:12px 6px 2px;font-size:12px;text-transform:uppercase;letter-spacing:.04em;color:var(--mut);display:flex;align-items:center;gap:6px}
.tkside h4 .sp{flex:1}.tkside h4 .btn{min-height:26px;padding:0 6px}
.tkside .tch{display:flex;gap:8px;align-items:center;text-align:left;justify-content:flex-start;border:0;background:none;border-radius:8px;padding:7px 8px;min-height:0;width:100%;font-weight:500;color:inherit;text-decoration:none}
.tkside .tch:hover{background:var(--bg)}
.tkside .tch .ic{width:16px;height:16px;flex:none;color:var(--mut)}
.tkside .tch.on{background:var(--bg);box-shadow:inset 0 0 0 1px var(--line);color:var(--accent-text)}
.tkside .tch.unread{font-weight:700}.tkside .tch .udot{position:static;margin:0 0 0 auto}
.tkside .tch.sub{padding-left:28px}
.tkside .tch.muted{color:var(--mut)}.tkside .tch.muted.unread{font-weight:500}.tkside .tch .tchm{width:14px;height:14px}
.tkside .tch .grow{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.tkside details summary{padding:6px 8px;cursor:pointer}
.tkmain{overflow:auto;padding:12px 18px 0;display:grid;align-content:start;gap:12px;min-width:0}
.tkmain:has(#tConv){display:flex;flex-direction:column;gap:10px}
@media(min-width:701px){.tkmain:has(#tConv){scrollbar-gutter:stable}.tkmain:has(#tConv)>header{top:0}}
#tConv{flex:1 0 auto;display:flex;flex-direction:column}#tConv>.cv{flex:1}
.tkmain>header{display:flex;gap:8px;align-items:center;flex-wrap:wrap;position:sticky;top:-12px;z-index:4;background:var(--bg);padding:12px 0 8px;margin-top:-12px;border-bottom:1px solid var(--line)}
.tkmain>header h2{margin:0;font-size:20px;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.tkmain>header .sp{flex:1}.tkmain>header>.ic{width:20px;height:20px;color:var(--mut);flex:none}
.tkmain>header .tkacts{display:flex;gap:6px;flex-wrap:wrap}
.tkmain>header .tkback{display:none}
.tkmain>header .tkadd{display:inline-flex;align-items:center;justify-content:center;min-width:38px;min-height:38px;padding:0}
.tkpanel{max-width:820px;width:100%;display:grid;gap:10px;align-content:start}
#tConv.tkpanel,#talkIndex.tkpanel{max-width:none}
#talkIndex{container:inbox / inline-size;grid-template-columns:minmax(0,1fr)}
#inboxRequests:empty{display:none}
#inboxRequests .pvtext{margin:4px 0 0;white-space:pre-wrap;overflow-wrap:anywhere}
#inboxRequests summary{cursor:pointer;padding:12px 0}
#inboxRequests h3{margin:0}
#talkIndex>.jcard{grid-template-columns:minmax(0,1fr)}
.tkpanel h3{margin:10px 0 0;display:flex;gap:8px;align-items:center}
.tkcards{list-style:none;margin:0;padding:0;display:grid;gap:6px}
#inboxChords{container-type:inline-size;min-width:0;background:var(--card);border-radius:14px;padding:8px 10px 12px}
.chord-head{display:flex;align-items:center;gap:12px;font-size:13px;margin-bottom:4px}
.chord-head a.sm{min-height:44px;font-weight:700}
.chord-slim{display:none}
.chord-line{display:flex;align-items:stretch;gap:4px}
.chord-line a{display:flex;flex-direction:column;align-items:center;min-width:0;flex:1;padding:2px;color:var(--ink);border-radius:8px;text-align:center;font-size:13px;text-decoration:none}
.chord-line a:not([data-state=open]):first-child,.chord-line a[data-state=open]+a:not([data-state=open]){border-left:4px double var(--mut);border-radius:0 8px 8px 0}
.chord-line a:is(:hover,:focus-visible){background:var(--bg);outline:2px solid var(--sup);outline-offset:-2px}
.chord-line svg{overflow:visible;margin:2px 0 5px}
.chord-line b{max-width:100%;overflow:hidden;white-space:nowrap;text-overflow:ellipsis}
.chord-line small{font-size:12px;line-height:1.35;color:var(--mut);overflow-wrap:anywhere}
.chord-line a[data-waiting] small{color:var(--accent-text);font-weight:650}
@container (max-width:660px){.chord-line .chord-extra,.chord-wide{display:none}.chord-slim{display:inline}}
.jdrow.tkix{display:grid;grid-template-columns:36px minmax(0,1fr);justify-content:stretch;align-items:start;gap:10px;padding:10px 0}
.tkix>.av,.tkixic{width:36px;height:36px}.tkixic{display:grid;place-items:center;border-radius:50%;background:var(--line);color:var(--mut)}
.tkixm{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:2px 8px;min-width:0}
.tkixl,.tkixm>small{grid-column:1/-1}
.tkixt{display:flex;align-items:baseline;gap:8px;min-width:0}
.tkixt>b{font-weight:600;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.tkix.unread .tkixt>b{font-weight:800}
.tkixm time{font-variant-numeric:tabular-nums}.tkix.unread time{color:var(--accent-text);font-weight:700}
.tkixn{flex:none;min-width:20px;height:20px;padding:0 6px;border-radius:10px;background:var(--action);color:#fff;font-size:12px;line-height:20px;text-align:center;font-variant-numeric:tabular-nums}
.tkixl{color:var(--ink);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.tkix:not(.unread) .tkixl{color:var(--mut)}
.jdrow.tkix small{margin-top:0}
.tkixl.none{color:var(--mut)}
/* 1440 (S48): the Inbox lists every conversation with its last line, so the
   side list beside it keeps only what the Inbox does not show (Onderwerpen,
   the spaces; ✓ and + sit in the Inbox header); in a conversation it lists them all. */
@media(min-width:701px){#vTalk.inbox .tkside :is(a.tch[data-conv],h4.tkdm,h4.tkch,details.tkarch){display:none}}
.tkallread:empty{display:none}
@container inbox (min-width:820px){
  .tkixm{grid-template-columns:minmax(0,34%) minmax(0,1fr) auto;column-gap:20px;align-items:center}
  .tkixm>small{grid-column:1;grid-row:2}
  .tkixl{grid-column:2;grid-row:1/3}
  .tkixm time{grid-column:3;grid-row:1/3}
  .tkixm:not(:has(.tkixl)) .tkixt,.tkixm:not(:has(.tkixl))>small{grid-column:1/3}
}
.plcard .plact{display:inline-flex;gap:4px;align-items:center}.plcard.unread .plact{color:var(--accent-text);font-weight:700}
.plcard .tklast{display:block;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.plcard p{margin:2px 0}.plcard .grow>a,#plRustLink a{color:var(--accent-text);text-underline-offset:3px}
#plProposeBox>summary{display:inline-flex;gap:6px;align-items:center;cursor:pointer;min-height:40px;padding:6px 12px;border:1px solid var(--line);border-radius:8px;font-weight:600;list-style:none}
#plProposeBox>summary::-webkit-details-marker{display:none}#plProposeBox[open]>summary{margin-bottom:8px}
.tkcards>li{display:flex;gap:8px 10px;align-items:center;flex-wrap:wrap;border:1px solid var(--line);border-radius:10px;padding:8px 10px;background:var(--card);min-width:0}
.tkcards>li .grow{flex:1 1 180px;min-width:0;overflow-wrap:anywhere}
.tkcards>li>.cvcard{flex:1 1 260px;margin:0;border-top:0;border-right:0;border-bottom:0;border-radius:6px;padding:2px 0 2px 10px;background:none}
.tkcards>li .acts{display:flex;gap:6px;flex-wrap:wrap;margin-left:auto}
.tkcards a.grow{color:inherit;text-decoration:none;display:flex;gap:6px;align-items:center}.tkcards a.grow .ic{width:16px;height:16px;color:var(--mut)}
/* Pleinen (pleinen.ts) */
.plaud{display:inline-flex;gap:4px;align-items:center}.plaud .ic{width:14px;height:14px}
.plkind{margin:10px 0 2px;font-size:12px;text-transform:uppercase;letter-spacing:.04em;color:var(--mut)}
 .pltopics .row{flex-wrap:wrap;gap:8px;margin-bottom:8px}
.pltopics h3,.plgeneral,.pltitle{margin:0;overflow-wrap:anywhere}
/* The question in a forum topic can be quoted directly. Keep its existing
   toolbar below the text, clear of the author's name and the next reply. */
.pltitle ~ #tConv .cvm:nth-child(1 of .cvm)>.cvbar:has([data-a=reply]){position:static;display:flex;flex-wrap:wrap;align-items:center;grid-column:2;justify-self:start;max-width:100%;margin-top:4px;padding:0;background:none;border:0;box-shadow:none}
.pltitle ~ #tConv .cvm:nth-child(1 of .cvm)>.cvbar [data-a=reply]{display:inline-flex;min-width:44px;min-height:44px;color:var(--sup)}
.pltopics h3{margin-right:auto}.pltopics input{flex:1;min-width:120px}
.pltopics .tkcards a{display:block;flex:1;overflow-wrap:anywhere;color:inherit;text-decoration:none}
.pltopics .tkcards a:hover b{text-decoration:underline}
.pltopics a .small,#plSimilar a{display:block;margin-top:4px}
.plregion{display:inline-block;background:var(--card);border:1px solid var(--line);border-radius:1em;font-size:12px;padding:2px 8px}
.plinfo{margin:0}.plcard p{margin:2px 0}
#plReportsBtn .plcount{min-width:18px;padding:0 5px;border-radius:999px;background:var(--action);color:#fff;font-size:12px;font-variant-numeric:tabular-nums;text-align:center}
.plstate{border:1px solid var(--acc);border-radius:12px;background:var(--card);padding:8px 12px;margin:6px 0;display:grid;gap:6px}.plstate p{margin:0}.plstate .ic{width:16px;height:16px;vertical-align:-3px}.plstate .row{gap:6px;flex-wrap:wrap}
.tkacts .on{border-color:var(--acc)}
.plslow{display:inline-flex;gap:4px;align-items:center;border:1px solid var(--line);border-radius:8px;padding:0 6px}.plslow select{min-height:30px}
.plhat{gap:6px;align-items:center;padding:0 2px 4px}.plhat select{min-height:30px;max-width:100%}
.cvhid{margin:2px 0;color:var(--mut)}.cvm.hid .cvbody{opacity:.7}
.cvpromo{border-color:var(--acc)!important;color:var(--accent-text)!important}
.cvoff{border-color:var(--ink)!important;color:var(--ink)!important}
.cvcard.off .cvctitle,.cvcard.off .cvcf{text-decoration:line-through;opacity:.75}
.plweek{border:1px solid var(--line);border-radius:12px;background:var(--card);padding:4px 12px;margin:8px 0}
.plweek>summary{cursor:pointer;min-height:44px;display:flex;flex-wrap:wrap;gap:2px 8px;align-items:center;padding:6px 0;list-style:none}
.plweek>summary::-webkit-details-marker{display:none}
.plweek>summary::before{content:'';width:7px;height:7px;border:solid currentColor;border-width:0 2px 2px 0;transform:rotate(-45deg);margin:0 4px 0 2px;transition:transform .15s}
.plweek[open]>summary::before{transform:rotate(45deg)}
.plweek>summary .small{overflow-wrap:anywhere}
.plweek h4{margin:8px 0 2px}.plweek h4 a,.plweek .plwlines a,.plweek [data-weekly] a{color:var(--accent-text);text-underline-offset:3px}
.plwlines{margin:0 0 6px;padding-left:18px;display:grid;gap:4px}.plwlines li{overflow-wrap:anywhere}.plwlines .small{display:block}
p.plweek{padding:10px 12px}
#plLog blockquote{margin:4px 0 0;padding-left:8px;border-left:2px solid var(--line)}
.tkask{max-width:560px;border:1px solid var(--line);border-radius:12px;background:var(--card);padding:12px 14px}
#noticeBtn{margin-left:auto}#noticeBtn:not([hidden])~#who{margin-left:0}#here:not([hidden])~#noticeBtn{margin-left:0}
#noticeBtn{position:relative;background:none;border:0;color:#f4ece4;min-height:0;padding:4px;margin-right:4px}
#noticeBtn .ic{width:22px;height:22px}
#noticeBtn .nb{position:absolute;top:-2px;right:-4px;border-radius:10px;min-width:17px;line-height:17px;font-size:11px;background:var(--action);color:#fff;text-align:center;padding:0 3px}
.ntband{font-weight:600;color:var(--ink)}
.ntfoot{margin:12px 0 0;padding-top:8px;border-top:1px solid var(--line);font-size:13px}.ntfoot a{display:inline-flex;gap:6px;align-items:center;color:var(--mut);min-height:36px}.ntfoot .ic{width:16px;height:16px}
.ntl{list-style:none;margin:0;padding:0;display:grid;gap:4px}
.ntl button{display:grid;grid-template-columns:auto 1fr;gap:2px 8px;text-align:left;width:100%;min-height:0;padding:7px 9px;background:none;border:1px solid transparent;border-radius:10px;align-items:center;white-space:normal}
.ntl button.unread{background:var(--card);border-color:var(--line)}
.ntl button .ic{width:18px;height:18px;grid-row:span 2;color:var(--sup)}
.ntl .ntlines{display:grid;gap:1px;margin-top:4px;overflow-wrap:anywhere}
.ntl .ntfollow{display:flex;justify-content:flex-end;padding:0 9px 4px}
.ntl .ntfollow button{display:inline-flex;width:auto;min-height:32px;padding:4px 10px;border-color:var(--line);border-radius:8px}
#insp .cvdock{background:var(--card)}
@media (pointer:coarse){
  /* Keep a visible shortcut to the long-press menu. Leave the body and
     attached cards at full width when the author row can hold the action. */
  .cvm .cvbar{display:flex;top:2px;right:2px;background:none;border:0;padding:0;box-shadow:none}
  .cvm .cvbar>:not([data-a=more]){display:none}
  .cvm .cvbar [data-a=more]{width:34px;min-height:34px;color:var(--mut)}
  .cvm:has(.cvbar) .cvh{padding-right:36px;min-height:30px;align-items:center;overflow-wrap:anywhere}
  .cvm.cont:has(.cvbar) .cvmb{margin-right:36px;min-height:34px}
  .cvr.add,.cvgt{opacity:1}
  .cvq{min-height:32px}
}
@media (max-width:700px){
  #vTalk.active{grid-template-columns:minmax(0,1fr)}
  #vTalk.open .tkside{display:none}#vTalk:not(.open) .tkmain{display:none}
  .tkmain>header .tkback{display:inline-flex;justify-content:center;min-height:38px;min-width:38px}
  .tkmain>header .tkadd{display:inline-flex;align-items:center;justify-content:center;min-width:44px;min-height:44px;padding:0}
  .tkmain{padding:10px 10px 0}
  .tkmain>header{top:-10px;margin-top:-10px;padding-block:6px;gap:4px 6px;flex-shrink:0}
  .tkmain>header>.ic,.tkmain>header>.sp{display:none}
  .tkmain>header h2{flex:1;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;white-space:normal;line-height:1.2;font-size:17px;overflow-wrap:anywhere}
  .tkmain>header:not(:has(.tkacts)) h2{white-space:normal;overflow-wrap:anywhere;line-height:1.15}
  .tkmain>header>.small{order:1;flex:0 0 100%;font-size:12px;line-height:1.25;overflow-wrap:anywhere}
  .tkmain>header .tkacts{gap:4px}
  .tkmain>header .tkacts button{min-height:38px}
  .tkmain:has(#tConv)>header{display:grid;grid-template-columns:auto minmax(0,1fr) auto;grid-template-rows:auto auto;row-gap:0}
  .tkmain:has(#tConv)>header :is(.tkback,.tkacts){grid-row:1/3}
  .tkmain:has(#tConv)>header .tkacts{grid-column:3}
  .tkmain:has(#tConv)>header>.small{grid-column:2;white-space:normal;overflow-wrap:anywhere}
  .tkmain:has(#tConv)>header>.small.tkspace{grid-column:1/-1;grid-row:3;max-height:3.75em;overflow:auto}
  .tkmain:has(#tConv)>header:has(.tkspace) h2{grid-row:1/3}
  .tkside .tch{min-height:42px}
  .tkside h4 .btn{min-width:36px;min-height:36px;justify-content:center}
  .tkcards a.grow{min-height:34px}
  .tkmain,.tkpanel,.cv,.cvbox,.cvf{grid-template-columns:minmax(0,1fr)}
  .cvmb{grid-template-columns:minmax(0,1fr)}
  .cvta textarea,.cvedit textarea,.cvpop input{min-width:0;font-size:16px}
  .cvac{max-width:calc(100% - 16px);max-height:min(200px,35dvh);overflow:auto}
  .cvac button{white-space:normal;overflow-wrap:anywhere}
  .cvemoji .emtabs button{flex:1;min-width:26px;min-height:34px;padding:0}
  .cvemoji .emname{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
  .cvpop .shlist.plist{min-height:54px}
  .cvpop .shlist .shopt .grow b{display:block;white-space:normal;overflow-wrap:anywhere;line-height:1.3}
  .cvcard .cvctitle{min-height:26px}
  .cvpop.cvshare .shhead,.cvpop.cvemoji .cvpopline{position:sticky;top:0;background:var(--card);z-index:1}
  .cvpop.cvshare{grid-template-rows:auto auto auto minmax(54px,1fr)}
  .pop.cvpop{grid-template-columns:minmax(0,1fr)}
  .cvpop .shtabs{justify-self:stretch}
  .cvpop .shtabs button{min-height:34px;flex:1 0 max-content;padding-inline:3px;font-size:clamp(12px,3.35vw,13px)}
  .cvjump{max-width:calc(100% - 16px)}
  .cvsend{min-height:38px}
  .cvf textarea{max-height:min(26dvh,calc(var(--safe-h,100dvh) * .28))}
  .tkmain .tkpanel>p{margin:0}
  #bTalk{margin-top:0}
  #bTalk>h3:first-child{margin:0}
  .tkmain .tkpanel label.check{min-height:36px}
  .tkmain .tkpanel .actions button,.cv .cvtb{min-height:34px}
  .tkmain>header .tkacts .lbl{display:none}.tkmain>header .tkacts button{min-width:36px}
  .cvm{grid-template-columns:32px minmax(0,1fr);padding:6px 4px 4px}
  .cvm>.av{width:30px;height:30px}
  /* One row on a phone (S48): + (photo, file, Delen…, @, Opmaak), Mededeling,
     the text, the mic and send. Opmaak puts the format row above it. */
  .cvbox{display:flex;flex-wrap:wrap;align-items:flex-end}
  .cvtools{flex:none;flex-wrap:nowrap;border-bottom:0;padding:0 0 4px 4px;align-self:flex-end}
  .cvtools>:not(.cvplus):not(.cvannb):not(.cvfmt){display:none}
  .cvtools .cvfmt{display:none}
  .cvtools.show{flex:0 0 100%;flex-wrap:wrap;border-bottom:1px solid var(--line);padding:3px 4px}
  .cvtools.show .cvfmt{display:inline-flex}
  .cvplus{display:inline-flex;min-width:38px;min-height:38px}
  .cvannb{margin-left:0;min-width:38px;min-height:38px}.cvannb>span{display:none}
  .cvta{flex:1 1 0;min-width:0}
  .cvta textarea::placeholder{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
  .cvtools .cvtb{min-width:30px;padding:0 4px}
  .cvcard{max-width:100%}
}
@media (pointer:coarse){.tkmain>header .tkadd{min-width:44px;min-height:44px}} /* COH-12: the same targets for a finger at any width */
`;

export function convCss() {
  if (document.getElementById('convCss')) return;
  document.head.append(Object.assign(document.createElement('style'), { id: 'convCss', textContent: CSS }));
}
