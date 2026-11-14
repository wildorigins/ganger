import type { SplashContent } from "./startup-splash-controller.js";

export type SplashTheme = "dark" | "light";

export interface SplashPageInput {
  theme: SplashTheme;
  reducedMotion: boolean;
  onWildOs: boolean;
  content: SplashContent;
  /** The bundled Albert Sans as a data URL, so the splash never needs the network. */
  fontUrl: string | null;
}

export const SPLASH_WIDTH = 600;
export const SPLASH_HEIGHT = 320;

const BAR_WIDTH = 520;
const SEGMENT_WIDTH = 156;

// Board 19.25 (GangerSplash.dc): the Ganger tile in front of its board.
const GANGER_ICON = `<svg viewBox="0 0 256 256" width="72" height="72" aria-hidden="true"><defs><filter id="gs-s" x="-25%" y="-25%" width="150%" height="150%"><feDropShadow dx="0" dy="7" stdDeviation="8" flood-color="#060c2a" flood-opacity="0.35"/></filter><linearGradient id="gs-t" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#ef6ee0"/><stop offset="1" stop-color="#9a1db4"/></linearGradient><linearGradient id="gs-g" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#fff" stop-opacity="0.22"/><stop offset="0.55" stop-color="#fff" stop-opacity="0"/></linearGradient><linearGradient id="gs-b" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#fdf2fd"/><stop offset="1" stop-color="#f1d3f3"/></linearGradient><linearGradient id="gs-a" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#f58fe6"/><stop offset="1" stop-color="#c13fcf"/></linearGradient></defs><g filter="url(#gs-s)"><rect x="70" y="40" width="170" height="160" rx="22" fill="url(#gs-b)"/></g><rect x="146" y="58" width="24" height="7" rx="3.5" fill="#e3b6e8"/><rect x="174" y="58" width="24" height="7" rx="3.5" fill="#e3b6e8"/><rect x="202" y="58" width="24" height="7" rx="3.5" fill="#e3b6e8"/><rect x="146" y="74" width="24" height="26" rx="6" fill="#ffffff"/><rect x="146" y="106" width="24" height="26" rx="6" fill="#ffffff"/><rect x="146" y="138" width="24" height="26" rx="6" fill="#ffffff"/><rect x="174" y="74" width="24" height="26" rx="6" fill="url(#gs-a)"/><rect x="174" y="106" width="24" height="26" rx="6" fill="#ffffff"/><rect x="202" y="74" width="24" height="26" rx="6" fill="#ffffff"/><circle cx="214" cy="87" r="5" fill="#3dd68c"/><rect x="202" y="106" width="24" height="26" rx="6" fill="#ffffff"/><circle cx="214" cy="119" r="5" fill="#3dd68c"/><g filter="url(#gs-s)"><rect x="14" y="70" width="124" height="124" rx="30" fill="url(#gs-t)"/><rect x="14" y="70" width="124" height="124" rx="30" fill="url(#gs-g)"/><rect x="15.5" y="71.5" width="121" height="121" rx="28" fill="none" stroke="#fff" stroke-opacity="0.18" stroke-width="2"/><g transform="translate(76.0 132.0)"><rect x="-2.5" y="-38" width="5" height="12" rx="2.5" fill="#ffffff"/><circle cx="0" cy="-40" r="6" fill="#ffffff"/><rect x="-42" y="-6" width="8" height="20" rx="4" fill="#ffffff"/><rect x="34" y="-6" width="8" height="20" rx="4" fill="#ffffff"/><rect x="-32" y="-26" width="64" height="54" rx="16" fill="#ffffff"/><circle cx="-12" cy="-2" r="7" fill="#b02cc4"/><circle cx="12" cy="-2" r="7" fill="#b02cc4"/><rect x="-11" y="14" width="22" height="5" rx="2.5" fill="#b02cc4"/></g></g></svg>`;

