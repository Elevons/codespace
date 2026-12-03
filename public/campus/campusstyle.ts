const css = `
body.concept-zoom #labels { display: block; }
body.concept-zoom #labels > *:not(#layer-gauge) { display: none; }
#concept-labels > .cp-roof { z-index: 2; pointer-events: auto; cursor: pointer; width: 84px; white-space: normal; text-align: center; padding: 0; border: 0; background: none;
  font: 700 9.5px ui-sans-serif, system-ui, sans-serif; letter-spacing: .02em; line-height: 1.15; text-transform: uppercase; color: #d7e6f7; text-shadow: 0 1px 2px #0b1220; }
#concept-labels > .cp-roof:hover, #concept-labels > .cp-roof.hot { color: #ffffff; text-shadow: 0 0 8px #3fe0ff; }
#concept-labels > .cp-roof.faded, #concept-labels > .cp-badge.faded { opacity: .35; }
#concept-labels > .cp-roof.ghost { opacity: .15; }
#concept-labels > .cp-tray { z-index: 1; pointer-events: auto; cursor: pointer; padding: 2px 4px; border: 0; background: none;
  font: 700 12px ui-sans-serif, system-ui, sans-serif; letter-spacing: .32em; text-transform: uppercase; color: var(--c, #7aa7d6); text-shadow: 0 1px 3px #070b14; transform-origin: center; }
#concept-labels > .cp-tray:hover { filter: brightness(1.3); }
#concept-labels > .cp-tray.faded { opacity: .35; }
#concept-labels > .cp-data { z-index: 2; pointer-events: auto; cursor: pointer; padding: 1px 4px; border: 0; background: none;
  font: 700 9.5px ui-sans-serif, system-ui, sans-serif; letter-spacing: .02em; text-transform: uppercase; color: #e3b341; opacity: .55; }
#concept-labels > .cp-data.lit { opacity: 1; text-shadow: 0 0 8px rgba(227,179,65,.7); }
#concept-labels > .cp-data.culled { opacity: 0; pointer-events: none; }
#concept-labels > .cp-data.ghost { opacity: .15; }
#concept-labels > .cp-roof.quiet, #concept-labels > .cp-tray.quiet, #concept-labels > .cp-data.quiet { opacity: 0; pointer-events: none; }
#concept-labels > .cp-port { z-index: 2; pointer-events: none; font: 700 9px ui-sans-serif, system-ui, sans-serif; letter-spacing: .08em; color: #e3b341; text-shadow: 0 1px 2px #070b14; }
#concept-labels > .cp-badge { z-index: 2; pointer-events: none; padding: 0 5px; border-radius: 6px; border: 1px solid #f0a020; background: rgba(60,38,6,.92); color: #ffc65a;
  font: 700 9px ui-sans-serif, system-ui, sans-serif; letter-spacing: .04em; }
#concept-labels > .cp-file { z-index: 3; pointer-events: auto; cursor: pointer; display: flex; flex-direction: column; align-items: center; gap: 1px; padding: 0; border: 0; background: none; }
#concept-labels > .cp-file span.name { padding: 1px 6px; border-radius: 4px; border: 1px solid rgba(63,224,255,.55); background: rgba(8,14,26,.92); color: #e6edf3;
  font: 600 11px ui-monospace, SFMono-Regular, Menlo, monospace; }
#concept-labels > .cp-file:hover span.name { border-color: #3fe0ff; color: #fff; }
#concept-labels > .cp-file.culled { opacity: 0; pointer-events: none; }
#concept-labels > .cp-file.changed span.name { border-color: #f0a020; }
#concept-labels > .cp-file span.chg { padding: 0 5px; border-radius: 6px; border: 1px solid #f0a020; background: rgba(60,38,6,.92); color: #ffc65a;
  font: 700 8px ui-sans-serif, system-ui, sans-serif; letter-spacing: .08em; }
.op-rules { margin: 10px 0 0; padding: 0; list-style: none; color: #8b98a8; font-size: 11.5px; }
.op-rules li { padding: 2px 0 2px 10px; border-left: 2px solid #1f2a3a; margin-bottom: 3px; }
body.phone #concept-labels > .cp-roof { width: 70px; font-size: 9px; }
body.phone #concept-labels > .cp-tray { font-size: 9px; letter-spacing: .2em; }
body.phone #concept-labels > .cp-data { font-size: 8.5px; }
body.phone #concept-labels > .cp-port { display: none; }
`;

const style = document.createElement("style");
style.id = "campus-style";
style.textContent = css;
document.head.appendChild(style);
