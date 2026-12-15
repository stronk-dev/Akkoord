// Styles for conversations and the Overleg area, injected once.

const CSS = `
.cv{display:grid;gap:8px;min-width:0}
.cvl{list-style:none;margin:0;padding:0;display:grid;gap:4px}
.cvm{display:grid;gap:3px;padding:6px 8px;border-radius:10px}
.cvm:hover{background:color-mix(in srgb,var(--card) 70%,transparent)}
.cvm.at{box-shadow:inset 3px 0 0 var(--acc)}
.cvm.flash{background:color-mix(in srgb,var(--acc) 18%,transparent)}
.cvm.del{opacity:.7}
.cvh{gap:6px;align-items:center;flex-wrap:wrap}
.cvband{font-size:11.5px;font-weight:600;padding:0 6px;border-radius:6px;background:var(--bg);border:1px solid var(--line);color:var(--mut)}
.cvm .tkbody{overflow-wrap:anywhere;line-height:1.45}
.cvm .tkbody a{color:var(--sup)}
.cvat{font-weight:600;color:var(--sup)}.cvat.me{background:color-mix(in srgb,var(--acc) 20%,transparent);border-radius:4px;padding:0 2px;color:inherit}
.cvq{display:block;text-align:left;border:0;border-left:3px solid var(--line);background:none;border-radius:0;padding:0 0 0 8px;min-height:0;font-size:12.5px;color:var(--mut);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:100%;cursor:pointer}
.cvq .ic{width:13px;height:13px;vertical-align:-2px}
.cva{gap:4px;flex-wrap:wrap;align-items:center}
.cvacts{display:inline-flex;gap:8px;align-items:center;margin-left:auto;opacity:.75}
.cvm:hover .cvacts,.cvm:focus-within .cvacts{opacity:1}
.cvacts .ic{width:16px;height:16px}
.cvr{min-height:0;height:26px;padding:0 7px;border-radius:13px;display:inline-flex;gap:4px;align-items:center;font-size:12px}
.cvr .ic{width:15px;height:15px}.cvr.on{border-color:var(--acc);color:var(--acc);background:color-mix(in srgb,var(--acc) 10%,var(--bg))}
.cvrp{display:inline-flex;gap:3px}
.cvf{display:grid;gap:6px;position:sticky;bottom:0;background:var(--bg);padding:6px 0}
.cvf textarea{width:100%;min-height:52px;resize:vertical}
.cvta{position:relative}
.cvac{position:absolute;bottom:100%;left:0;max-width:280px;display:grid;gap:2px}
.cvac button{display:flex;gap:6px;align-items:center;text-align:left;justify-content:flex-start}.cvac button.on{background:var(--card);outline:2px solid var(--acc)}
.cvctx{display:flex;flex-wrap:wrap;gap:6px;align-items:center}
.cvchip{display:inline-flex;gap:5px;align-items:center;font-size:12.5px;background:var(--card);border:1px solid var(--line);border-radius:14px;padding:2px 4px 2px 9px}
.cvchip .ic{width:14px;height:14px}
.cvpick{display:grid;gap:6px;border:1px solid var(--line);border-radius:10px;padding:8px;background:var(--card)}
.cvpick .plist{display:grid;gap:2px;max-height:240px;overflow:auto}
.cvpick .plist button{text-align:left;display:grid;justify-content:start;min-height:0;padding:5px 8px}
.cvcard{display:flex;gap:10px;align-items:center;border:1px solid var(--line);border-radius:12px;padding:8px 10px;background:var(--card);max-width:520px}
.cvcard>.ic{width:22px;height:22px;flex:none;color:var(--sup)}
.cvcard.gone{opacity:.65}
.cvcm{flex:1;display:grid;gap:4px;min-width:0}
.cvrsvp{gap:4px}.cvrsvp .on{border-color:var(--acc);background:color-mix(in srgb,var(--acc) 12%,var(--bg))}
.cvclosed{display:flex;gap:6px;align-items:center}
.lnk{border:0;background:none;padding:0;min-height:0;color:var(--sup);font-size:13px;cursor:pointer}
#vTalk{overflow:hidden;width:100%;}#vTalk.active{display:grid;grid-template-columns:minmax(200px,var(--tw,260px)) minmax(0,1fr)}
.tkside{border-right:1px solid var(--line);overflow:auto;padding:10px 8px 40px;display:grid;gap:4px;align-content:start;background:var(--card)}
.tkside h4{margin:12px 6px 2px;font-size:12px;text-transform:uppercase;letter-spacing:.04em;color:var(--mut);display:flex;align-items:center;gap:6px}
.tkside h4 .sp{flex:1}.tkside h4 button{min-height:0;padding:1px 6px}
.tkside .tch{display:flex;gap:6px;align-items:center;text-align:left;justify-content:flex-start;border:0;background:none;border-radius:8px;padding:6px 8px;min-height:0;width:100%;font-weight:500;color:inherit;text-decoration:none}
.tkside .tch .ic{width:16px;height:16px;flex:none;color:var(--mut)}
.tkside .tch.on{background:var(--bg);box-shadow:inset 0 0 0 1px var(--line);color:var(--acc)}
.tkside .tch.unread{font-weight:700}.tkside .tch .udot{position:static;margin-left:auto}
.tkside .tch .grow{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.tkmain{overflow:auto;padding:12px 18px 0;display:grid;align-content:start;gap:10px;min-width:0}
.tkmain>header{display:flex;gap:8px;align-items:center;flex-wrap:wrap}.tkmain>header h2{margin:0;font-size:20px}
.tkmain>header .sp{flex:1}.tkmain>header>.ic{width:20px;height:20px;color:var(--mut)}
.tkback{display:none}@media (max-width:700px){.tkback{display:inline-flex}}
.tkask{max-width:560px}.tkask .grow{flex:1;display:grid}
.tkpanel{max-width:820px;display:grid;gap:10px}
.tkpanel form{display:grid;gap:6px;max-width:520px}
.tkcards{list-style:none;margin:0;padding:0;display:grid;gap:6px}
.tkcards li{display:flex;gap:8px;align-items:center;flex-wrap:wrap;border:1px solid var(--line);border-radius:10px;padding:8px 10px;background:var(--card)}
.tkcards li .grow{flex:1;min-width:180px}
#noticeBtn{margin-left:auto}#noticeBtn:not([hidden])~#who{margin-left:0}#here:not([hidden])~#noticeBtn{margin-left:0}
#noticeBtn{position:relative;background:none;border:0;color:#f4ece4;min-height:0;padding:4px;margin-right:4px}
#noticeBtn .ic{width:22px;height:22px}
#noticeBtn .nb{position:absolute;top:-2px;right:-4px;border-radius:10px;min-width:17px;line-height:17px;font-size:11px;background:var(--acc);color:#fff;text-align:center;padding:0 3px}
.ntband{font-weight:600;color:var(--ink)}
.ntl{list-style:none;margin:0;padding:0;display:grid;gap:4px}
.ntl button{display:grid;grid-template-columns:auto 1fr;gap:2px 8px;text-align:left;width:100%;min-height:0;padding:7px 9px;background:none;border:1px solid transparent;border-radius:10px;align-items:center}
.ntl button.unread{background:var(--card);border-color:var(--line)}
.ntl button .ic{width:18px;height:18px;grid-row:span 2;color:var(--sup)}
@media (max-width:700px){#vTalk{grid-template-columns:1fr}#vTalk.open .tkside{display:none}#vTalk:not(.open) .tkmain{display:none}}
`;

export function convCss() {
  if (document.getElementById('convCss')) return;
  document.head.append(Object.assign(document.createElement('style'), { id: 'convCss', textContent: CSS }));
}