const WILD_OS_MARK = `<svg aria-hidden="true" width="22" height="22" viewBox="0 0 100 100"><rect x="2" y="2" width="96" height="96" rx="23" fill="#1b1d22"></rect><svg x="13" y="13" width="74" height="74" viewBox="18 -10.5 150 150"><defs><linearGradient id="wos-m" gradientUnits="userSpaceOnUse" x1="0" y1="17" x2="0" y2="113"><stop offset="0" stop-color="#b4caff"></stop><stop offset="0.5" stop-color="#7d97ec"></stop><stop offset="1" stop-color="#f0a3ae"></stop></linearGradient></defs><path d="M37 17 L50.34 40 L64.75 64.84 L79.16 40 L92.5 17 L105.84 40 L134.26 89 L120.76 112.28 L92.5 63.55 L64.91 111.12 L23.66 40Z" fill="url(#wos-m)"></path><path d="M148.5 17 L162 40 L148.5 63 L135 40Z" fill="url(#wos-m)"></path></svg></svg>`;

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function fontFace(fontUrl: string | null): string {
  const sources = [
    ...(fontUrl ? [`url("${fontUrl}") format("truetype")`] : []),
    `local("Albert Sans")`,
  ].join(", ");
  return `@font-face{font-family:"Albert Sans";src:${sources};font-weight:100 900;font-style:normal;font-display:block}`;
}

const STYLES = `
:root{
  --text:#ffffff;--muted:rgba(255,255,255,0.786);--subtle:rgba(255,255,255,0.545);
  --track:rgba(255,255,255,0.10);--edge:rgba(255,255,255,0.09);
  --surface:linear-gradient(160deg,#202127 0%,#17181c 60%,#121317 100%);
  --button:rgba(255,255,255,0.051);--button-hover:rgba(255,255,255,0.084);--button-edge:rgba(255,255,255,0.093);
  --link:#8fb4ff;
}
:root[data-theme="light"]{
  --text:rgba(0,0,0,0.896);--muted:rgba(0,0,0,0.606);--subtle:rgba(0,0,0,0.446);
  --track:rgba(0,0,0,0.08);--edge:rgba(0,0,0,0.08);
  --surface:linear-gradient(160deg,#fbfbfb 0%,#f4f4f4 60%,#ededed 100%);
  --button:rgba(255,255,255,0.72);--button-hover:rgba(255,255,255,0.9);--button-edge:rgba(0,0,0,0.073);
  --link:#3563d8;
}
html,body{margin:0;padding:0;width:${SPLASH_WIDTH}px;height:${SPLASH_HEIGHT}px;overflow:hidden;background:transparent}
body{font-family:"Albert Sans",system-ui,sans-serif;letter-spacing:-0.006em;-webkit-font-smoothing:antialiased;user-select:none;cursor:default}
.card{position:relative;width:${SPLASH_WIDTH}px;height:${SPLASH_HEIGHT}px;overflow:hidden;border-radius:16px;color:var(--text);
  background:radial-gradient(420px 260px at 0% 0%,rgba(232,121,249,0.16),rgba(232,121,249,0) 72%),radial-gradient(360px 220px at 100% 100%,rgba(232,121,249,0.06),rgba(232,121,249,0) 72%),var(--surface);
  box-shadow:inset 0 0 0 1px var(--edge);-webkit-app-region:drag;opacity:1;transition:opacity var(--fade,200ms) ease}
.card.fading{opacity:0}
.icon{position:absolute;left:36px;top:34px}
.icon svg{display:block}
.os{position:absolute;right:40px;top:44px;display:flex;align-items:center;gap:8px;font-size:13px;font-weight:550;color:var(--muted);white-space:nowrap}
.os[hidden]{display:none}
.title{position:absolute;left:40px;top:136px;display:flex;flex-direction:column;gap:6px;width:${BAR_WIDTH}px}
.name{font-size:36px;font-weight:550;letter-spacing:-0.015em;white-space:nowrap}
.status{font-size:14px;color:var(--muted);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.notes{position:absolute;left:40px;right:40px;top:238px;display:flex;justify-content:space-between;font-size:12px;color:var(--subtle);white-space:nowrap}
.actions{position:absolute;right:40px;top:226px;display:none;align-items:center;gap:16px;-webkit-app-region:no-drag}
.failed .notes{display:none}
.failed .actions{display:flex}
.link{border:0;padding:0;background:none;font:inherit;font-size:13px;font-weight:550;letter-spacing:inherit;color:var(--link);cursor:pointer}
.link:hover{text-decoration:underline}
.button{height:32px;padding:0 16px;border-radius:6px;border:1px solid var(--button-edge);background:var(--button);color:var(--text);font:inherit;font-size:13px;font-weight:550;letter-spacing:inherit;cursor:pointer;white-space:nowrap}
.button:hover{background:var(--button-hover)}
.link:focus-visible,.button:focus-visible{outline:2px solid var(--link);outline-offset:2px}
.track{position:absolute;left:40px;top:270px;width:${BAR_WIDTH}px;height:4px;border-radius:2px;background:var(--track);overflow:hidden}
.segment{position:absolute;left:0;top:0;width:${SEGMENT_WIDTH}px;height:4px;border-radius:2px;background:linear-gradient(90deg,#9333ea,#e879f9);
  animation:glide 1.6s cubic-bezier(0.45,0,0.55,1) infinite}
.failed .segment{display:none}
@keyframes glide{from{transform:translateX(-${SEGMENT_WIDTH}px)}to{transform:translateX(${BAR_WIDTH}px)}}
.still .segment{animation:none;transform:translateX(${(BAR_WIDTH - SEGMENT_WIDTH) / 2}px)}
.still .card{transition:none}
@media (prefers-reduced-motion: reduce){
  .segment{animation:none;transform:translateX(${(BAR_WIDTH - SEGMENT_WIDTH) / 2}px)}
  .card{transition:none}
}
`;

