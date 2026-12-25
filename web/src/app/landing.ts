// The landing page (docs/UX.md §3, DESIGN §6 Front door): what a signed-out
// visitor at `/` sees. One long page with a sticky bar (section chips and
// Inloggen, always in view). Follow a band through the week, then see
// rehearsal, takes and home practice. On phones more examples open on demand.
// Illustrations use fictional data and made-up syllables, without audio.
// Motion is decorative and respects prefers-reduced-motion.
//
// Server facts, from this server only, patched in after the first paint:
// the operator's name (GET /api/about), Band aanvragen only while requests
// are open (GET /api/band-requests/form) and the next public gigs (GET
// /api/uitagenda; no gigs, no block). No other request, nothing external.
import { $, esc } from './core.ts';
import { icon } from './icons.ts';
import { t, locale } from './i18n.ts';
import { languageSelect, chooseLanguage } from './language.ts';
import { linkify } from './about.ts';

export const REPO = 'https://github.com/stronk-dev/Akkoord';

// Line icons the app's set does not have (24x24, stroke = currentColor).
const EXTRA: Record<string, string> = {
  drum: '<ellipse cx="12" cy="8" rx="8" ry="3"/><path d="M4 8v8c0 1.7 3.6 3 8 3s8-1.3 8-3V8M4 4l7 4M20 4l-7 4"/>',
  guitar: '<path d="M14 10l6-6M18 2l4 4"/><path d="M13.5 10.5a4 4 0 00-5.4-.3L6 12a4.5 4.5 0 106 6l1.8-2.1a4 4 0 00-.3-5.4z"/><circle cx="10" cy="14" r="1.3"/>',
  bass: '<path d="M15 9l6-6"/><path d="M14 10c-1.5-1.5-4-1.2-5 .5l-.6 1C7.2 13.6 4 13 3.4 15.6c-.6 2.4 2.6 5.6 5 5 2.6-.6 2-3.8 4.1-5l1-.6c1.7-1 2-3.5.5-5z"/>',
  piano: '<rect x="3" y="5" width="18" height="14" rx="1.5"/><path d="M8 5v14M13 5v14M18 5v14"/><path d="M6.5 5v8h3V5M11.5 5v8h3V5" fill="currentColor" stroke="none"/>',
  coin: '<ellipse cx="12" cy="7" rx="7" ry="3"/><path d="M5 7v5c0 1.7 3.1 3 7 3s7-1.3 7-3V7M5 12v5c0 1.7 3.1 3 7 3s7-1.3 7-3v-5"/>',
  pin: '<path d="M12 21s-6-5.6-6-11a6 6 0 0112 0c0 5.4-6 11-6 11z"/><circle cx="12" cy="10" r="2.2"/>',
  board: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M7 8h4v4H7zM14 8h3M14 11h3M7 15h10"/>',
  plaza: '<path d="M3 20h18M5 20V10l7-5 7 5v10"/><path d="M10 20v-5h4v5"/>',
  off: '<circle cx="12" cy="12" r="9"/><path d="M5.6 5.6l12.8 12.8"/>',
  server: '<rect x="4" y="4" width="16" height="7" rx="2"/><rect x="4" y="13" width="16" height="7" rx="2"/><path d="M8 7.5h.01M8 16.5h.01"/>',
  code: '<path d="M8 7l-5 5 5 5M16 7l5 5-5 5M14 4l-4 16"/>',
  shield: '<path d="M12 3l8 3v6c0 4.5-3.4 8-8 9-4.6-1-8-4.5-8-9V6z"/><path d="M8.5 12l2.5 2.5 4.5-5"/>',
  phone: '<rect x="7" y="2.5" width="10" height="19" rx="2.5"/><path d="M11 18.5h2"/>',
  ticket: '<path d="M3 8a2 2 0 002-2h14a2 2 0 002 2v2a2 2 0 000 4v2a2 2 0 00-2 2H5a2 2 0 00-2-2v-2a2 2 0 000-4z"/><path d="M14 6v12" stroke-dasharray="2 2"/>',
  book: '<path d="M4 5a2 2 0 012-2h13v16H6a2 2 0 00-2 2z"/><path d="M4 19a2 2 0 012-2h13"/>',
  cup: '<path d="M4 8h13v5a6 6 0 01-6 6h-1a6 6 0 01-6-6z"/><path d="M17 10h1.5a2.5 2.5 0 010 5H17M8 3v2M12 3v2"/>',
  crew: '<path d="M4 20l4-9h8l4 9"/><path d="M9 11V7a3 3 0 016 0v4"/>',
  tap: '<path d="M9 11V5a1.8 1.8 0 013.6 0v5l4.4.9a2 2 0 011.6 2.3L18 18a3 3 0 01-3 2.5h-3.5a3 3 0 01-2.4-1.2L5.5 15a1.6 1.6 0 012.4-2.1z"/>',
  wifioff: '<path d="M2.5 9a14 14 0 015-3M12 5a14 14 0 019.5 4M5.5 12.5a9.5 9.5 0 014-2.3M15 10.5a9.5 9.5 0 013.5 2M8.7 16a5 5 0 016.6 0M3 3l18 18"/><circle cx="12" cy="19.5" r="1"/>',
  arrow: '<path d="M5 12h14M13 6l6 6-6 6"/>',
};
const I = (n: string) => EXTRA[n] ? `<svg class="ic" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${EXTRA[n]}</svg>` : icon(n);

