const css = `
body.design-zoom #labels { display: block; }
body.design-zoom #labels > *:not(#layer-gauge) { display: none; }
#design-labels > .cp-roof { z-index: 2; pointer-events: none; width: 84px; white-space: normal; text-align: center; padding: 0; border: 0; background: none;
  font: 700 9.5px ui-sans-serif, system-ui, sans-serif; letter-spacing: .02em; line-height: 1.15; text-transform: uppercase; color: #d7e6f7; text-shadow: 0 1px 2px #0b1220; }
#design-labels > .cp-roof:hover, #design-labels > .cp-roof.hot { color: #ffffff; text-shadow: 0 0 8px #3fe0ff; }
#design-labels > .cp-roof.faded, #design-labels > .cp-badge.faded { opacity: .35; }
#design-labels > .cp-roof.ghost { opacity: .15; }
#design-labels > .cp-tray { z-index: 1; pointer-events: none; padding: 2px 4px; border: 0; background: none;
  font: 700 12px ui-sans-serif, system-ui, sans-serif; letter-spacing: .32em; text-transform: uppercase; color: var(--c, #7aa7d6); text-shadow: 0 1px 3px #070b14; transform-origin: center; }
/* A narrow canvas packs the trays together, so the names shrink, and any that would still collide
   is culled by the label claimer rather than drawn over its neighbour. */
@media (max-width: 900px)
{
  #design-labels > .cp-tray { font-size: 10px; letter-spacing: .18em; }
}
#design-labels > .cp-tray.culled, #design-labels > .cp-roof.culled { opacity: 0; }
#design-labels > .cp-tray.faded { opacity: .35; }
#design-labels > .cp-data { z-index: 2; pointer-events: none; padding: 1px 4px; border: 0; background: none;
  font: 700 9.5px ui-sans-serif, system-ui, sans-serif; letter-spacing: .02em; text-transform: uppercase; color: #e3b341; opacity: .55; }
#design-labels > .cp-data.lit { opacity: 1; text-shadow: 0 0 8px rgba(227,179,65,.7); }
#design-labels > .cp-data.culled { opacity: 0; pointer-events: none; }
#design-labels > .cp-data.ghost { opacity: .15; }
#design-labels > .cp-roof.quiet, #design-labels > .cp-data.quiet { opacity: 0; pointer-events: none; }
#design-labels > .cp-roof.blocked, #design-labels > .cp-data.blocked { pointer-events: none; }
#design-labels > .cp-port { z-index: 2; pointer-events: none; font: 700 9px ui-sans-serif, system-ui, sans-serif; letter-spacing: .08em; color: #e3b341; text-shadow: 0 1px 2px #070b14; }
#design-labels > .cp-badge { z-index: 2; pointer-events: none; padding: 0 5px; border-radius: 6px; border: 1px solid #f0a020; background: rgba(60,38,6,.92); color: #ffc65a;
  font: 700 9px ui-sans-serif, system-ui, sans-serif; letter-spacing: .04em; }
#design-labels > .cp-file { z-index: 3; pointer-events: auto; cursor: pointer; display: flex; flex-direction: column; align-items: center; gap: 1px; padding: 0; border: 0; background: none; }
#design-labels > .cp-file span.name { padding: 1px 6px; border-radius: 4px; border: 1px solid rgba(63,224,255,.55); background: rgba(8,14,26,.92); color: #e6edf3;
  font: 600 11px ui-monospace, SFMono-Regular, Menlo, monospace; }
#design-labels > .cp-file:hover span.name { border-color: #3fe0ff; color: #fff; }
#design-labels > .cp-file.culled { opacity: 0; pointer-events: none; }
#design-labels > .cp-file.changed span.name { border-color: #f0a020; }
#design-labels > .cp-file span.chg { padding: 0 5px; border-radius: 6px; border: 1px solid #f0a020; background: rgba(60,38,6,.92); color: #ffc65a;
  font: 700 8px ui-sans-serif, system-ui, sans-serif; letter-spacing: .08em; }
.op-rules { margin: 10px 0 0; padding: 0; list-style: none; color: #8b98a8; font-size: 11.5px; }
.op-rules li { padding: 2px 0 2px 10px; border-left: 2px solid #1f2a3a; margin-bottom: 3px; }
body.phone #design-labels > .cp-roof { width: 70px; font-size: 9px; }
body.phone #design-labels > .cp-tray { font-size: 9px; letter-spacing: .2em; }
body.phone #design-labels > .cp-data { font-size: 8.5px; }
body.phone #design-labels > .cp-port { display: none; }
`;

const style = document.createElement("style");
style.id = "codespace-style";
style.textContent = css;
document.head.appendChild(style);