// Runs inside the sandboxed splash page: it only applies what the main process sends and
// reports the two buttons back through the preload bridge.
const SCRIPT = `
(function(){
  var root=document.documentElement;
  var card=document.querySelector(".card");
  var status=document.querySelector(".status");
  var bridge=window.gangerSplash;
  function text(selector,value){var el=document.querySelector(selector);if(el&&typeof value==="string")el.textContent=value;}
  function apply(update){
    if(update.theme==="light"||update.theme==="dark")root.setAttribute("data-theme",update.theme);
    if(typeof update.reducedMotion==="boolean")root.classList.toggle("still",update.reducedMotion);
    var c=update.content;
    if(c){
      root.setAttribute("lang",c.locale);
      status.textContent=c.status;
      root.classList.toggle("failed",!!c.failed);
      text(".note-start",c.noteStart);text(".note-end",c.noteEnd);
      text(".close",c.close);text(".details",c.showDetails);
      if(c.failed){var close=document.querySelector(".close");if(close&&document.activeElement!==close)close.focus();}
    }
    if(typeof update.fadeMs==="number"){
      card.style.setProperty("--fade",update.fadeMs+"ms");
      card.classList.add("fading");
    }
  }
  if(bridge){
    bridge.onUpdate(apply);
    document.querySelector(".close").addEventListener("click",function(){bridge.close();});
    document.querySelector(".details").addEventListener("click",function(){bridge.showDetails();});
    document.addEventListener("keydown",function(event){if(event.key==="Escape"&&root.classList.contains("failed"))bridge.close();});
  }
})();
`;

export function buildSplashHtml(input: SplashPageInput): string {
  const { content } = input;
  const rootClasses = [content.failed ? "failed" : "", input.reducedMotion ? "still" : ""]
    .filter(Boolean)
    .join(" ");
  return `<!doctype html>
<html lang="${escapeHtml(content.locale)}" data-theme="${input.theme}" class="${rootClasses}">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; font-src data:; img-src data:">
<title>Ganger</title>
<style>${fontFace(input.fontUrl)}${STYLES}</style>
</head>
<body>
<div class="card" role="status" aria-live="polite">
<div class="icon">${GANGER_ICON}</div>
<div class="os"${input.onWildOs ? "" : " hidden"}>${WILD_OS_MARK}Wild OS</div>
<div class="title"><span class="name">Ganger</span><span class="status" dir="auto">${escapeHtml(content.status)}</span></div>
<div class="notes"><span class="note-start" dir="auto">${escapeHtml(content.noteStart)}</span><span class="note-end" dir="auto">${escapeHtml(content.noteEnd)}</span></div>
<div class="actions"><button type="button" class="link details">${escapeHtml(content.showDetails)}</button><button type="button" class="button close">${escapeHtml(content.close)}</button></div>
<span class="track" aria-hidden="true"><span class="segment"></span></span>
</div>
<script>${SCRIPT}</script>
</body>
</html>`;
}