const CSS = `
body.landing{grid-template-columns:minmax(0,1fr)!important}
body.landing nav.rail,body.landing header.top{display:none}
#vLanding{overflow:auto;width:100%;height:100%;display:none}
#vLanding.active{display:block}
@media (prefers-reduced-motion:no-preference){#vLanding{scroll-behavior:smooth}}
.lnd{--at:var(--accent-text);--ok:light-dark(#2f9e44,#5cc46f);--may:light-dark(#b08600,#e0b840);--prac:light-dark(#2f6fd0,#6ea0ff);--take:light-dark(#7b4bb5,#b893e6);--paper:light-dark(#fff,#1c1a18)}
.lnd h1,.lnd h2,.lnd h3,.lnd h4,.lnd p{margin:0}
.lnd h1,.lnd h2,.lnd h3,.lnd h4{font-family:Archivo,Inter,sans-serif;letter-spacing:-.01em}
.lnd a{color:inherit}
.lnd .ic{width:18px;height:18px;flex:none;vertical-align:-3px}
.lnd .wrap{max-width:1120px;margin:0 auto;padding:0 32px}
.lnd .btn{display:inline-flex;align-items:center;justify-content:center;gap:8px;min-height:48px;padding:0 18px;border-radius:12px;border:1px solid var(--line);background:var(--card);font:650 15.5px Inter,system-ui,sans-serif;text-decoration:none;color:var(--ink);cursor:pointer}
.lnd .btn.pri{background:var(--action);border-color:var(--action);color:#fff}
.lnd .btn.sm{min-height:44px;padding:0 13px;font-size:14px;border-radius:10px}
.lnd .mut{color:var(--mut)}
.lnd .eyebrow{font:700 12.5px Inter,sans-serif;letter-spacing:.06em;text-transform:uppercase;color:var(--at);display:flex;gap:8px;align-items:center}
.lnd .eyebrow .rl{display:inline-grid;place-items:center;width:22px;height:22px;border:2px solid currentColor;border-radius:4px;font:800 13px Archivo,sans-serif}
.lnd section.s{padding:72px 0;border-top:1px solid var(--line);scroll-margin-top:62px}
.lnd section.s>.wrap>h2{font-size:38px;line-height:1.1;margin:10px 0;max-width:22em}
.lnd .lead{font-size:18px;color:var(--mut);max-width:40em}
/* the bar */
.lnd .bar{position:sticky;top:0;z-index:5;background:color-mix(in srgb,var(--bg) 92%,transparent);backdrop-filter:blur(6px);-webkit-backdrop-filter:blur(6px);border-bottom:1px solid var(--line)}
.lnd .bar .row{display:flex;align-items:center;gap:14px;height:60px}
.lnd .logo{display:flex;align-items:center;gap:8px;font:800 21px Archivo,sans-serif;color:var(--ink);text-decoration:none;flex:none}
.lnd .logo img{width:32px;height:32px}
.lnd .bar .wrap{max-width:1320px}
.lnd .chips{display:flex;flex-wrap:nowrap;gap:2px;flex:1;justify-content:center;min-width:0;overflow-x:auto;scrollbar-width:none}
.lnd .bar .row .sp{flex:0 0 0}
.lnd .chips a{flex:none;padding:7px 10px;border-radius:999px;font-size:14px;font-weight:600;color:var(--mut);text-decoration:none;white-space:nowrap}
.lnd .chips a.on{color:var(--ink);background:var(--card);box-shadow:0 0 0 1px var(--line)}
.lnd .bar .btn{flex:none}
/* hero */
.lnd .hero{padding:64px 0 56px}
.lnd .hero .g{display:grid;grid-template-columns:minmax(0,1.05fr) minmax(0,1fr);gap:48px;align-items:center}
.lnd .hero h1{font-size:clamp(34px,4.4vw,56px);line-height:1.04}
.lnd .hero h1 em{font-style:normal;color:var(--at)}
.lnd .hero .lead{margin-top:18px}
.lnd .doors{display:flex;flex-wrap:wrap;gap:10px;margin-top:26px}
.lnd .hint{display:flex;gap:8px;align-items:flex-start;margin-top:16px;font-size:14px;color:var(--mut);max-width:34em}
.lnd .hint .ic{color:var(--at);margin-top:1px}
.lnd .pic{position:relative;min-height:380px}
.lndSheet{position:absolute;left:6%;top:0;width:78%;background:var(--paper);border:1px solid var(--line);border-radius:14px;box-shadow:0 18px 50px #0002;padding:20px 22px;font:14px/1.35 ui-monospace,Menlo,Consolas,monospace;color:var(--ink);transform:rotate(1.6deg)}
.lndSheet b{display:block;font:800 21px/1.2 Archivo,sans-serif}
.lndSheet small{display:block;font:13px Inter,sans-serif;color:var(--mut);margin-bottom:10px}
.lndSheet .sx{font:700 12.5px Inter,sans-serif;color:var(--mut);margin:9px 0 2px}
.lnd .c{color:var(--at);font-weight:700;white-space:pre}
.lnd .l{white-space:pre}
.lnd .float{position:absolute;background:var(--bg);border:1px solid var(--line);border-radius:12px;box-shadow:0 10px 30px #0002;padding:10px 12px;font-size:13.5px;display:grid;gap:4px}
.lnd .float.ag{right:0;top:58%;width:240px;transform:rotate(-1.5deg)}
.lnd .float.sc{left:0;bottom:0;width:250px;transform:rotate(1deg)}
.lnd .float .k{display:flex;gap:6px;align-items:center;font-weight:700}
.lnd .float .k .ic{color:var(--at)}
.lnd .yn{display:flex;gap:6px;margin-top:4px}
.lnd .yn span{flex:1 0 auto;text-align:center;border:1px solid var(--line);border-radius:8px;padding:4px 0;font-weight:650;font-size:13px;white-space:nowrap}
.lnd .yn span.on{background:var(--ok-fill);border-color:var(--ok-fill);color:#fff}
/* two sides */
.lnd .sides{display:grid;grid-template-columns:minmax(0,1fr) 64px minmax(0,1fr);margin-top:34px;align-items:stretch}
.lnd .side{border:1px solid var(--line);border-radius:18px;padding:24px;background:var(--card);display:grid;gap:12px;align-content:start}
.lnd .side h3{font-size:22px;display:flex;gap:10px;align-items:center;flex-wrap:wrap}
.lnd .side h3 .ic{width:22px;height:22px;color:var(--at)}
.lnd .tag{font:700 12px Inter,sans-serif;border:1px solid var(--line);border-radius:999px;padding:2px 9px;color:var(--mut);background:var(--bg);margin-left:auto}
.lnd .side ul,.lnd .self ul{list-style:none;padding:0;margin:0;display:grid;gap:8px}
.lnd .side li,.lnd .self li{display:flex;gap:10px;align-items:flex-start}
.lnd .side li .ic,.lnd .self li .ic{color:var(--at);margin-top:2px}
.lnd .side li b,.lnd .self li b{display:block}
.lnd .side li span,.lnd .self li span{color:var(--mut);font-size:14px}
.lnd .side .foot{font-size:14px;color:var(--mut);border-top:1px dashed var(--line);padding-top:10px}
.lnd .bridge{display:grid;place-items:center;position:relative}
.lnd .bridge::before{content:"";position:absolute;left:0;right:0;top:50%;border-top:2px dashed var(--line)}
.lnd .bridge span{position:relative;background:var(--bg);border:1px solid var(--line);border-radius:999px;width:44px;height:44px;display:grid;place-items:center;color:var(--at)}
.lnd .bridgeNote{text-align:center;color:var(--mut);font-size:14.5px;margin:16px auto 0!important;max-width:40em}
/* the week */
.lnd .staff{margin:32px 0 8px}
.lnd .staff svg{width:100%;height:auto;display:block;overflow:visible}
.lnd .steps{display:grid;gap:18px;margin-top:22px}
.lnd .step{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1.1fr);gap:32px;align-items:center;padding:22px;border:1px solid var(--line);border-radius:18px;background:var(--bg)}
.lnd .step:nth-child(even) .txt{order:2}
.lnd .step h3{font-size:24px;margin:8px 0}
.lnd .step p{color:var(--mut)}
.lnd .who{display:flex;gap:6px;flex-wrap:wrap;margin-top:10px}
.lnd .who span{font-size:12.5px;font-weight:650;border:1px solid var(--line);border-radius:999px;padding:2px 9px;display:inline-flex;gap:5px;align-items:center}
.lnd .who .ic{width:14px;height:14px;color:var(--at)}
.lnd .how{display:inline-flex;gap:6px;align-items:center;margin:10px 10px 0 0;font-size:13.5px;font-weight:650;color:var(--at)!important;text-decoration:none;border-bottom:1px dashed currentColor;padding-bottom:1px}
.lnd .how .ic{width:15px;height:15px}
.lnd .ill{background:var(--card);border:1px solid var(--line);border-radius:14px;padding:16px;min-height:150px;display:grid;gap:10px;align-content:center;min-width:0}
.lnd .cap2{font-size:12px;color:var(--mut);display:flex;justify-content:space-between;gap:8px}
.lnd .cap2 b{color:var(--ink);font-family:Archivo,sans-serif;font-size:13.5px}
.lnd .vote{display:flex;height:14px;border-radius:7px;overflow:hidden;background:var(--line)}
.lnd .vote i{display:block}
.lnd .faces{display:flex;gap:6px;align-items:center;font-size:13px;flex-wrap:wrap}
.lnd .face{width:28px;height:28px;border-radius:50%;display:grid;place-items:center;font-weight:700;font-size:12px;color:#fff;flex:none}
.lnd .listen{display:flex;gap:8px;align-items:center;font-size:13.5px;background:var(--bg);border:1px solid var(--line);border-radius:10px;padding:8px 10px}
.lnd .wave{flex:1;height:24px;display:flex;align-items:center;gap:2px;min-width:0}
.lnd .wave u{flex:1;border-radius:2px;background:var(--at);opacity:.55;text-decoration:none}
.lnd .mini2{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:14px;align-items:center}
.lnd .msheet{font:13px/1.35 ui-monospace,Menlo,monospace;background:var(--bg);border:1px solid var(--line);border-radius:10px;padding:10px 12px;min-width:0;overflow:hidden}
.lnd .bars{display:block;height:9px;border-radius:5px;background:var(--mut);opacity:.35;margin:5px 0 7px}
.lnd .chipk{display:inline-flex;gap:6px;align-items:center;font-size:12.5px;font-weight:700;border:1px solid var(--line);border-radius:999px;padding:3px 10px;background:var(--bg)}
.lnd .chipk .ic{width:14px;height:14px}
.lnd .mix{display:grid;grid-template-columns:repeat(4,1fr);gap:10px;align-items:start}
.lnd .fad{display:grid;gap:6px;justify-items:center;font-size:12px;font-weight:650}
.lnd .fad .tr{width:8px;height:96px;border-radius:4px;background:var(--line);position:relative}
.lnd .fad .tr i{position:absolute;left:-9px;width:26px;height:12px;border-radius:4px;background:var(--ink);box-shadow:0 2px 4px #0003}
.lnd .fad.off{color:var(--mut)}.lnd .fad.off .tr i{background:var(--mut)}
.lnd .fad em{font-style:normal;font-size:11px;color:var(--mut)}
.lnd .maat{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));border-left:2px solid var(--ink);border-right:4px double var(--ink)}
.lnd .maat>div{border-right:1px solid var(--ink);padding:6px 6px 8px;display:grid;gap:6px;position:relative;min-width:0}
.lnd .maat>div:last-child{border-right:0}
.lnd .maat .d{font-size:11.5px;font-weight:700}
.lnd .maat .k{font-size:11px;color:var(--mut);overflow:hidden;text-overflow:ellipsis}
.lnd .dots{display:flex;gap:3px;flex-wrap:wrap}
.lnd .dots i{width:9px;height:9px;border-radius:50%;background:var(--ok)}
.lnd .dots i.n{background:transparent;border:2px solid var(--acc)}
.lnd .dots i.m{background:var(--may)}
.lnd .dots i.o{background:transparent;border:1.5px dashed var(--mut)}
.lnd .maat .now{position:absolute;inset:0;border-radius:4px;box-shadow:inset 0 0 0 2px var(--at)}
.lnd .sub{display:flex;gap:8px;align-items:center;font-size:13px;background:var(--bg);border:1px solid var(--line);border-radius:10px;padding:8px 10px;flex-wrap:wrap}
.lnd .sub .ic{color:var(--at)}
.lnd .takes,.lnd .rec{display:flex;gap:3px;height:54px;align-items:center}
.lnd .takes .seg,.lnd .rec .seg{flex:var(--f);display:flex;gap:1px;align-items:center;height:100%;border-radius:6px;padding:0 3px;background:color-mix(in srgb,var(--c) 14%,transparent);min-width:0}
.lnd .takes .seg u,.lnd .rec .seg u{flex:1;background:var(--c);border-radius:1px;text-decoration:none;opacity:.8}
.lnd .rec .seg.skip u{background:var(--mut);opacity:.25}
.lnd .tlab{display:flex;gap:3px;font-size:11px;font-weight:650;color:var(--mut)}
.lnd .tlab span{flex:var(--f);overflow:hidden;white-space:nowrap;text-overflow:ellipsis;padding:0 3px;min-width:0}
.lnd .screens{display:flex;gap:8px;align-items:center;justify-content:center;flex-wrap:wrap}
.lnd .scr{width:46px;height:62px;border:1.5px solid var(--ink);border-radius:6px;padding:5px;display:grid;gap:3px;align-content:start;background:var(--bg)}
.lnd .scr i{height:3px;border-radius:2px;background:var(--mut);opacity:.5}
.lnd .scr i.c{background:var(--at);opacity:1;width:60%}
.lnd .scr.lead{border-color:var(--at);box-shadow:0 0 0 2px color-mix(in srgb,var(--at) 30%,transparent)}
.lnd .tmap{display:flex;gap:3px;align-items:flex-end;height:70px;border-bottom:2px solid var(--ink)}
.lnd .tmap i{flex:var(--f);height:var(--h);border-radius:4px 4px 0 0;background:color-mix(in srgb,var(--at) 70%,transparent)}
.lnd .tmap i.p{background:transparent;border:1.5px dashed var(--mut);border-bottom:0}
.lnd .dbk{display:flex;justify-content:space-between;font-size:11.5px;gap:4px}
.lnd .dbk span{display:grid;justify-items:center;gap:2px;min-width:0;text-align:center}
.lnd .dbk b{display:inline-grid;place-items:center;width:20px;height:20px;border:2px solid var(--ink);border-radius:3px;font:800 12px Archivo,sans-serif}
.lnd .dbk span.on b{border-color:var(--at);color:var(--at)}
.lnd .pot{display:grid;gap:8px}
.lnd .potr{display:grid;grid-template-columns:56px minmax(0,1fr) auto;gap:8px;align-items:center;font-size:13px}
.lnd .potr .tk{height:8px;background:var(--line);border-radius:4px;position:relative}
.lnd .potr .tk::after{content:"";position:absolute;left:50%;top:-4px;bottom:-4px;border-left:1.5px solid var(--ink)}
.lnd .potr .tk i{position:absolute;top:0;bottom:0;border-radius:4px}
.lnd .potr em{font-style:normal;text-align:right;font-variant-numeric:tabular-nums;font-weight:650}
.lnd .loop{margin-top:22px!important;display:flex;gap:10px;align-items:center;justify-content:center;color:var(--mut);font-size:14.5px;text-align:center}
.lnd .loop .ic{color:var(--at)}
/* what Akkoord does: still examples, one flip per card */
.lnd .sample{display:grid;gap:4px;line-height:1.55;font:15px/1.55 ui-monospace,Menlo,Consolas,monospace}
.lnd .sample b{color:var(--at);white-space:pre}
.lnd .sample i{height:.75em;margin:.4em 0;border-radius:4px;background:var(--line);width:80%}
.lnd .sample i:last-child{width:55%}
.lnd .sample span{overflow-wrap:anywhere;min-height:1.55em}
.lnd .examples>summary{cursor:pointer;padding:14px 0;margin-top:16px;font-weight:700;color:var(--at)}
.lnd .dgrid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:16px;margin-top:30px}
.lnd .dm{border:1px solid var(--line);border-radius:18px;background:var(--card);padding:20px;display:grid;gap:12px;align-content:start;scroll-margin-top:80px;min-width:0}
.lnd .dm.wide{grid-column:1/-1}
.lnd .dm.flash{box-shadow:0 0 0 3px var(--at)}
.lnd .dm h3{font-size:21px;display:flex;gap:10px;align-items:center;flex-wrap:wrap}
.lnd .dm h3 .ic{color:var(--at);width:22px;height:22px}
.lnd .dm h3 .ht{flex:1 1 220px;min-width:0}
.lnd .dm>p{color:var(--mut);font-size:15px;max-width:44em}
.lnd .stage2{background:var(--bg);border:1px solid var(--line);border-radius:14px;padding:14px;display:grid;gap:10px;min-width:0;overflow:hidden}
.lnd .dm .s2{display:none!important}
.lnd .dm.alt .s1{display:none!important}
.lnd .dm.alt .s2{display:revert!important}
.lnd .dm.alt .s2.fx{display:flex!important}.lnd .dm.alt .s2.gx{display:grid!important}
.lnd .demoSwitch{justify-self:start;display:inline-flex;align-items:center;gap:8px;min-height:44px;background:var(--bg);border:1px solid var(--line);border-radius:10px;color:var(--at);padding:8px 14px;font:600 14px/1.3 Inter,sans-serif;cursor:pointer}
.lnd .demoSwitch:hover{border-color:currentColor}
.lnd .demoSwitch:focus-visible{outline:3px solid var(--at);outline-offset:3px}
.lnd .lanes{display:grid;gap:6px;position:relative}
.lnd .lane{display:grid;grid-template-columns:76px minmax(0,1fr) 92px;gap:10px;align-items:center}
.lnd .lane b{font-size:13px}
.lnd .lane .wv{height:30px;display:flex;align-items:center;gap:1.5px;min-width:0}
.lnd .lane .wv u{flex:1;border-radius:1px;background:var(--lc);text-decoration:none}
.lnd .lane.klik .wv u{background:transparent}
.lnd .lane.klik .wv u.t{background:var(--ink);opacity:.55}
.lnd .lane.klik .wv u.a{background:var(--at);opacity:1}
.lnd .lane .lvl{height:6px;border-radius:3px;background:var(--line);position:relative;overflow:hidden}
.lnd .lane .lvl i{position:absolute;left:0;top:0;bottom:0;background:var(--at);border-radius:3px}
.lnd .lane.quiet .wv{opacity:.14}
.lnd .lane.quiet b{color:var(--mut);text-decoration:line-through}
.lnd .dm.alt .lane.quiet .wv{opacity:1}.lnd .dm.alt .lane.quiet b{color:var(--ink);text-decoration:none}.lnd .dm.alt .lane.quiet .lvl i{width:100%!important}
.lnd .lanes .ph2{position:absolute;top:0;bottom:0;width:2px;background:var(--at);left:86px;opacity:0;pointer-events:none}
.lnd .together{display:flex;gap:18px;align-items:flex-end;justify-content:center;flex-wrap:wrap}
.lnd .dev{display:grid;gap:6px;justify-items:center}
.lnd .dev>span{font-size:12px;font-weight:650;color:var(--mut);display:flex;gap:5px;align-items:center}
.lnd .dev>span .ic{width:14px;height:14px;color:var(--at)}
.lnd .ph3{width:150px;height:250px;border:2px solid var(--ink);border-radius:22px;padding:16px 9px 12px;background:var(--bg);position:relative;overflow:hidden}
.lnd .ph3::before{content:"";position:absolute;top:6px;left:50%;width:34px;height:4px;margin-left:-17px;border-radius:2px;background:var(--line)}
.lnd .ph3.lead{border-color:var(--at)}
.lnd .tab3{width:330px;height:220px;border:2px solid var(--ink);border-radius:16px;padding:12px;background:var(--bg);display:grid;grid-template-columns:1fr 1fr;gap:10px;overflow:hidden}
.lnd .chunk{font:11.5px/1.35 ui-monospace,Menlo,monospace;display:grid;gap:2px;align-content:start}
.lnd .chunk .sh{font:800 12.5px Archivo,sans-serif;margin-bottom:3px;display:flex;justify-content:space-between;gap:4px}
.lnd .chunk .sh small{font:600 10px Inter,sans-serif;color:var(--mut)}
.lnd .chunk .bar{height:6px;border-radius:3px;background:var(--mut);opacity:.3;margin:2px 0 5px}
.lnd .chunk.next :is(.c,.sh){color:var(--mut)}.lnd .chunk.next .bar{opacity:.15}
.lnd .pager{display:flex;gap:4px;justify-content:center;margin-top:2px}
.lnd .pager i{width:6px;height:6px;border-radius:50%;background:var(--line)}
.lnd .pager i.on{background:var(--at)}
.lnd .gripdemo{display:grid;grid-template-columns:auto minmax(0,1fr);gap:18px;align-items:center}
.lnd .gripdemo svg{width:150px;height:auto;display:block}
.lnd .gripdemo .say{display:grid;gap:4px;font-size:14px}
.lnd .gripdemo .say b{font:800 26px Archivo,sans-serif}
.lnd .gripdemo .say span{color:var(--mut);font-size:13px}
.lnd .tapline{font:15px/1.4 ui-monospace,Menlo,monospace;white-space:pre;color:var(--at);font-weight:700;overflow:hidden}
.lnd .tapline .bl{color:var(--ink)}
.lnd .taps{position:relative;height:22px;margin:0 6px}
.lnd .taps span{position:absolute;top:0;color:var(--at)}
.lnd .note{font-size:12.5px;color:var(--mut);display:flex;gap:6px;align-items:flex-start}
.lnd .note .ic{width:14px;height:14px;margin-top:2px}
.lnd .strip{display:flex;gap:2px;height:38px;position:relative}
.lnd .strip span:not(.ph4){flex:var(--b);border-radius:5px;background:color-mix(in srgb,var(--c) 22%,var(--bg));font-size:11px;font-weight:700;padding:0 4px;overflow:hidden;white-space:nowrap;text-overflow:ellipsis;min-width:0;display:flex;align-items:center}
.lnd .strip span.on{background:color-mix(in srgb,var(--c) 75%,var(--ink));color:var(--paper)}
.lnd .strip .ph4{position:absolute;top:-4px;bottom:-4px;width:2px;background:var(--ink);pointer-events:none}
.lnd .times{display:flex;gap:2px;font-size:10.5px;color:var(--mut);font-variant-numeric:tabular-nums}
.lnd .times span{flex:var(--b);min-width:0;overflow:hidden}
.lnd .sheetwin{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:12px}
.lnd .sheetwin .sec{font:12.5px/1.35 ui-monospace,Menlo,monospace;border:1px solid var(--line);border-radius:10px;padding:10px 12px;display:grid;gap:2px;align-content:start;min-width:0;overflow:hidden}
.lnd .sheetwin .sec.on{border-color:var(--at);box-shadow:0 0 0 1px var(--at) inset}
.lnd .sheetwin .hd2{font:700 12px Inter,sans-serif;display:flex;justify-content:space-between;gap:8px;margin-bottom:4px;flex-wrap:wrap}
.lnd .sheetwin .hd2 code{font:600 11.5px ui-monospace,Menlo,monospace;color:var(--mut)}
.lnd .sheetwin .bar{height:7px;border-radius:4px;background:var(--mut);opacity:.3;margin:2px 0 6px}
.lnd .sheetwin .bar.inst{opacity:0}
.lnd .tabtxt{font:13px/1.25 ui-monospace,Menlo,monospace;white-space:pre;overflow:hidden;margin:0}
.lnd .tabsvg svg{width:100%;height:auto;display:block;max-width:520px}
.lnd .pen{position:relative;padding:16px 18px}
.lnd .pen svg.ink{position:absolute;inset:0;width:100%;height:100%;pointer-events:none;overflow:visible}
.lnd .pen .stroke{fill:none;stroke-linecap:round;stroke-linejoin:round}
.lnd .pen .stroke.me{stroke:var(--sup)}.lnd .pen .stroke.band{stroke:var(--at)}
.lnd .legend{display:flex;gap:14px;font-size:12px;color:var(--mut);flex-wrap:wrap}
.lnd .legend i{display:inline-block;width:14px;height:3px;border-radius:2px;margin-right:6px;vertical-align:middle}
.lnd .setl{display:grid;gap:4px}
.lnd .setl div{display:flex;gap:8px;align-items:center;font-size:13.5px;border-bottom:1px solid var(--line);padding:5px 0}
.lnd .setl div:last-child{border-bottom:0}
.lnd .setl div .ic{color:var(--ok);width:15px;height:15px}
.lnd .setl em{font-style:normal;color:var(--mut);font-size:12px;margin-left:auto;font-variant-numeric:tabular-nums}
.lnd .setl .rec2{color:var(--mut)}.lnd .setl .rec2 .ic{opacity:.45}
.lnd .offbar{display:flex;gap:8px;align-items:center;font-size:13px;font-weight:650;border-radius:10px;padding:7px 10px;background:color-mix(in srgb,var(--may) 18%,var(--bg));border:1px solid var(--may)}
.lnd .offbar .ic{width:15px;height:15px}
.lnd .hd{font:700 12.5px Inter,sans-serif;color:var(--mut);display:flex;gap:6px;align-items:center}
.lnd .more{display:grid;grid-template-columns:repeat(5,minmax(0,1fr));gap:12px;margin-top:18px}
.lnd .more>div{border:1px dashed var(--line);border-radius:14px;padding:14px;display:grid;gap:6px;align-content:start}
.lnd .more .ic{color:var(--at);width:20px;height:20px}
.lnd .more b{font-size:14.5px}
.lnd .more span{font-size:13px;color:var(--mut)}
/* roles */
.lnd .rgrp{margin-top:30px}
.lnd .rgrp h3{font:700 15px Inter,sans-serif;text-transform:uppercase;letter-spacing:.05em;color:var(--mut);margin-bottom:10px}
.lnd .roles{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:12px}
.lnd #lndOrgRole{display:contents}
.lnd .role{border:1px solid var(--line);border-radius:16px;padding:16px;background:var(--card);display:grid;gap:8px;align-content:start;min-width:0}
.lnd .role h4{font:750 17px Archivo,sans-serif;display:flex;gap:8px;align-items:center}
.lnd .role h4 .ic{color:var(--at)}
.lnd .role p{font-size:14px;color:var(--mut)}
.lnd .role .door{font-size:13px;font-weight:650;display:flex;gap:6px;align-items:center;color:var(--at);text-decoration:none}
.lnd .role .door .ic{width:15px;height:15px}
/* scene */
.lnd .scene{display:grid;grid-template-columns:repeat(6,minmax(0,1fr));gap:14px;margin-top:30px}
.lnd .sc{border:1px solid var(--line);border-radius:18px;padding:20px;background:var(--card);display:grid;gap:10px;align-content:start;grid-column:span 2;min-width:0}
.lnd .sc.w3{grid-column:span 3}
.lnd .sc h3{font-size:20px;display:flex;gap:10px;align-items:center}
.lnd .sc h3 .ic{color:var(--at);width:22px;height:22px}
.lnd .sc p{color:var(--mut);font-size:14.5px}
.lnd .week{display:grid;grid-template-columns:repeat(7,minmax(0,1fr));border-left:2px solid var(--ink);border-right:2px solid var(--ink);margin-top:4px}
.lnd .week>div{border-right:1px solid var(--line);padding:4px 3px;display:grid;gap:3px;justify-items:center;font-size:11px;font-weight:650;min-height:72px;align-content:start;min-width:0}
.lnd .week>div:last-child{border-right:0}
.lnd .week .ev{width:100%;border-radius:5px;padding:2px 3px;font-size:10.5px;font-weight:650;text-align:center;color:#fff;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.lnd .week .ev.jam{background:var(--sup)}.lnd .week .ev.gig{background:var(--at)}
.lnd .week .ev.me{box-shadow:0 0 0 2px var(--ink)}
.lnd .pk,.lnd .thr{display:grid;gap:8px}
.lnd .pin{background:var(--bg);border:1px solid var(--line);border-radius:10px;padding:9px 11px;font-size:13.5px;display:grid;gap:2px}
.lnd .pin .t{font-size:11.5px;font-weight:750;text-transform:uppercase;letter-spacing:.04em}
.lnd .pin .t.g{color:var(--at)}.lnd .pin .t.b{color:var(--sup)}
.lnd .inv{display:flex;gap:10px;align-items:center;background:var(--bg);border:1px solid var(--line);border-radius:12px;padding:10px 12px;font-size:13.5px}
.lnd .inv .kan{margin-left:auto;background:var(--ok-fill);color:#fff;border-radius:8px;padding:5px 12px;font-weight:700}
.lnd .thr div{display:flex;gap:8px;align-items:center;background:var(--bg);border:1px solid var(--line);border-radius:10px;padding:8px 10px;font-size:13.5px}
.lnd .thr div span{margin-left:auto;font-size:12px;color:var(--mut)}
.lnd .both{display:flex;align-items:center;gap:8px;justify-content:center;padding:6px 0}
.lnd .both .ln{flex:1;max-width:70px;border-top:2px dashed var(--line)}
.lnd .both .ck{width:30px;height:30px;border-radius:50%;border:2px solid var(--ok);display:grid;place-items:center;color:var(--ok)}
.lnd .not{margin-top:16px;border:1px dashed var(--line);border-radius:16px;padding:18px 20px;display:grid;grid-template-columns:auto minmax(0,1fr);gap:6px 18px;align-items:start}
.lnd .not h3{font-size:17px}
.lnd .not ul{list-style:none;padding:0;margin:0;display:grid;grid-template-columns:1fr 1fr;gap:6px 18px}
.lnd .not li{display:flex;gap:8px;font-size:14.5px}
.lnd .not li .ic{color:var(--mut);margin-top:1px}
.lnd .pub{margin-top:16px!important;display:flex;flex-wrap:wrap;gap:10px;align-items:center;color:var(--mut);font-size:14.5px}
.lnd .gigs{margin-top:16px;border:1px solid var(--line);border-radius:16px;padding:18px 20px;background:var(--bg);display:grid;gap:10px}
.lnd .gigs h3{font-size:17px;display:flex;gap:8px;align-items:center}
.lnd .gigs h3 .ic{color:var(--at)}
.lnd .gigs ul{list-style:none;padding:0;margin:0;display:grid;grid-template-columns:repeat(auto-fill,minmax(220px,1fr));gap:8px}
.lnd .gigs li{border:1px solid var(--line);border-radius:12px;padding:10px 12px;display:grid;gap:2px;font-size:14px;background:var(--card);min-width:0}
.lnd .gigs li b{overflow-wrap:anywhere}
.lnd .gigs li .k{font:750 11.5px Inter,sans-serif;text-transform:uppercase;letter-spacing:.04em;color:var(--at)}
/* erbij komen */
.lnd .chain{display:flex;align-items:center;gap:10px;margin:22px 0 6px;flex-wrap:wrap}
.lnd .chain .face{width:36px;height:36px;font-size:14px}
.lnd .chain .ar{color:var(--mut)}
.lnd .chain small{color:var(--mut);font-size:13.5px}
.lnd .doorsG{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:12px;margin-top:22px}
.lnd .doorsG.four{grid-template-columns:repeat(4,minmax(0,1fr))}
.lnd .drgrp{margin-top:26px}
.lnd .drgrp .lead{margin-top:6px}
.lnd .drh{font-size:15px;color:var(--mut)}
@media(max-width:1080px){.lnd .doorsG.four{grid-template-columns:repeat(2,minmax(0,1fr))}}
.lnd .dr{border:1px solid var(--line);border-radius:16px;padding:18px;display:grid;gap:8px;align-content:start;background:var(--bg);min-width:0}
.lnd .dr.first{border-color:var(--at);box-shadow:0 0 0 1px var(--at) inset}
.lnd .dr h3{font-size:18px;display:flex;gap:10px;align-items:center}
.lnd .dr h3 .n{display:inline-grid;place-items:center;width:26px;height:26px;border-radius:50%;background:var(--card);border:1px solid var(--line);font:800 13px Archivo,sans-serif;flex:none}
.lnd .dr p{color:var(--mut);font-size:14.5px}
.lnd .dr .house{display:block;margin-top:6px;color:var(--ink);font-weight:600}
.lnd .dr .acts{display:flex;gap:8px;flex-wrap:wrap;margin-top:4px}
.lnd .small2{margin-top:18px!important;font-size:14px;color:var(--mut);display:flex;gap:8px;align-items:flex-start;max-width:60em}
.lnd .small2 .ic{margin-top:1px;color:var(--at)}
/* afspraken */
.lnd .prom{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:12px;margin-top:26px}
.lnd .pr{border:1px solid var(--line);border-radius:14px;padding:14px;background:var(--card);display:grid;gap:6px;align-content:start;min-width:0}
.lnd .pr .ic{color:var(--at);width:22px;height:22px}
.lnd .pr b{font-size:15px}
.lnd .pr span{font-size:13.5px;color:var(--mut)}
.lnd .links{display:flex;gap:10px;flex-wrap:wrap;margin-top:20px}
/* zelf draaien */
.lnd .self{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:36px;align-items:start;margin-top:26px}
.lnd .self ul{gap:12px}
.lnd .self>div{min-width:0}
.lnd .term{background:#141210;color:#e9e3dc;border-radius:14px;padding:16px 18px;font:13px/1.7 ui-monospace,Menlo,monospace;overflow-x:auto;white-space:pre;max-width:100%}
.lnd .term .p{color:#ff8e78}.lnd .term .cm{color:#8a8178}
.lnd .rack{display:flex;gap:8px;margin-top:12px;flex-wrap:wrap}
.lnd .rack a{display:inline-flex;gap:6px;align-items:center;border:1px solid var(--line);border-radius:10px;padding:0 12px;min-height:44px;font-size:13.5px;font-weight:600;background:var(--card);text-decoration:none}
.lnd .rack .ic{width:15px;height:15px;color:var(--at)}
/* vragen */
.lnd .faq{display:grid;gap:8px;margin-top:24px;max-width:820px}
.lnd .faq details{border:1px solid var(--line);border-radius:14px;background:var(--card);scroll-margin-top:80px}
.lnd .faq summary{list-style:none;cursor:pointer;padding:14px 16px;font-weight:700;display:flex;gap:10px;align-items:center;min-height:48px}
.lnd .faq summary::-webkit-details-marker{display:none}
.lnd .faq summary .ic{margin-left:auto}
.lnd .faq details[open] summary .ic{transform:rotate(180deg)}
.lnd .faq details p{padding:0 16px 14px;color:var(--mut);font-size:14.5px;max-width:60em}
/* closing + footer */
.lnd .close{padding:56px 0;border-top:1px solid var(--line);text-align:center}
.lnd .close h2{font-size:32px}
.lnd .close .doors{justify-content:center}
.lndFoot{border-top:1px solid var(--line);padding:18px 0 26px;color:var(--mut);font-size:14px}
.lndFoot .wrap{display:flex;flex-wrap:wrap;gap:8px 18px;align-items:center}
.lndFoot a{color:var(--mut)}
.lndFoot .sp{flex:1}
.langSel{display:inline-flex;align-items:center;gap:6px;color:var(--mut)}.langSel .ic{width:16px;height:16px}.langSel select{min-height:36px;font-size:14px}
/* motion: decoration only, never with prefers-reduced-motion */
.lnd .playhead{opacity:0}
@media (prefers-reduced-motion:no-preference){
  .lnd .playhead{opacity:1;animation:lndPh 9s linear infinite}
  .lnd .wave u,.lnd .takes .seg u{animation:lndWv 2.4s ease-in-out infinite alternate}
  .lnd .wave u:nth-child(3n),.lnd .takes .seg u:nth-child(3n){animation-delay:-.8s}
  .lnd .wave u:nth-child(4n),.lnd .takes .seg u:nth-child(4n){animation-delay:-1.6s}
  .lnd .lanes .ph2{opacity:.9;animation:lndPh2 12s linear infinite}
  .lnd .dm{transition:box-shadow .4s}
  .lnd .dm .s1,.lnd .dm .s2{animation:lndFade .3s ease-out}
  .lnd .lane .wv,.lnd .lane .lvl i{transition:opacity .3s,width .3s}
}
@keyframes lndPh{from{transform:translateX(0)}to{transform:translateX(var(--phw,1000px))}}
@keyframes lndPh2{from{left:86px}to{left:calc(100% - 102px)}}
@keyframes lndWv{from{transform:scaleY(.75)}to{transform:scaleY(1)}}
@keyframes lndFade{from{opacity:0}to{opacity:1}}
/* 1080 and below */
@media(max-width:1080px){.lnd .chips a{padding:7px 8px;font-size:13px}.lnd .more{grid-template-columns:repeat(3,minmax(0,1fr))}}
@media(max-width:1180px){.lnd .chips{display:none}.lnd .chipsM{display:flex!important}.lnd .bar .row .sp{flex:1}}
.lnd .chipsM{display:none;flex-wrap:nowrap;gap:6px;overflow-x:auto;padding:0 16px 10px;scrollbar-width:none}
.lnd .chipsM a{flex:none;padding:7px 12px;border-radius:999px;border:1px solid var(--line);font-size:13.5px;font-weight:600;text-decoration:none;color:var(--mut)}
.lnd .chipsM a.on{color:var(--ink);background:var(--card)}
/* phone */
@media(max-width:700px){
  .lnd .wrap{padding:0 16px}
  .lnd .bar .row{height:54px}
  .lnd section.s{padding:44px 0;scroll-margin-top:100px}
  .lnd section.s>.wrap>h2{font-size:27px}
  .lnd .lead{font-size:16px}
  .lnd .hero{padding:28px 0 36px}
  .lnd .hero .g{grid-template-columns:minmax(0,1fr);gap:28px}
  .lnd .doors .btn{flex:1 1 100%}
  .lnd .pic{min-height:330px}
  .lndSheet{left:0;width:88%;padding:16px;font-size:13px}
  .lnd .float.ag{top:62%;width:min(224px,100%)}
  .lnd .float.sc{display:none}
  .lnd .sides{grid-template-columns:minmax(0,1fr)}
  .lnd .bridge{height:56px}
  .lnd .bridge::before{left:50%;right:auto;top:0;bottom:0;border-top:0;border-left:2px dashed var(--line)}
  .lnd .staff{display:none}
  .lnd .step{grid-template-columns:minmax(0,1fr);gap:14px;padding:16px;border-left:4px solid var(--at)}
  .lnd .step:nth-child(even) .txt{order:0}
  .lnd .step h3{font-size:20px}
  .lnd .dgrid{grid-template-columns:minmax(0,1fr);gap:12px}
  .lnd .dm{padding:14px;gap:10px}
  .lnd .dm h3{font-size:18px}
  .lnd .dm>p{font-size:14px}
  .lnd .stage2{padding:10px}
  .lnd .lane{grid-template-columns:52px minmax(0,1fr) 56px;gap:6px}
  .lnd .lane b{font-size:12px}
  .lnd .lanes .ph2{display:none}
  .lnd .together{gap:10px}
  .lnd .ph3{width:140px;height:230px}
  .lnd .dev.tabdev{display:none}
  .lnd .gripdemo{gap:12px}.lnd .gripdemo svg{width:120px}
  .lnd .tapline{font-size:12px}
  .lnd .sheetwin{grid-template-columns:minmax(0,1fr)}
  .lnd .sheetwin .sec:not(.on){display:none}
  .lnd .more{grid-template-columns:1fr 1fr;gap:8px}
  .lnd .roles{grid-template-columns:1fr 1fr;gap:8px}
  .lnd .role{padding:12px;gap:6px}.lnd .role h4{font-size:15px}.lnd .role p{font-size:13px}
  .lnd .scene{grid-template-columns:minmax(0,1fr)}
  .lnd .sc,.lnd .sc.w3{grid-column:auto;padding:16px}
  .lnd .not{grid-template-columns:minmax(0,1fr)}.lnd .not ul{grid-template-columns:minmax(0,1fr)}
  .lnd .doorsG,.lnd .doorsG.four{grid-template-columns:minmax(0,1fr);gap:10px}
  .lnd .prom{grid-template-columns:1fr 1fr;gap:8px}
  .lnd .prom>:first-child{grid-column:1/-1}
  .lnd .pr b{font-size:14px}.lnd .pr span{font-size:12.5px}
  .lnd .self{grid-template-columns:minmax(0,1fr);gap:18px}
  .lnd .close h2{font-size:24px}
  /* Every link a 44 px target on a phone (O22): the logo, the section chips, the doors, the
     how-it-works links (their dashed line becomes a dashed underline) and the footer grow. */
  .lnd .logo,.lnd .chipsM a,.lnd .role .door,.lndFoot a{display:inline-flex;align-items:center;min-height:44px}
  .lnd .chipsM a{padding-block:0}
  .lnd .how{min-height:44px;margin-top:0;padding-bottom:0;border-bottom:0;text-decoration:underline dashed;text-underline-offset:4px;text-decoration-thickness:1px}
  #lndGigList a{display:inline-block;padding-block:14px;margin-block:-14px}
}
@media (pointer:coarse){.lnd .logo,.lnd .chipsM a,.lnd .role .door,.lndFoot a{display:inline-flex;align-items:center;min-height:44px}.lnd .how{min-height:44px}} /* COH-12: the same targets for a finger at any width */
`;
let styled = false;
function style() { if (styled) return; styled = true; const s = document.createElement('style'); s.textContent = CSS; document.head.append(s) }

