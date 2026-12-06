import { Emit, On } from "../core/events.js";
import { S, MIN_LAYER_GAP, Render, IsDesign } from "../core/state.js";
import { glow } from "../render/scene.js";
import { Build, Restack } from "../render/city.js";
import { CenterView, RecenterTarget } from "../render/meshes.js";
import { SetAgentFollow, SetAgentOn } from "../render/agent.js";
import type { ColorBy } from "../core/types.js";
import { RefreshGraphAsync } from "./live.js";
import { RenderOutliner } from "./outliner.js";
import { ResetView } from "./shortcuts.js";
import { SetToggleText } from "./toggle.js";

// The spread slider: the gap between layer planes. It only shows when the repository has layers.
// Only heights move with the gap, so it re-stacks the boxes in place instead of rebuilding the
// city, and a burst of slider events redraws once per frame at most.
const spreadSlider = document.getElementById("spread") as HTMLInputElement;
spreadSlider.min = String(MIN_LAYER_GAP);
let spreadFrame = 0;
spreadSlider.addEventListener("input", () =>
{
  S.layerGap = Number(spreadSlider.value);
  // The design view reads the gap on its own each frame, so there is no city to re-stack here.
  if (IsDesign())
  {
    return;
  }
  if (spreadFrame !== 0)
  {
    return;
  }
  spreadFrame = requestAnimationFrame(() =>
  {
    spreadFrame = 0;
    Restack();
    RecenterTarget();
  });
});

// What the boxes are coloured by: role, layer, folder, size, or recent changes.
const colorSelect = document.getElementById("colorby") as HTMLSelectElement;
colorSelect.addEventListener("change", () =>
{
  // Choosing History opens its tab, whose scrubber highlights the files each commit touched on top
  // of whatever colouring is chosen, so the menu goes back to the mode the boxes keep.
  if (colorSelect.value === "history")
  {
    colorSelect.value = S.colorBy;
    Emit("codespace:open-history");
    return;
  }
  S.colorBy = colorSelect.value as ColorBy;
  Render();
});

// Bloom is the page's only post-processing pass; switching it off removes its cost entirely.
// A software renderer starts with it off, and the button still lets that be changed.
const glowButton = document.getElementById("glow") as HTMLButtonElement;
function SetGlow(on: boolean): void
{
  glow.isEnabled = on;
  SetToggleText(glowButton, "Glow", on ? "on" : "off");
  glowButton.classList.toggle("on", on);
}
glowButton.addEventListener("click", () => SetGlow(!glow.isEnabled));
SetGlow(glow.isEnabled);

// The two view toggles that used to live in the bottom bar.
const extrasBox = document.getElementById("opt-extras") as HTMLInputElement;
extrasBox.addEventListener("change", () =>
{
  S.extrasShown = extrasBox.checked;
  S.outliner.shownExtraFolders.clear();
  Build();
  CenterView(false);
  RenderOutliner();
});
const ingestedBox = document.getElementById("opt-ingested") as HTMLInputElement;
ingestedBox.addEventListener("change", () =>
{
  S.ingestOnly = ingestedBox.checked;
  ApplyIngestToggle();
  void RefreshGraphAsync(true);
});

// Whether the map may glide the camera to what is chosen. Off by default, since a map that moves
// on its own is hard to read; the Reset and frame commands still answer.
const followBox = document.getElementById("opt-follow") as HTMLInputElement;
try { followBox.checked = S.followCamera = localStorage.getItem("codespace.camera-follow") === "1"; } catch { followBox.checked = S.followCamera; }
followBox.addEventListener("change", () =>
{
  S.followCamera = followBox.checked;
  if (!followBox.checked)
  {
    S.camGoal = null;
  }
  try { localStorage.setItem("codespace.camera-follow", followBox.checked ? "1" : "0"); } catch { /* a private window keeps the choice for this page only */ }
});

const viewAgentOn = document.getElementById("view-agent-on") as HTMLInputElement;
const viewAgentFollow = document.getElementById("view-agent-follow") as HTMLInputElement;
function SyncAgentRow(): void
{
  viewAgentFollow.disabled = !S.agentOn;
  viewAgentFollow.parentElement!.style.opacity = S.agentOn ? "" : "0.5";
}
viewAgentOn.checked = S.agentOn;
viewAgentFollow.checked = S.agentFollow;
viewAgentOn.addEventListener("change", () => { SetAgentOn(viewAgentOn.checked); SyncAgentRow(); });
viewAgentFollow.addEventListener("change", () => SetAgentFollow(viewAgentFollow.checked));
SyncAgentRow();

function SetSpin(on: boolean): void
{
  S.autoSpin = on;
  const spinButton = document.getElementById("spin") as HTMLButtonElement;
  SetToggleText(spinButton, "Spin", on ? "on" : "off");
  spinButton.classList.toggle("on", on);
}
document.getElementById("spin")!.addEventListener("click", () => SetSpin(!S.autoSpin));
document.getElementById("reset")!.addEventListener("click", ResetView);
// Choosing something on the map stops the spin, so the page's button stays truthful.
On("codespace:spin", () => SetSpin(S.autoSpin));

// While a big repository is only partly described, only the described files are drawn, so the
// map stays quick. This shows everything, or goes back to the described files.
function ApplyIngestToggle(): void
{
  ingestedBox.checked = S.ingestOnly;
}
On("codespace:built", ApplyIngestToggle);
ApplyIngestToggle();

export { SetSpin };