// ---------- fixed fictional data ----------
const FACE: Record<string, string> = { Noor: '#2f6f8f', Sanne: '#a0522d', Bram: '#5b7d2a', Tom: '#7b4bb5', Vera: '#b0306a', Femke: '#c76a00' };
const face = (n: string) => `<span class="face" style="background:${FACE[n]}" title="${n}" aria-hidden="true">${n[0]}</span>`;
const wave = (n: number, seed = 3) => Array.from({ length: n }, (_, i) => `<u style="height:${6 + ((i * seed * 7) % 19)}px"></u>`).join('');

/** The sections in page order: anchor id and the chip's label. */
function sections(): [string, string][] {
  return [['lnd-band', t('landing.navBand')], ['lnd-week', t('landing.navWeek')], ['lnd-doet', t('landing.navDoet')], ['lnd-rollen', t('landing.navRollen')],
    ['lnd-scene', t('landing.navScene')], ['lnd-erbij', t('landing.navErbij')], ['lnd-afspraken', t('landing.navAfspraken')], ['lnd-zelf', t('landing.navZelf')], ['lnd-vragen', t('landing.navVragen')]];
}

// A made-up song in scat: syllables only, never words of a real text.
const sheet = () => `<div class="lndSheet" role="img" aria-label="${esc(t('landing.sheetLabel'))}" translate="no">
  <b>${t('landing.sheetTitle')}</b><small>${t('landing.sheetKey', { key: 'G', bpm: 96 })} · De Wolven</small>
  <div class="sx">${t('landing.verse')}</div>
  <div class="c">G          Em</div><div class="l">da da dum, ba da da</div>
  <div class="c">C          D</div><div class="l">na na na, du-wa dei</div>
  <div class="sx">${t('landing.chorus')}</div>
  <div class="c">C     G    D    Em</div><div class="l">oh oh, la la di da</div>
  <div class="c">C     D    G</div><div class="l">ba-da ba-da dum</div>
</div>`;

function hero() {
  return `<header class="hero"><div class="wrap g">
  <div>
    <h1 id="lndH">${t('landing.title')}</h1>
    <p class="lead">${t('landing.lead')}</p>
    <div class="doors">
      <button class="btn pri" id="lndInvite" data-login>${icon('key')} ${t('landing.login')}</button>
      <a class="btn" href="#lnd-erbij" id="lndHow">${icon('down')} ${t('landing.how')}</a>
    </div>
    <p class="hint">${icon('chat')} <span>${t('landing.hint')}</span></p>
  </div>
  <div class="pic">${sheet()}
    <div class="float ag" aria-hidden="true"><span class="k">${icon('calendar')} ${t('landing.heroGig')}</span><span class="mut">${t('landing.heroGigWhere')}</span>
      <div class="yn"><span class="on">${t('landing.ansKan')}</span><span>${t('landing.ansMaybe')}</span><span>${t('landing.ansNiet')}</span></div></div>
    <div class="float sc" aria-hidden="true"><span class="k">${I('pin')} ${t('landing.heroJam')}</span><span class="mut">${t('landing.heroJamP')}</span></div>
  </div>
</div></header>`;
}

const li = (ic: string, h: string, p: string) => `<li>${I(ic)}<div><b>${h}</b><span>${p}</span></div></li>`;
function sides() {
  return `<section class="s" id="lnd-band" aria-labelledby="lnd-band-h"><div class="wrap">
  <span class="eyebrow">${t('landing.sidesEye')}</span>
  <h2 id="lnd-band-h">${t('landing.sidesH')}</h2>
  <p class="lead">${t('landing.sidesLead')}</p>
  <div class="sides">
    <div class="side">
      <h3>${icon('lock')} ${t('landing.bandSideH')} <span class="tag">${t('landing.tagClosed')}</span></h3>
      <ul>
        ${li('page', t('landing.bs1H'), t('landing.bs1P'))}
        ${li('calendar', t('landing.bs2H'), t('landing.bs2P'))}
        ${li('repeat', t('landing.bs3H'), t('landing.bs3P'))}
        ${li('wave', t('landing.bs4H'), t('landing.bs4P'))}
        ${li('chat', t('landing.bs5H'), t('landing.bs5P'))}
        ${li('users', t('landing.bs7H'), t('landing.bs7P'))}
        ${li('coin', t('landing.bs6H'), t('landing.bs6P'))}
      </ul>
      <p class="foot">${t('landing.bandSideFoot')}</p>
    </div>
    <div class="bridge" aria-hidden="true"><span>${I('arrow')}</span></div>
    <div class="side">
      <h3>${icon('users')} ${t('landing.sceneSideH')} <span class="tag">${t('landing.tagMusicians')}</span></h3>
      <ul>
        ${li('pin', t('landing.ss1H'), t('landing.ss1P'))}
        ${li('board', t('landing.ss2H'), t('landing.ss2P'))}
        ${li('user', t('landing.ss3H'), t('landing.ss3P'))}
        ${li('plaza', t('landing.ss4H'), t('landing.ss4P'))}
        ${li('megaphone', t('landing.ss5H'), t('landing.ss5P'))}
      </ul>
      <p class="foot">${t('landing.sceneSideFoot')}</p>
    </div>
  </div>
  <p class="bridgeNote">${t('landing.bridgeNote')}</p>
</div></section>`;
}

// ---------- the week ----------
function staffSvg() {
  // Rehearsal letters: each letter is one step of the week below. The playhead is decoration.
  const L = ['A', 'B', 'C', 'D', 'E', 'F', 'G'];
  const names = [t('landing.stA'), t('landing.stB'), t('landing.stC'), t('landing.stD'), t('landing.stE'), t('landing.stF'), t('landing.stG')];
  const W = 1056, H = 104, x0 = 30, dx = (W - 60) / 7;
  let s = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(t('landing.staffLabel'))}">`;
  for (let i = 0; i < 5; i++) s += `<line x1="0" x2="${W}" y1="${48 + i * 8}" y2="${48 + i * 8}" stroke="var(--line)" stroke-width="1.5"/>`;
  s += `<line x1="1" x2="1" y1="48" y2="80" stroke="var(--ink)" stroke-width="2"/><line x1="${W - 6}" x2="${W - 6}" y1="48" y2="80" stroke="var(--ink)" stroke-width="1.5"/><line x1="${W - 1}" x2="${W - 1}" y1="48" y2="80" stroke="var(--ink)" stroke-width="4"/>`;
  L.forEach((l, i) => {
    const x = x0 + i * dx;
    s += `<a href="#lnd-step-${l}"><rect x="${x}" y="2" width="22" height="22" rx="3" fill="var(--bg)" stroke="var(--at)" stroke-width="2"/><text x="${x + 11}" y="18" text-anchor="middle" font-family="Archivo" font-weight="800" font-size="14" fill="var(--at)">${l}</text><text x="${x + 30}" y="18" font-family="Inter" font-weight="650" font-size="13" fill="var(--ink)">${esc(names[i])}</text></a>`;
    if (i) s += `<line x1="${x - 8}" x2="${x - 8}" y1="48" y2="80" stroke="var(--ink)" stroke-width="1"/>`;
    for (let k = 0; k < 3; k++) { const nx = x + 18 + k * 36, ny = 56 + ((i * 3 + k * 5) % 5) * 5; s += `<ellipse cx="${nx}" cy="${ny}" rx="5.2" ry="3.8" transform="rotate(-20 ${nx} ${ny})" fill="var(--ink)"/><line x1="${nx + 4.6}" x2="${nx + 4.6}" y1="${ny}" y2="${ny - 16}" stroke="var(--ink)" stroke-width="1.3"/>` }
  });
  s += `<g class="playhead" style="--phw:${W - 40}px"><line x1="10" x2="10" y1="44" y2="84" stroke="var(--at)" stroke-width="2"/><circle cx="10" cy="44" r="3.5" fill="var(--at)"/></g>`;
  return s + '</svg>';
}
const WHO_IC: Record<string, string> = { lid: 'users', leider: 'star', invaller: 'ticket', iedereen: 'users', gitaar: 'guitar', bas: 'bass', toetsen: 'piano', zang: 'mic', crew: 'crew', geluid: 'sliders' };
function whoLabel(k: string) {
  switch (k) {
    case 'lid': return t('landing.whoLid'); case 'leider': return t('landing.whoLeider'); case 'invaller': return t('landing.whoInvaller');
    case 'gitaar': return t('landing.whoGitaar'); case 'bas': return t('landing.whoBas'); case 'toetsen': return t('landing.whoToetsen');
    case 'zang': return t('landing.whoZang'); case 'crew': return t('landing.whoCrew'); case 'geluid': return t('landing.whoGeluid');
    default: return t('landing.whoIedereen');
  }
}
const howL = (key: string, label: string) => `<a class="how" href="#lnd-ex-${key}" data-how="${key}">${icon('down')} ${t('landing.howTo', { name: label })}</a>`;
function step(l: string, when: string, h: string, p: string, who: string[], ill: string, how = '') {
  return `<article class="step" id="lnd-step-${l}"><div class="txt"><span class="eyebrow"><span class="rl">${l}</span>${when}</span><h3>${h}</h3><p>${p}</p>
    <div class="who">${who.map(k => `<span>${I(WHO_IC[k])}${whoLabel(k)}</span>`).join('')}</div>${how}</div><div class="ill" aria-hidden="true">${ill}</div></article>`;
}
function gripSmall() { // A minor, 6 strings
  let s = '<svg viewBox="0 0 70 86" width="70" aria-hidden="true"><text x="35" y="10" text-anchor="middle" font-family="Archivo" font-weight="800" font-size="11" fill="var(--ink)">Am</text>';
  for (let i = 0; i < 6; i++) s += `<line x1="${10 + i * 10}" x2="${10 + i * 10}" y1="18" y2="80" stroke="var(--ink)" stroke-width="1"/>`;
  s += '<line x1="10" x2="60" y1="18" y2="18" stroke="var(--ink)" stroke-width="3"/>';
  for (let f = 1; f < 5; f++) s += `<line x1="10" x2="60" y1="${18 + f * 15.5}" y2="${18 + f * 15.5}" stroke="var(--ink)" stroke-width="1"/>`;
  for (const [st, fr] of [[3, 1], [4, 2], [2, 2]]) s += `<circle cx="${10 + (5 - st) * 10}" cy="${18 + fr * 15.5 - 7.7}" r="4.2" fill="var(--at)"/>`;
  return s + '<text x="10" y="15" text-anchor="middle" font-size="8" fill="var(--mut)">×</text></svg>';
}
const fad = (n: string, pos: number, off = false) => `<span class="fad ${off ? 'off' : ''}"><span class="tr"><i style="top:${pos}%"></i></span>${n}${off ? `<em>${t('landing.soft')}</em>` : ''}</span>`;
const scr = (lead = false) => `<span class="scr ${lead ? 'lead' : ''}"><i class="c"></i><i></i><i class="c" style="width:40%"></i><i></i><i></i></span>`;
const tk = (f: number, c: string) => `<span class="seg" style="--f:${f};--c:${c}">${wave(f * 7, f + 2)}</span>`;
const pot = (n: string, v: number) => `<div class="potr"><span>${n}</span><span class="tk"><i style="${v > 0 ? `left:50%;width:${v}%` : `right:50%;width:${-v}%`};background:${v > 0 ? 'var(--ok)' : 'var(--acc)'}"></i></span><em>${v > 0 ? t('landing.potGets', { n: v }) : t('landing.potPays', { n: -v })}</em></div>`;
const dots = (cls: string[]) => `<span class="dots">${cls.map(c => `<i class="${c}"></i>`).join('')}</span>`;

function week() {
  return `<section class="s" id="lnd-week" aria-labelledby="lnd-week-h"><div class="wrap">
  <span class="eyebrow">${t('landing.weekEye')}</span>
  <h2 id="lnd-week-h">${t('landing.weekH')}</h2>
  <p class="lead">${t('landing.weekLead')}</p>
  <div class="staff">${staffSvg()}</div>
  <div class="steps">
    ${step('A', t('landing.aWhen'), t('landing.aH'), t('landing.aP'), ['lid', 'leider'],
      `<div class="cap2"><b translate="no">Zoutwater</b><span>${t('landing.aCap')}</span></div>
       <div class="listen">${icon('play')}<span class="wave">${wave(26, 5)}</span><span class="mut">3:41</span></div>
       <div class="vote"><i style="width:60%;background:var(--ok)"></i><i style="width:20%;background:var(--may)"></i></div>
       <div class="faces">${face('Sanne')}${face('Bram')}${face('Noor')}<span class="mut">${t('landing.aFor')}</span><span style="flex:1"></span>${face('Tom')}<span class="mut">${t('landing.aDoubt')}</span></div>`)}
    ${step('B', t('landing.bWhen'), t('landing.bH'), t('landing.bP'), ['gitaar', 'bas', 'toetsen', 'zang'],
      `<div class="mini2"><div class="msheet" translate="no"><div class="c">Am      F     C</div><span class="bars" style="width:80%"></span><div class="c">G       Am</div><span class="bars" style="width:56%"></span></div>${gripSmall()}</div>
       <div style="display:flex;gap:6px;flex-wrap:wrap"><span class="chipk">${t('landing.bKey')}</span><span class="chipk">${t('landing.bCapo')}</span><span class="chipk">${I('bass')} ${t('landing.bBram')}</span></div>`,
      howL('grip', t('landing.hGrip')) + howL('tab', t('landing.hTab')))}
    ${step('C', t('landing.cWhen'), t('landing.cH'), t('landing.cP'), ['iedereen', 'invaller'],
      `<div class="cap2"><b>${t('landing.cCap')}</b><span>${t('landing.cCapR')}</span></div>
       <div class="mix">${fad(t('landing.whoZang'), 30)}${fad(t('landing.laneRest'), 36)}${fad(t('landing.whoBas'), 86, true)}${fad(t('landing.laneDrums'), 24)}</div>`,
      howL('parts', t('landing.hParts')) + howL('tap', t('landing.hTap')))}
    ${step('D', t('landing.dWhen'), t('landing.dH'), t('landing.dP'), ['leider', 'lid', 'invaller'],
      `<div class="cap2"><b>${t('landing.dCap')}</b><span>${t('landing.dCapR')}</span></div>
       <div class="maat"><div><span class="d">${t('landing.dThu')}</span><span class="k">${t('landing.kRehearsal')}</span>${dots(['', '', '', '', 'm'])}<span class="now"></span></div>
         <div><span class="d">${t('landing.dSat')}</span><span class="k">${t('landing.kGig')}</span>${dots(['', '', '', 'n', ''])}</div>
         <div><span class="d">${t('landing.dThu')}</span><span class="k">${t('landing.kRehearsal')}</span>${dots(['', '', 'o', 'o', ''])}</div>
         <div><span class="d">${t('landing.dSat15')}</span><span class="k">${t('landing.kProposal')}</span>${dots(['o', '', 'o', 'o', 'o'])}</div></div>
       <div class="sub">${I('user')} ${t('landing.dSub')} ${face('Vera')} <span>${t('landing.dVera')}</span><span class="mut" style="margin-left:auto">${t('landing.ansKan')}</span></div>`)}
    ${step('E', t('landing.eWhen'), t('landing.eH'), t('landing.eP'), ['iedereen'],
      `<div class="screens">${scr(true)}${scr()}${scr()}${scr()}<span class="mut" style="font-size:12px;max-width:110px">${t('landing.eLead')}</span></div>
       <div class="takes">${tk(3, 'var(--prac)')}${tk(2, 'var(--ok)')}${tk(4, 'var(--take)')}${tk(2, 'var(--prac)')}</div>
       <div class="tlab" translate="no"><span style="--f:3">Nachtbus</span><span style="--f:2">Zoutwater</span><span style="--f:4">Rode Draad</span><span style="--f:2">Zoutwater 2</span></div>`,
      howL('samen', t('landing.hSamen')))}
    ${step('F', t('landing.fWhen'), t('landing.fH'), t('landing.fP'), ['iedereen', 'crew', 'geluid'],
      `<div class="cap2"><b>${t('landing.fCap')}</b><span>${t('landing.fCapR')}</span></div>
       <div class="tmap"><i style="--f:3;--h:55%"></i><i style="--f:4;--h:80%"></i><i style="--f:3;--h:40%"></i><i style="--f:2;--h:95%"></i><i class="p" style="--f:2;--h:100%"></i><i style="--f:4;--h:60%"></i><i style="--f:3;--h:85%"></i><i style="--f:3;--h:70%"></i></div>
       <div class="dbk"><span><b>A</b>${t('landing.fLoad')}</span><span><b>B</b>${t('landing.fCheck')}</span><span><b>C</b>${t('landing.fDoors')}</span><span class="on"><b>D</b>${t('landing.fStart')}</span><span><b>E</b>${t('landing.fEnd')}</span></div>`,
      howL('offline', t('landing.hOffline')) + howL('sheet', t('landing.hSheet')))}
    ${step('G', t('landing.gWhen'), t('landing.gH'), t('landing.gP'), ['iedereen', 'leider'],
      `<div class="cap2"><b>${t('landing.gCap')}</b><span>${t('landing.gCapR')}</span></div>
       <div class="pot">${pot('Noor', 38)}${pot('Sanne', -12)}${pot('Bram', -12)}${pot('Tom', -14)}</div>`,
      howL('takes', t('landing.hTakes')))}
  </div>
  <p class="loop">${icon('repeat')} ${t('landing.loop')}</p>
</div></section>`;
}

// ---------- what Akkoord does for you: still examples ----------
function card(key: string, ic: string, h: string, p: string, body: string, o: { wide?: boolean; flip?: string; back?: string } = {}) {
  const button = o.flip && o.back ? `<button type="button" class="demoSwitch" aria-controls="lnd-view-${key}" data-next="${esc(o.back)}">${icon('repeat')}<span>${esc(o.flip)}</span></button>` : '';
  return `<article class="dm${o.wide ? ' wide' : ''}" id="lnd-ex-${key}" data-ex="${key}"><h3>${I(ic)} <span class="ht">${h}</span></h3>
    <p>${p}</p>${button}<div class="ex" id="lnd-view-${key}">${body}</div></article>`;
}
function laneWave(k: string, n = 72) {
  return Array.from({ length: n }, (_, i) => {
    let h: number;
    if (k === 'vocals') h = (i % 24 < 4 || i % 24 > 21) ? 2 : 8 + ((i * 7) % 11) + (i % 24 > 12 ? 4 : 0);
    else if (k === 'drums') h = i % 8 === 0 ? 26 : i % 4 === 0 ? 17 : 5 + ((i * 5) % 4);
    else if (k === 'bass') h = 10 + Math.round(6 * Math.sin(i / 3)) + ((i * 3) % 3);
    else if (k === 'klik') return `<u class="${i % 32 === 0 ? 'a' : i % 8 === 0 ? 't' : ''}" style="height:${i % 32 === 0 ? 22 : i % 8 === 0 ? 14 : 0}px"></u>`;
    else h = 12 + ((i * 11) % 9);
    return `<u style="height:${Math.max(2, h)}px"></u>`;
  }).join('');
}
function exParts() {
  const lanes: [string, string, string][] = [['vocals', t('landing.whoZang'), 'var(--take)'], ['drums', t('landing.laneDrums'), 'var(--ink)'], ['bass', t('landing.whoBas'), 'var(--prac)'], ['rest', t('landing.laneRest'), 'var(--ok)']];
  const rows = lanes.map(([k, n, c]) => `<div class="lane${k === 'bass' ? ' quiet' : ''}"><b>${n}</b><span class="wv" style="--lc:${c}">${laneWave(k)}</span><span class="lvl"><i style="width:${k === 'bass' ? 6 : 100}%"></i></span></div>`).join('')
    + `<div class="lane klik"><b>${t('landing.laneClick')}</b><span class="wv">${laneWave('klik')}</span><span class="mut" style="font-size:11px">${t('landing.laneClickOn')}</span></div>`;
  return card('parts', 'sliders', t('landing.xPartsH'), t('landing.xPartsP'),
    `<div class="stage2"><div class="lanes" role="img" aria-label="${esc(t('landing.xPartsAria'))}">${rows}<span class="ph2"></span></div></div>`,
    { wide: true, flip: t('landing.xPartsFlip'), back: t('landing.xPartsBack') });
}
const CHUNKS: [string, string[], boolean?][] = [['Intro', ['G   C   G   D'], true], ['Couplet 1', ['G   Em  C   D', 'G   Em  C   D']], ['Refrein', ['C   G   D   Em', 'C   D   G']], ['Couplet 2', ['G   Em  C   D', 'G   Em  C   D']], ['Refrein', ['C   G   D   Em', 'C   D   G']], ['Slot', ['C   D   G'], true]];
function chunk(i: number, cls = '') {
  const c = CHUNKS[i];
  return `<div class="chunk ${cls}" translate="no"><div class="sh">${c[0]}<small>${t('landing.chunkN', { n: i + 1, m: CHUNKS.length })}</small></div>${c[1].map(l => `<div class="c">${l}</div><div class="bar"${c[2] ? ' style="opacity:0"' : ''}></div>`).join('')}</div>`;
}
const pager = (i: number) => `<div class="pager">${CHUNKS.map((_, k) => `<i class="${k === i ? 'on' : ''}"></i>`).join('')}</div>`;
function exSamen() {
  const devs = (i: number, cls: string) => `<div class="together ${cls}">
      <div class="dev"><div class="ph3 lead">${chunk(i)}${pager(i)}</div><span>${icon('star')} ${t('landing.xSamenLead')}</span></div>
      <div class="dev"><div class="ph3">${chunk(i)}${pager(i)}</div><span>${icon('user')} ${t('landing.xSamenFollow')}</span></div>
      <div class="dev tabdev"><div class="tab3">${chunk(i)}${chunk(i + 1, 'next')}</div><span>${icon('page')} ${t('landing.xSamenTab')}</span></div></div>`;
  return card('samen', 'users', t('landing.xSamenH'), t('landing.xSamenP'),
    `<div class="stage2" role="img" aria-label="${esc(t('landing.xSamenAria'))}">${devs(1, 's1')}${devs(2, 's2 fx')}</div>`,
    { wide: true, flip: t('landing.xSamenFlip'), back: t('landing.xSamenBack') });
}
// A chord shape on six strings: frets per string low E to high e (-1 muted, 0 open), an optional barré [fret, from string].
function gripSvg(name: string, f: number[], capo: number, barre?: [number, number]) {
  const pos = f.filter(x => x > 0), base = Math.max(...pos) <= 4 ? 1 : Math.min(...pos), x0 = 16, dx = 18, y0 = 34, dy = 22;
  let s = `<svg viewBox="0 0 150 150" aria-hidden="true"><text x="61" y="13" text-anchor="middle" font-family="Archivo" font-weight="800" font-size="13" fill="var(--ink)">${name}</text>`;
  for (let i = 0; i < 6; i++) s += `<line x1="${x0 + i * dx}" x2="${x0 + i * dx}" y1="${y0}" y2="${y0 + 4 * dy}" stroke="var(--ink)" stroke-width="1"/>`;
  for (let k = 0; k <= 4; k++) s += `<line x1="${x0}" x2="${x0 + 5 * dx}" y1="${y0 + k * dy}" y2="${y0 + k * dy}" stroke="var(--ink)" stroke-width="${k === 0 && base === 1 ? (capo ? 5 : 3.5) : 1}"/>`;
  if (capo && base === 1) s += `<text x="${x0 + 5 * dx + 6}" y="${y0 + 4}" font-size="9" font-weight="700" fill="var(--at)">capo ${capo}</text>`;
  if (base > 1) s += `<text x="${x0 + 5 * dx + 6}" y="${y0 + dy / 2 + 3}" font-size="9.5" fill="var(--mut)">${base}fr</text>`;
  if (barre) { const fy = y0 + (barre[0] - base + .5) * dy; s += `<rect x="${x0 + barre[1] * dx - 6}" y="${fy - 6}" width="${(5 - barre[1]) * dx + 12}" height="12" rx="6" fill="var(--at)"/>` }
  f.forEach((fr, i) => {
    const x = x0 + i * dx;
    if (fr < 0) s += `<text x="${x}" y="${y0 - 6}" text-anchor="middle" font-size="10" fill="var(--mut)">×</text>`;
    else if (fr === 0) s += `<circle cx="${x}" cy="${y0 - 9}" r="3.6" fill="none" stroke="var(--ink)" stroke-width="1.3"/>`;
    else if (!(barre && fr === barre[0] && i >= barre[1])) s += `<circle cx="${x}" cy="${y0 + (fr - base + .5) * dy}" r="6.4" fill="var(--at)"/>`;
  });
  return s + '</svg>';
}
function exGrip() {
  // Capo 3: an open D shape sounds as F. Without: F as an E-shape barré on the first fret.
  return card('grip', 'guitar', t('landing.xGripH'), t('landing.xGripP'),
    `<div class="stage2"><div class="gripdemo s1">${gripSvg('D', [-1, -1, 0, 2, 3, 2], 3)}<div class="say"><b translate="no">F</b><span>${t('landing.xGripCapo')}</span></div></div>
     <div class="gripdemo s2 gx">${gripSvg('F', [1, 3, 3, 2, 1, 1], 0, [1, 0])}<div class="say"><b translate="no">F</b><span>${t('landing.xGripNo')}</span></div></div></div>`,
    { flip: t('landing.xGripFlip'), back: t('landing.xGripBack') });
}
function exTap() {
  const line = ['G . . . ', 'Em . . . ', 'C . . . ', 'D . . . '].map(b => `<span class="bl">|</span> ${b}`).join('') + '<span class="bl">|</span>';
  return card('tap', 'tap', t('landing.xTapH'), t('landing.xTapP'),
    `<div class="stage2"><div class="tapline" translate="no">${line}</div>
     <div class="taps" aria-hidden="true">${[0, 1, 2, 3, 4].map(i => `<span style="left:calc(${i * 25}% - 6px)">${I('tap')}</span>`).join('')}</div>
     <p class="note">${icon('check')}<span>${t('landing.xTapNote')}</span></p></div>`);
}
const SHEET: [string, number, string[], boolean?][] = [['Intro', 4, ['G   C   G   D'], true], ['Couplet', 8, ['G   Em  C   D', 'G   Em  C   D']], ['Refrein', 8, ['C   G   D   Em', 'C   D   G']], ['Couplet', 8, ['G   Em  C   D', 'G   Em  C   D']], ['Refrein', 8, ['C   G   D   Em', 'C   D   G']], ['Brug', 4, ['Am  C   Am  D'], true], ['Refrein', 8, ['C   G   D   Em', 'C   D   G']], ['Slot', 2, ['C   G'], true]];
const SCOL: Record<string, string> = { Intro: 'var(--mut)', Couplet: 'var(--prac)', Refrein: 'var(--at)', Brug: 'var(--take)', Slot: 'var(--mut)' };
const mmss = (s: number) => `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, '0')}`;
function exSheet() {
  const BAR = 2.5; // 4/4 at 96 bpm
  let acc = 0; const st = SHEET.map(s => { const a = acc; acc += s[1] * BAR; return a });
  const cur = 2;
  const win = [cur, cur + 1].map(k => { const s = SHEET[k]; return `<div class="sec ${k === cur ? 'on' : ''}" translate="no"><div class="hd2"><span>${s[0]} · ${t('landing.xSheetBars', { n: s[1] })}</span><code>[${s[0]} @${mmss(st[k])}]</code></div>${s[2].map(l => `<div class="c">${l}</div><div class="bar${s[3] ? ' inst' : ''}"></div>`).join('')}</div>` }).join('');
  return card('sheet', 'page', t('landing.xSheetH'), t('landing.xSheetP'),
    `<div class="stage2"><div class="strip" role="img" aria-label="${esc(t('landing.xSheetAria'))}" translate="no">${SHEET.map((s, k) => `<span style="--b:${s[1]};--c:${SCOL[s[0]]}" class="${k === cur ? 'on' : ''}">${s[0]}</span>`).join('')}<span class="ph4" style="left:${((st[cur] + 6) / acc * 100).toFixed(1)}%"></span></div>
      <div class="times" aria-hidden="true">${SHEET.map((s, k) => `<span style="--b:${s[1]}">${mmss(st[k])}</span>`).join('')}</div>
      <div class="sheetwin">${win}</div></div>`, { wide: true });
}
const TABR: [string, string][] = [['e', '-----0---|-------3-'], ['B', '---1---1-|-----0---'], ['G', '-2-------|---0-----'], ['D', '---------|-2-------'], ['A', '-3-------|---------'], ['E', '---------|3--------']];
function tabStaff() {
  const cw = 13, x0 = 24, y0 = 16, dy = 12, len = TABR[0][1].length, W = x0 + len * cw + 10, H = y0 + 5 * dy + 16;
  let s = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(t('landing.xTabAria'))}">`;
  TABR.forEach(([n], r) => { s += `<text x="4" y="${y0 + r * dy + 3.5}" font-size="9.5" font-family="ui-monospace,Menlo,monospace" fill="var(--mut)">${n}</text><line x1="${x0}" x2="${W - 10}" y1="${y0 + r * dy}" y2="${y0 + r * dy}" stroke="var(--mut)" stroke-width="1"/>` });
  [x0, x0 + 9 * cw + cw / 2, W - 10].forEach((x, k) => s += `<line x1="${x}" x2="${x}" y1="${y0}" y2="${y0 + 5 * dy}" stroke="var(--ink)" stroke-width="${k === 2 ? 2.5 : 1.3}"/>`);
  TABR.forEach(([, l], r) => [...l].forEach((ch, c) => { if (/\d/.test(ch)) { const x = x0 + c * cw + cw / 2; s += `<rect x="${x - 5}" y="${y0 + r * dy - 6}" width="10" height="12" fill="var(--bg)"/><text x="${x}" y="${y0 + r * dy + 4}" text-anchor="middle" font-size="11" font-weight="700" font-family="Inter" fill="var(--ink)">${ch}</text>` } }));
  s += `<text x="${x0 + cw * 1.5}" y="${y0 - 6}" font-size="10" font-weight="800" font-family="Archivo" fill="var(--at)">C</text><text x="${x0 + cw * 10.5}" y="${y0 - 6}" font-size="10" font-weight="800" font-family="Archivo" fill="var(--at)">G</text>`;
  return s + '</svg>';
}
function exTab() {
  return card('tab', 'code', t('landing.xTabH'), t('landing.xTabP'),
    `<div class="stage2"><div class="tabsvg s1">${tabStaff()}</div><pre class="tabtxt s2" translate="no">  C         G\n${TABR.map(([n, l]) => `${n}|${l}|`).join('\n')}</pre></div>`,
    { flip: t('landing.xTabFlip'), back: t('landing.xTabBack') });
}
function exPen() {
  return card('pen', 'pencil', t('landing.xPenH'), t('landing.xPenP'),
    `<div class="stage2"><div class="pen msheet" translate="no">
       <div class="hd">Refrein</div>
       <div class="c">C     G     D     Em</div><span class="bars" style="width:80%"></span>
       <div class="c">C     D     G</div><span class="bars" style="width:58%"></span>
       <svg class="ink" viewBox="0 0 300 120" preserveAspectRatio="none" aria-hidden="true">
         <path class="stroke me" stroke-width="2.4" d="M118 38c-14-8-34-4-36 6s14 16 30 14 24-10 18-18-22-8-30-4"/>
         <path class="stroke band" stroke-width="2.2" d="M190 86c18-2 40-8 52-22M236 58l7 6-9 4"/>
         <path class="stroke band" stroke-width="2.2" d="M250 92l8-14 4 14M252 87h8"/>
       </svg></div>
     <div class="legend"><span><i style="background:var(--sup)"></i>${t('landing.xPenMine')}</span><span><i style="background:var(--at)"></i>${t('landing.xPenBand')}</span></div></div>`);
}
function exTakes() {
  const takes: [number, string, string, boolean?][] = [[5, 'var(--prac)', 'Nachtbus'], [2, 'var(--mut)', t('landing.xTakesTalk'), true], [4, 'var(--ok)', 'Zoutwater'], [3, 'var(--ok)', 'Zoutwater 2'], [2, 'var(--mut)', t('landing.xTakesPause'), true], [5, 'var(--take)', 'Rode Draad']];
  return card('takes', 'scissors', t('landing.xTakesH'), t('landing.xTakesP'),
    `<div class="stage2"><div class="cap2"><b>${t('landing.xTakesCap')}</b><span>1:52:10</span></div>
     <div class="rec" role="img" aria-label="${esc(t('landing.xTakesAria'))}">${takes.map(([f, c, , sk], i) => `<span class="seg${sk ? ' skip' : ''}" style="--f:${f};--c:${c}">${wave(f * 6, i + 3)}</span>`).join('')}</div>
     <div class="tlab">${takes.map(([f, , n]) => `<span style="--f:${f}">${n}</span>`).join('')}</div></div>`, { wide: true });
}
function exOffline() {
  const songs: [string, string][] = [[t('landing.sheetTitle'), '3:40'], ['Zoutwater', '4:05'], ['Rode Draad', '3:20'], ['Lange Zomer', '4:30']];
  return card('offline', 'phone', t('landing.xOffH'), t('landing.xOffP'),
    `<div class="stage2"><div class="cap2"><b>${t('landing.fCap')}</b><span>${t('landing.dSat')}</span></div>
     <div class="offbar">${I('wifioff')} ${t('landing.xOffBar')}</div>
     <div class="setl">${songs.map(([n, d]) => `<div>${icon('check')}<span>${n}</span><em>${d}</em></div>`).join('')}<div class="rec2">${icon('wave')}<span>${t('landing.xOffRec')}</span><em>${t('landing.xOffOnline')}</em></div></div></div>`);
}
function exScat() {
  const view = (outside: boolean) => {
    const line = outside ? '<span data-scat></span>' : '<i aria-hidden="true"></i>';
    return `<div class="${outside ? 's2' : 's1'} gx stage2">
      <b>${t(outside ? 'landing.xScatPublic' : 'landing.xScatBand')}</b>
      <div class="sample" translate="no"><b>G          Em</b>${line}<b>C       D</b>${line}</div></div>`;
  };
  return card('scat', 'lock', t('landing.xScatH'), t('landing.xScatP'), view(false) + view(true),
    { flip: t('landing.xScatShow'), back: t('landing.xScatHide') });
}
function doet() {
  const more = (ic: string, h: string, p: string) => `<div>${I(ic)}<b>${h}</b><span>${p}</span></div>`;
  return `<section class="s" id="lnd-doet" aria-labelledby="lnd-doet-h"><div class="wrap">
  <span class="eyebrow">${t('landing.doetEye')}</span>
  <h2 id="lnd-doet-h">${t('landing.doetH')}</h2>
  <p class="lead">${t('landing.doetLead')}</p>
  <div class="dgrid">${exSamen()}${exTakes()}${exParts()}</div>
  <details class="examples"><summary>${t('landing.moreH')}</summary>
  <div class="dgrid">${exGrip()}${exTap()}${exSheet()}${exTab()}${exPen()}${exOffline()}${exScat()}</div>
  <div class="more">
    ${more('search', t('landing.m1H'), t('landing.m1P'))}${more('wave', t('landing.m2H'), t('landing.m2P'))}${more('mic', t('landing.m3H'), t('landing.m3P'))}
    ${more('star', t('landing.m4H'), t('landing.m4P'))}${more('server', t('landing.m5H'), t('landing.m5P'))}
  </div></details>
</div></section>`;
}

// ---------- roles ----------
const role = (ic: string, h: string, p: string, door = '', href = '') => `<div class="role"><h4>${I(ic)} ${h}</h4><p>${p}</p>${door ? (href ? `<a class="door" href="${href}">${I('arrow')} ${door}</a>` : `<span class="door">${I('arrow')} ${door}</span>`) : ''}</div>`;
function roles() {
  return `<section class="s" id="lnd-rollen" aria-labelledby="lnd-rollen-h"><div class="wrap">
  <span class="eyebrow">${t('landing.rolEye')}</span>
  <h2 id="lnd-rollen-h">${t('landing.rolH')}</h2>
  <p class="lead">${t('landing.rolLead')}</p>
  <div class="rgrp"><h3>${t('landing.rgBand')}</h3><div class="roles">
    ${role('star', t('landing.whoLeider'), t('landing.rLeiderP'), t('landing.rLeiderD'), '#lnd-door-3')}
    ${role('users', t('landing.whoLid'), t('landing.rLidP'), t('landing.rLidD'), '#lnd-door-1')}
    ${role('ticket', t('landing.whoInvaller'), t('landing.rInvP'), t('landing.rInvD'))}
    ${role('heart', t('landing.rFanH'), t('landing.rFanP'), t('landing.rFanD'))}
  </div></div>
  <div class="rgrp"><h3>${t('landing.rgInst')}</h3><div class="roles">
    ${role('drum', t('landing.laneDrums'), t('landing.rDrumP'))}
    ${role('bass', t('landing.whoBas'), t('landing.rBassP'))}
    ${role('mic', t('landing.whoZang'), t('landing.rVocP'))}
    ${role('guitar', t('landing.rGuitH'), t('landing.rGuitP'))}
  </div></div>
  <div class="rgrp"><h3>${t('landing.rgAround')}</h3><div class="roles">
    ${role('crew', t('landing.rCrewH'), t('landing.rCrewP'), t('landing.rCrewD'))}
    <div id="lndOrgRole">${role('cup', t('landing.rOrgH'), t('landing.rOrgP'), t('landing.d4Btn'), '/avond')}</div>
    ${role('book', t('landing.rPupH'), t('landing.rPupP'), t('landing.rPupD'))}
    ${role('server', t('landing.rAdmH'), t('landing.rAdmP'), t('landing.selfHost'), '#lnd-zelf')}
  </div></div>
</div></section>`;
}

// ---------- the Scene ----------
function scene() {
  const days = t('landing.scDays').split(',');
  const wk = days.map((d, i) => `<div>${d}${i === 1 ? `<span class="ev jam">${t('landing.evJam')}</span>` : ''}${i === 3 ? `<span class="ev jam me">${t('landing.evJam')}</span>` : ''}${i === 5 ? `<span class="ev gig">${t('landing.evGig')}</span><span class="ev gig">${t('landing.evGig')}</span>` : ''}${i === 6 ? `<span class="ev jam">${t('landing.evJam')}</span>` : ''}</div>`).join('');
  return `<section class="s" id="lnd-scene" aria-labelledby="lnd-scene-h"><div class="wrap">
  <span class="eyebrow">${t('landing.sceneSideH')}</span>
  <h2 id="lnd-scene-h">${t('landing.scH')}</h2>
  <p class="lead">${t('landing.scLead')}</p>
  <div class="scene">
    <div class="sc w3"><h3>${I('pin')} ${t('landing.ss1H')}</h3><p>${t('landing.sc1P')}</p><div class="week" aria-hidden="true">${wk}</div><span class="mut" style="font-size:12.5px">${t('landing.scWeekNote')}</span></div>
    <div class="sc w3"><h3>${I('board')} ${t('landing.ss2H')}</h3><p>${t('landing.sc2P')}</p>
      <div class="pk"><div class="pin"><span class="t g">${t('landing.pinWanted')}</span><b>${t('landing.pin1B')}</b><span class="mut">${t('landing.pin1S')}</span></div>
      <div class="pin"><span class="t b">${t('landing.pinAvail')}</span><b>${t('landing.pin2B')}</b><span class="mut">${t('landing.pin2S')}</span></div></div></div>
    <div class="sc"><h3>${icon('user')} ${t('landing.sc3H')}</h3><p>${t('landing.sc3P')}</p>
      <div class="inv">${face('Vera')}<div><b>${t('landing.invAsk')}</b><br><span class="mut">${t('landing.invWho')}</span></div><span class="kan">${t('landing.ansKan')}</span></div></div>
    <div class="sc"><h3>${I('plaza')} ${t('landing.ss4H')}</h3><p>${t('landing.sc4P')}</p>
      <div class="thr"><div>${I('bass')} ${t('landing.thr1')}<span>${t('landing.whoBas')}</span></div><div>${I('cup')} ${t('landing.thr2')}<span translate="no">Utrecht</span></div></div></div>
    <div class="sc"><h3>${icon('repeat')} ${t('landing.sc5H')}</h3><p>${t('landing.sc5P')}</p>
      <div class="both" aria-hidden="true">${face('Femke')}<span class="ln"></span><span class="ck">${icon('check')}</span><span class="ln"></span>${face('Bram')}</div></div>
  </div>
  <div class="not"><h3>${t('landing.notH')}</h3><ul>
    <li>${I('off')} ${t('landing.not1')}</li><li>${I('off')} ${t('landing.not2')}</li><li>${I('off')} ${t('landing.not3')}</li><li>${I('off')} ${t('landing.not4')}</li>
  </ul></div>
  <div class="gigs" id="lndGigs" hidden><h3>${icon('calendar')} ${t('landing.gigsH')}</h3><ul id="lndGigList"></ul></div>
  <p class="pub">${icon('eye')} ${t('landing.pubLine')} <a class="btn sm" href="/uitagenda" id="lndUit">${icon('calendar')} ${t('landing.uitBtn')}</a><a class="btn sm" href="/luisteren" id="lndListen" hidden>${icon('listen')} ${t('landing.listenBtn')}</a><a class="btn sm" href="/grepen" id="lndGrepen">${I('guitar')} ${t('landing.grepBtn')}</a></p>
</div></section>`;
}

// ---------- erbij komen ----------
const door = (n: number, h: string, p: string, act: string, first = false, id: number | string = n) => `<div class="dr${first ? ' first' : ''}" id="lnd-door-${id}"><h3><span class="n">${n}</span>${h}</h3><p>${p}</p>${act ? `<div class="acts">${act}</div>` : ''}</div>`;
function erbij() {
  return `<section class="s" id="lnd-erbij" aria-labelledby="lnd-erbij-h"><div class="wrap">
  <span class="eyebrow">${t('landing.navErbij')}</span>
  <h2 id="lnd-erbij-h">${t('landing.erH')}</h2>
  <div class="drgrp" data-doors="account">
  <h3 class="drh">${t('landing.erAccH')}</h3>
  <p class="lead">${t('landing.erLead')} <span id="lndOpErbij" hidden></span></p>
  <div class="chain" role="img" aria-label="${esc(t('landing.chainNote'))}">${face('Noor')}<span class="ar">${I('arrow')}</span>${face('Bram')}<span class="ar">${I('arrow')}</span>${face('Femke')}<small aria-hidden="true">${t('landing.chainNote')}</small></div>
  <div class="doorsG four">
    ${door(1, t('landing.d1H'), t('landing.d1P'), `<button class="btn sm pri" data-login="code">${icon('key')} ${t('landing.d1Btn')}</button>`, true)}
    ${door(2, t('landing.d2H'), t('landing.d2P'), `<a class="btn sm" href="/aanvragen?muzikant=1" id="lndErbij" hidden>${icon('user')} ${t('login.musicianRequest')}</a><a class="btn sm" href="#lnd-q-muzikant"  id="lndMusician">${icon('info')} ${t('landing.d2Btn')}</a>`, false, 2)}
    ${door(3, t('landing.d3H'), t('landing.d3P'), `<a class="btn sm" href="/aanvragen" id="lndAanvraag" hidden>${icon('users')} ${t('bandStart.title')}</a><span class="mut" id="lndAanvraagDicht" hidden>${t('landing.d3Closed')}</span>`, false, 3)}
    ${door(4, t('landing.d5H'), t('landing.d5P'), `<button class="btn sm" data-login>${I('phone')} ${t('landing.barLogin')}</button>`, false, 5)}
  </div>
  <p class="small2">${I('shield')} <span>${t('landing.erSmall')}</span></p>
  </div>
  <div class="drgrp" data-doors="free">
  <h3 class="drh">${t('landing.erFreeH')}</h3>
  <div class="doorsG">
    ${door(5, t('landing.d7H'), `${t('landing.d7P')}<span class="house" id="lndHouse" hidden></span>`, `<a class="btn sm" href="/uitagenda" id="lndFanAgenda">${icon('calendar')} ${t('landing.uitBtn')}</a><a class="btn sm" href="/luisteren" id="lndFanListen" hidden>${icon('listen')} ${t('landing.listenBtn')}</a>`, false, 'fan')}
    ${door(6, t('landing.d4H'), t('landing.d4P'), `<a class="btn sm" href="/avond">${I('cup')} ${t('landing.d4Btn')}</a>`, false, 4)}
    ${door(7, t('landing.d6H'), t('landing.d6P'), `<a class="btn sm" href="#lnd-zelf" id="lndSelf">${I('server')} ${t('landing.selfHost')}</a>`, false, 6)}
  </div>
  </div>
</div></section>`;
}

// ---------- onze afspraken ----------
function afspraken() {
  const pr = (ic: string, b: string, s: string) => `<div class="pr">${I(ic)}<b>${b}</b><span>${s}</span></div>`;
  return `<section class="s" id="lnd-afspraken" aria-labelledby="lnd-afspraken-h"><div class="wrap">
  <h2 id="lnd-afspraken-h">${t('landing.promiseH')}</h2>
  <div class="prom">
    ${pr('lock', t('landing.afH'), t('landing.afLead'))}
    ${pr('off', t('landing.promiseAds'), t('landing.prAdsS'))}
    ${pr('eye', t('landing.promiseTracking'), t('landing.prTrackS', { cookies: `<a href="/cookies">${t('common.cookies')}</a>` }))}
    ${pr('x', t('landing.promiseAi'), t('landing.prAiS'))}
    ${pr('bell', t('landing.prOff'), t('landing.prOffS'))}
    ${pr('download', t('landing.prMine'), t('landing.prMineS'))}
    ${pr('shield', t('landing.prAge'), t('landing.prAgeS'))}
    ${pr('server', t('landing.prLocal'), t('landing.prLocalS'))}
    ${pr('archive', t('landing.prStop'), t('landing.prStopS'))}
  </div>
  <div class="links"><a class="btn sm" href="/afspraken">${t('landing.afRead')}</a><a class="btn sm" href="/privacy">${t('common.privacy')}</a></div>
</div></section>`;
}

// ---------- zelf draaien ----------
function zelf() {
  return `<section class="s" id="lnd-zelf" aria-labelledby="lnd-zelf-h"><div class="wrap">
  <span class="eyebrow">${t('landing.selfHost')}</span>
  <h2 id="lnd-zelf-h">${t('landing.zH')}</h2>
  <p class="lead">${t('landing.zLead')}</p>
  <div class="self">
    <ul>
      ${li('server', t('landing.z1H'), t('landing.z1P'))}
      ${li('sliders', t('landing.z2H'), t('landing.z2P'))}
      ${li('users', t('landing.z3H'), t('landing.z3P'))}
      ${li('globe', t('landing.z4H'), t('landing.z4P'))}
    </ul>
    <div>
      <div class="term" translate="no"><span class="cm"># ${t('landing.termBuild')}</span>
<span class="p">$</span> make build
<span class="p">$</span> bin/akkoord -data akkoord.db -public-url https://akkoord.example
<span class="cm"># ${t('landing.termFirst')}</span>
<span class="p">$</span> bin/akkoord invite -data akkoord.db -base-url https://akkoord.example -new-workspace "De Wolven"</div>
      <div class="rack"><a href="${REPO}/blob/master/SELFHOST.md" target="_blank" rel="noopener noreferrer">${I('book')} ${t('landing.zManual')}</a><a href="${REPO}" target="_blank" rel="noopener noreferrer" id="lndSource">${I('code')} ${t('landing.footSource')}</a><a href="${REPO}/blob/master/SECURITY.md" target="_blank" rel="noopener noreferrer">${I('shield')} ${t('landing.zSec')}</a></div>
    </div>
  </div>
</div></section>`;
}

// ---------- vragen ----------
function vragen() {
  const q = (h: string, a: string, id = '') => `<details${id ? ` id="${id}"` : ''}><summary>${h}${icon('down')}</summary><p>${a}</p></details>`;
  return `<section class="s" id="lnd-vragen" aria-labelledby="lnd-vragen-h"><div class="wrap">
  <span class="eyebrow">${t('landing.navVragen')}</span>
  <h2 id="lnd-vragen-h">${t('landing.qH')}</h2>
  <div class="faq">
    ${q(t('landing.q1'), t('landing.a1'))}
    ${q(t('landing.q2'), t('landing.a2'))}
    ${q(t('landing.q3'), t('landing.a3'))}
    ${q(t('landing.q4'), t('landing.a4'))}
    ${q(t('landing.q5'), t('landing.a5'))}
    ${q(t('landing.qGroups'), `${t('landing.aGroups')} <span id="lndGroupsTalk" hidden></span>`, 'lnd-q-groepen')}
    ${q(t('landing.q6'), t('landing.a6'), 'lnd-q-muzikant')}
    ${q(t('landing.q7'), `${t('landing.a7')} <span id="lndOpFaq" hidden></span>`)}
  </div>
</div></section>`;
}

export function landingHtml(): string {
  const chips = sections().map(([id, n]) => `<a href="#${id}" data-sec="${id}">${n}</a>`).join('');
  return `<div class="lnd">
<div class="bar"><div class="wrap row">
  <a class="logo" href="/" aria-label="${t('copy.brand')}"><img src="/brand/akkoord-logo.svg" alt="">${t('copy.brand')}</a>
  <nav class="chips" aria-label="${esc(t('landing.navLabel'))}">${chips}</nav>
  <span class="sp"></span>
  <button class="btn sm pri" id="lndBarLogin" data-login>${icon('key')} ${t('landing.barLogin')}</button>
</div><nav class="chipsM" aria-label="${esc(t('landing.navLabel'))}">${chips}</nav></div>
${hero()}${sides()}${week()}${doet()}${roles()}${scene()}${erbij()}${afspraken()}${zelf()}${vragen()}
<div class="close"><div class="wrap">
  <h2>${t('landing.closeH')}</h2>
  <p class="mut" style="margin-top:8px">${t('landing.closeP')}</p>
  <div class="doors"><button class="btn pri" data-login>${icon('key')} ${t('landing.login')}</button><a class="btn" href="#lnd-erbij">${t('landing.how')}</a></div>
</div></div>
<footer class="lndFoot"><div class="wrap"><span>${t('landing.foot')}</span><span id="lndOp" hidden></span><span class="sp"></span>
  ${languageSelect('lndLang')}
  <a href="/afspraken">${t('landing.footTerms')}</a><a href="/privacy">${t('common.privacy')}</a><a href="/over">${t('landing.footAbout')}</a><a href="/nieuw">${t('landing.footNews')}</a><a href="${REPO}" target="_blank" rel="noopener noreferrer">${t('landing.footSource')}</a></div></footer>
</div>`;
}

// ---------- behaviour ----------
/** Scroll to an anchor inside the page (no hash in the address: the router owns the URL). */
function goTo(v: HTMLElement, id: string) {
  const el = document.getElementById(id);
  if (!el || !v.contains(el)) return;
  const group = el.closest('details');
  if (group) group.open = true;
  el.scrollIntoView({ block: 'start' });
  if (el.classList.contains('dm')) { el.classList.add('flash'); setTimeout(() => el.classList.remove('flash'), 1400) }
}
function bind(v: HTMLElement, open: (code?: boolean) => void) {
  const more = v.querySelector<HTMLDetailsElement>('details.examples')!;
  const wide = matchMedia('(min-width:1000px)');
  more.open = wide.matches;
  wide.addEventListener('change', () => { if (!more.contains(document.activeElement)) more.open = wide.matches });
  const button = v.querySelector<HTMLButtonElement>('#lnd-ex-scat button')!;
  button.hidden = true;
  v.addEventListener('click', e => {
    const tg = e.target as HTMLElement;
    const login = tg.closest<HTMLElement>('[data-login]');
    if (login) { open(login.dataset.login === 'code'); return } // Code invullen opens the codes first (A2 M47)
    const a = tg.closest<HTMLAnchorElement>('a[href^="#"]');
    if (a) { e.preventDefault(); goTo(v, a.getAttribute('href')!.slice(1)); return }
    const toggle = tg.closest<HTMLButtonElement>('.demoSwitch');
    if (!toggle) return;
    const label = toggle.querySelector('span')!;
    const next = toggle.dataset.next!;
    toggle.dataset.next = label.textContent!;
    label.textContent = next;
    toggle.closest('.dm')!.classList.toggle('alt');
  });
  $('lndLang').addEventListener('change', e => chooseLanguage((e.target as HTMLSelectElement).value));
  // The chip of the section in view (no scroll listeners).
  if ('IntersectionObserver' in window) {
    const chips = [...v.querySelectorAll<HTMLAnchorElement>('[data-sec]')];
    const io = new IntersectionObserver(es => {
      for (const en of es) if (en.isIntersecting) for (const c of chips) {
        const on = c.dataset.sec === en.target.id;
        c.classList.toggle('on', on);
        if (on) c.setAttribute('aria-current', 'true'); else c.removeAttribute('aria-current');
      }
    }, { root: v, rootMargin: '-30% 0px -60% 0px' });
    for (const [id] of sections()) { const s = document.getElementById(id); if (s) io.observe(s) }
    const hero = v.querySelector('header.hero'); if (hero) io.observe(hero); // back at the top: no chip lit
  }
}

const getJSON = async (path: string) => { try { const r = await fetch(path, { credentials: 'same-origin' }); return r.ok ? await r.json() : null } catch { return null } };
function kindLabel(k: string) { return k === 'jam' ? t('landing.kJam') : k === 'open' ? t('landing.kOpen') : t('landing.kGig') }
interface UitEvent { kind: string; band: string; slug?: string; day: string; start?: string; part?: string; region?: string }
/** The three server facts, after the page is drawn: the operator, Band aanvragen, the next public gigs. */
async function facts() {
  const [about, form, uit] = await Promise.all([getJSON('/api/about'), getJSON('/api/band-requests/form'), getJSON('/api/uitagenda')]);
  const scat = about?.landing_scat;
  const demo = document.getElementById('lnd-ex-scat');
  if (demo && Array.isArray(scat) && scat.length === 2 && scat.every(x => typeof x === 'string')) {
    demo.querySelectorAll('[data-scat]').forEach((el,i) => { el.textContent = scat[i] });
    demo.querySelector('button')!.hidden = false;
  }
  const name = about?.operator?.name as string | undefined;
  // Groups Akkoord does not serve yet (E99): the invitation to talk only with a route to the operator.
  const contact = (about?.operator?.contact as string | undefined)?.trim(), talk = document.getElementById('lndGroupsTalk');
  if (talk && contact) { talk.innerHTML = `${esc(t('landing.groupsTalk'))} ${linkify(contact)}`; talk.hidden = false }
  if (name) for (const [id, key] of [['lndOp', 'landing.footOp'], ['lndOpErbij', 'landing.erOp'], ['lndOpFaq', 'landing.erOp']] as const) {
    const el = document.getElementById(id);
    if (el) { el.textContent = key === 'landing.footOp' ? t('landing.footOp', { name }) : t('landing.erOp', { name }); el.hidden = false }
  }
  // Without a Bemiddelaar the organiser's door leads to the bands themselves (E59).
  if (about?.mediator === false) {
    const org = document.getElementById('lndOrgRole'), d4 = document.getElementById('lnd-door-4');
    if (org) org.innerHTML = role('cup', t('landing.rOrgH'), t('door.landingRole'), t('door.landingBtn'), '/avond');
    if (d4) { d4.querySelector('p')!.textContent = t('door.landingDoor'); d4.querySelector('a')!.innerHTML = `${I('cup')} ${esc(t('door.landingBtn'))}` }
  }
  const req = document.getElementById('lndAanvraag'), shut = document.getElementById('lndAanvraagDicht');
  if (req && shut && form) { req.hidden = !form.open; shut.hidden = !!form.open }
  const musician = document.getElementById('lndErbij');
  if (musician && form) musician.hidden = !form.open;
  const uitLink = document.getElementById('lndUit');
  if (uitLink && uit && uit.on === false) uitLink.hidden = true;
  // The fan door (and the line under the Scene): the public pages that are on, and the place's name.
  const pub = about?.public as { name?: string; intro?: string; agenda?: boolean; listen?: boolean } | undefined;
  const fanAgenda = document.getElementById('lndFanAgenda');
  if (fanAgenda && pub && !pub.agenda) fanAgenda.hidden = true;
  for (const id of ['lndFanListen', 'lndListen']) { const a = document.getElementById(id); if (a) a.hidden = !pub?.listen }
  const fanDoor = document.getElementById('lnd-door-fan');
  if (fanDoor && pub && !pub.agenda && !pub.listen) fanDoor.hidden = true; // nothing public on this server
  const house = document.getElementById('lndHouse');
  if (house && pub?.name) { house.textContent = pub.intro ? `${pub.name}: ${pub.intro}` : pub.name; house.hidden = false }
  const evs: UitEvent[] = uit?.on ? uit.events ?? [] : [];
  const box = document.getElementById('lndGigs'), list = document.getElementById('lndGigList');
  if (!box || !list) return;
  box.hidden = !evs.length;
  list.innerHTML = evs.map(e => {
    const d = new Date(e.day + 'T12:00').toLocaleDateString(locale(), { weekday: 'short', day: 'numeric', month: 'short' });
    const time = e.start || (e.part === 'middag' ? t('landing.partMiddag') : e.part === 'avond' ? t('landing.partAvond') : '');
    const band = e.slug ? `<a href="/p/${encodeURIComponent(e.slug)}">${esc(e.band)}</a>` : esc(e.band);
    return `<li><span class="k">${kindLabel(e.kind)}</span><b>${band}</b><span class="mut">${esc([d, time].filter(Boolean).join(' · '))}${e.region ? ' · ' + esc(e.region) : ''}</span></li>`;
  }).join('');
}

/** Show the landing page; open() opens the Inloggen dialog over it. */
export function showLanding(open: (code?: boolean) => void) {
  style();
  const v = $('vLanding');
  if (!v.querySelector('.lnd')) {
    v.innerHTML = landingHtml();
    bind(v, open);
    const done = facts();
    // A link to a section (/#erbij): go there now, and again once the server facts are in,
    // since the gigs block above Erbij komen may have pushed it down.
    const deep = () => { const h = location.hash.slice(1); if (h) goTo(v, h.startsWith('lnd-') ? h : 'lnd-' + h) };
    if (location.hash) { requestAnimationFrame(deep); void done.catch(() => null).then(() => requestAnimationFrame(deep)) }
    addEventListener('hashchange', () => { if (v.classList.contains('active')) deep() });
  }
  v.classList.add('active');
  document.body.classList.add('landing');
  document.title = t('landing.docTitle');
}
export function hideLanding() {
  document.getElementById('vLanding')?.classList.remove('active');
  document.body.classList.remove('landing');
}
