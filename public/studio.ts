import { S, canvas, colorForSystem, copyText, systemLabel } from "./state.js";
import { api } from "./endpoint.js";
import { build } from "./city.js";
import { centerView } from "./meshes.js";
import { pickFile } from "./boxes.js";
import { fileBreaches, fileLeaning, stepIntoZone, zoneAt, zoneBrief } from "./zones.js";
import { escapeHtml, flashNote, makePort, placeFilePath, select, selectFile } from "./panels.js";
import { showNeighbourhood } from "./neighbourhood.js";
import { isChatAvailable, sendPromptToChat } from "./chat.js";

interface ScopeChip
{
  key: string;
  kind: "zone" | "file" | "breach";
  label: string;
  color: string;
  context: string;
}

interface PieAction
{
  label: string;
  title: string;
  tone?: string;
  run: () => void | Promise<void>;
}

const bar = document.getElementById("studio-bar") as HTMLFormElement | null;
const chipTray = document.getElementById("studio-chips") as HTMLElement | null;
const input = document.getElementById("studio-input") as HTMLInputElement | null;
const sendBtn = document.getElementById("studio-send") as HTMLButtonElement | null;
const copyBtn = document.getElementById("studio-copy") as HTMLButtonElement | null;
const clearBtn = document.getElementById("studio-clear") as HTMLButtonElement | null;

const pie = document.getElementById("pie-menu") as HTMLElement | null;
const pieCenter = document.getElementById("pie-center") as HTMLElement | null;
const pieSlices = pie ? [...pie.querySelectorAll<HTMLButtonElement>("[data-pie]")] : [];

const scope: ScopeChip[] = [];
let pieActions: PieAction[] = [];
let suppressTapUntil = 0;

function syncBar(): void
{
  if (!bar || !chipTray || !input || !clearBtn) return;
  chipTray.hidden = scope.length === 0;
  chipTray.innerHTML = scope.map((chip) =>
    '<span class="schip" style="--sc:' + chip.color + '" title="' + escapeHtml(chip.context) + '">' +
      '<i class="sdot" aria-hidden="true"></i><span>' + escapeHtml(chip.label) + "</span>" +
      '<button type="button" data-unpin="' + escapeHtml(chip.key) + '" aria-label="Remove scope">×</button>' +
    "</span>").join("");
  const hasAny = scope.length > 0 || input.value.trim() !== "";
  clearBtn.hidden = !hasAny;
  if (sendBtn) sendBtn.hidden = !isChatAvailable();
  document.body.classList.toggle("studio-active", hasAny);
}

function pinChip(chip: ScopeChip, toggle = false): void
{
  const index = scope.findIndex((item) => item.key === chip.key);
  if (index >= 0)
  {
    if (toggle) scope.splice(index, 1);
    else scope[index] = chip;
  }
  else
  {
    scope.push(chip);
  }
  syncBar();
}

export function pinZoneScope(name: string, toggle = false): void
{
  pinChip({
    key: "zone:" + name,
    kind: "zone",
    label: "Zone: " + systemLabel(name),
    color: colorForSystem(name),
    context: zoneBrief(name),
  }, toggle);
}

export function pinFileScope(path: string, toggle = false): void
{
  const sys = S.FILE_SYSTEMS.get(path) ?? "";
  const layer = S.FILE_LAYERS.get(path) ?? "";
  const summary = S.FILE_SUMMARIES.get(path) ?? "";
  const context = "File \"" + path + "\"" + (sys ? " (zone: " + sys : "") + (layer ? (sys ? ", layer: " : " (layer: ") + layer : "") + (sys || layer ? ")" : "") +
    (summary ? ": " + summary : "");
  pinChip({
    key: "file:" + path,
    kind: "file",
    label: path.split("/").pop() ?? path,
    color: sys ? colorForSystem(sys) : "#58a6ff",
    context,
  }, toggle);
}

export function pinBreachScope(zone: string, importer: string, imported: string): void
{
  const context = "Breach into \"" + zone + "\": " + importer + " imports " + imported + ", bypassing the zone's declared ports.";
  pinChip({
    key: "breach:" + importer + "->" + imported,
    kind: "breach",
    label: "⚠ " + (importer.split("/").pop() ?? importer) + " → " + (imported.split("/").pop() ?? imported),
    color: "#ff5c5c",
    context,
  }, false);
}

function assemblePrompt(): string
{
  const text = input?.value.trim() ?? "";
  const extras: string[] = [];
  if (scope.length > 0)
  {
    extras.push(...scope.map((chip) => chip.context.trim()));
  }
  else if (text !== "")
  {
    if (S.localZone !== null) extras.push(zoneBrief(S.localZone).trim());
  }
  if (!text && extras.length === 0) return "";
  const lead = text || "Review the scoped architecture below and propose targeted improvements:";
  return extras.length > 0 ? lead + "\n\nScope:\n" + extras.join("\n\n") : lead;
}

async function copyScopePrompt(): Promise<void>
{
  const prompt = assemblePrompt();
  if (!prompt) { flashNote("Pin a zone or file, or type a prompt first."); return; }
  await copyText(prompt);
  flashNote("Copied prompt with scoped context.");
}

async function submitScopePrompt(): Promise<void>
{
  const prompt = assemblePrompt();
  if (!prompt) return;
  if (isChatAvailable() && await sendPromptToChat(prompt))
  {
    if (input) input.value = "";
    syncBar();
    return;
  }
  await copyText(prompt);
  flashNote("Copied prompt with scoped context.");
}

async function toggleWallLock(zone: string): Promise<void>
{
  const nextLocked = !S.LOCKED_SYSTEMS.has(zone);
  const patch = { systems: { [zone]: { locked: nextLocked ? true : null } } };
  try
  {
    const response = await fetch(api("architecture"), { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(patch) });
    if (response.ok) return;
  }
  catch { /* fallback below when read only */ }
  await copyText((nextLocked ? "Lock" : "Unlock") + " walls of zone \"" + zone + "\": apply " + JSON.stringify(patch) + ".");
  flashNote("This map is read only here, so the lock change was copied as a request.");
}

function hidePie(): void
{
  if (!pie) return;
  pie.hidden = true;
  pieActions = [];
}

function showPie(clientX: number, clientY: number, title: string, color: string, actions: PieAction[]): void
{
  if (!pie || !pieCenter) return;
  pieActions = actions;
  const cx = Math.max(140, Math.min(window.innerWidth - 140, clientX));
  const cy = Math.max(94, Math.min(window.innerHeight - 94, clientY));
  pie.style.left = cx + "px";
  pie.style.top = cy + "px";
  pieCenter.textContent = title;
  pieCenter.style.borderColor = color;
  pieSlices.forEach((button, index) =>
  {
    const action = actions[index];
    if (!action) { button.hidden = true; return; }
    button.hidden = false;
    button.textContent = action.label;
    button.title = action.title;
    button.dataset.tone = action.tone ?? "";
  });
  pie.hidden = false;
}

function openPieAtClient(clientX: number, clientY: number): boolean
{
  if (!canvas || S.conceptZoom) return false;
  const rect = canvas.getBoundingClientRect();
  const x = clientX - rect.left;
  const y = clientY - rect.top;

  const zone = zoneAt(x, y);
  if (zone !== null)
  {
    const locked = S.LOCKED_SYSTEMS.has(zone);
    const ghostOnly = S.PLANNED_ZONES.has(zone) && !S.SYSTEMS.includes(zone);
    showPie(clientX, clientY, systemLabel(zone), colorForSystem(zone), [
      {
        label: "Step in",
        title: "Step inside this zone",
        run: () => { if (stepIntoZone(zone)) { select(-1); build(); centerView(false); } },
      },
      {
        label: "+ Scope",
        title: "Pin this zone to the prompt bar",
        run: () => { pinZoneScope(zone); input?.focus(); },
      },
      {
        label: ghostOnly ? "Focus" : locked ? "Unlock walls" : "Lock walls",
        title: ghostOnly ? "Step in and inspect planned files" : locked ? "Set zone walls to soft" : "Lock zone walls so off-port imports fail",
        tone: locked ? "" : "warn",
        run: () => { if (ghostOnly) { if (stepIntoZone(zone)) { select(-1); build(); centerView(false); } } else void toggleWallLock(zone); },
      },
      {
        label: "Copy scope",
        title: "Copy zone context for an assistant",
        run: async () => { await copyText(zoneBrief(zone)); flashNote("Copied zone scope."); },
      },
    ]);
    return true;
  }

  const hit = pickFile(x, y);
  if (hit)
  {
    const path = hit.path;
    const name = path.split("/").pop() ?? path;
    const breaches = fileBreaches(path);
    if (breaches.length > 0)
    {
      const breach = breaches[0]!;
      showPie(clientX, clientY, name, "#ff5c5c", [
        {
          label: "Make port",
          title: "Declare this file as an inbound port of its zone",
          tone: "good",
          run: () => makePort(path),
        },
        {
          label: "Reroute",
          title: "Pin this breach and draft a reroute instruction",
          tone: "warn",
          run: () =>
          {
            pinBreachScope(breach.into, breach.importer, breach.imported);
            if (input)
            {
              input.value = "Reroute " + breach.importer + " through an inbound port of " + breach.into + " instead of importing " + breach.imported + " directly.";
              input.focus();
              syncBar();
            }
          },
        },
        {
          label: "Open blocks",
          title: "Inspect this file's declarations",
          run: () => selectFile(hit.node, hit.file),
        },
        {
          label: "Neighbours",
          title: "Isolate files imported by or importing this file",
          run: () => showNeighbourhood(path),
        },
      ]);
      return true;
    }

    const toward = fileLeaning(path);
    const home = S.FILE_SYSTEMS.get(path) ?? "";
    const alreadyPort = home !== "" && (S.SYSTEM_PORTS.get(home)?.has(path) ?? false);
    showPie(clientX, clientY, name, home ? colorForSystem(home) : "#58a6ff", [
      {
        label: "Open blocks",
        title: "Inspect this file's declarations",
        run: () => selectFile(hit.node, hit.file),
      },
      {
        label: "+ Scope",
        title: "Pin this file to the prompt bar",
        run: () => { pinFileScope(path); input?.focus(); },
      },
      home && S.zones && !alreadyPort
        ? {
            label: "Make port",
            title: "Declare this file as an inbound port of " + systemLabel(home),
            tone: "good",
            run: () => makePort(path),
          }
        : {
            label: "Neighbours",
            title: "Isolate files imported by or importing this file",
            run: () => showNeighbourhood(path),
          },
      toward !== null
        ? {
            label: "Move → " + systemLabel(toward),
            title: "Move this file in the architecture file toward " + systemLabel(toward),
            tone: "good",
            run: () => placeFilePath(path, { system: toward }),
          }
        : {
            label: "Copy path",
            title: "Copy repository-relative file path",
            run: async () => { await copyText(path); flashNote("Copied " + path); },
          },
    ]);
    return true;
  }
  return false;
}

export function studioTap(x: number, y: number): boolean
{
  if (S.conceptZoom) return false;
  const zone = zoneAt(x, y);
  if (zone !== null) { pinZoneScope(zone, true); return true; }
  const hit = pickFile(x, y);
  if (hit) { pinFileScope(hit.path, true); return true; }
  return false;
}

export function consumePieTap(): boolean
{
  if (pie && !pie.hidden) { hidePie(); return true; }
  if (performance.now() < suppressTapUntil) return true;
  return false;
}

bar?.addEventListener("submit", (event) => { event.preventDefault(); void submitScopePrompt(); });
copyBtn?.addEventListener("click", () => { void copyScopePrompt(); });
clearBtn?.addEventListener("click", () => { scope.length = 0; if (input) input.value = ""; syncBar(); });
input?.addEventListener("input", syncBar);
chipTray?.addEventListener("click", (event) =>
{
  const button = (event.target as HTMLElement).closest<HTMLElement>("[data-unpin]");
  if (!button) return;
  const index = scope.findIndex((chip) => chip.key === button.dataset.unpin);
  if (index >= 0) { scope.splice(index, 1); syncBar(); }
});

document.getElementById("info-body")?.addEventListener("click", (event) =>
{
  const target = event.target as HTMLElement;
  const zoneBtn = target.closest<HTMLElement>("[data-pin-zone]");
  if (zoneBtn) { pinZoneScope(zoneBtn.dataset.pinZone!); return; }
  const fileBtn = target.closest<HTMLElement>("[data-pin-file]");
  if (fileBtn) { pinFileScope(fileBtn.dataset.pinFile!); return; }
  const breachBtn = target.closest<HTMLElement>("[data-pin-breach]");
  if (breachBtn)
  {
    const [zone, importer, imported] = breachBtn.dataset.pinBreach!.split("\u0000");
    if (zone && importer && imported) pinBreachScope(zone, importer, imported);
  }
});

pie?.addEventListener("click", (event) =>
{
  const slice = (event.target as HTMLElement).closest<HTMLElement>("[data-pie]");
  if (!slice) return;
  const action = pieActions[Number(slice.dataset.pie)];
  hidePie();
  if (action) void action.run();
});

let rightStart: { x: number; y: number } | null = null;
let touchTimer = 0;
let touchStart: { x: number; y: number } | null = null;

canvas.addEventListener("pointerdown", (event) =>
{
  if (event.button === 2)
  {
    rightStart = { x: event.clientX, y: event.clientY };
    return;
  }
  rightStart = null;
  if (event.pointerType !== "mouse" && event.isPrimary)
  {
    touchStart = { x: event.clientX, y: event.clientY };
    clearTimeout(touchTimer);
    touchTimer = window.setTimeout(() =>
    {
      if (!touchStart) return;
      if (openPieAtClient(touchStart.x, touchStart.y)) suppressTapUntil = performance.now() + 500;
      touchStart = null;
    }, 500);
  }
});

canvas.addEventListener("pointermove", (event) =>
{
  if (rightStart && Math.hypot(event.clientX - rightStart.x, event.clientY - rightStart.y) > 6) rightStart = null;
  if (touchStart && Math.hypot(event.clientX - touchStart.x, event.clientY - touchStart.y) > 10)
  {
    clearTimeout(touchTimer);
    touchStart = null;
  }
});

for (const type of ["pointerup", "pointercancel"])
{
  canvas.addEventListener(type, () => { clearTimeout(touchTimer); touchStart = null; });
}

canvas.addEventListener("contextmenu", (event) =>
{
  if (!rightStart) return;
  const moved = Math.hypot(event.clientX - rightStart.x, event.clientY - rightStart.y) > 6;
  rightStart = null;
  if (!moved && openPieAtClient(event.clientX, event.clientY)) event.preventDefault();
});

document.addEventListener("pointerdown", (event) =>
{
  if (pie && !pie.hidden && !pie.contains(event.target as Node))
  {
    suppressTapUntil = performance.now() + 450;
    hidePie();
  }
});

document.addEventListener("keydown", (event) =>
{
  if (event.key === "Escape" && pie && !pie.hidden)
  {
    hidePie();
    event.preventDefault();
    event.stopPropagation();
  }
}, true);

window.addEventListener("codespace:built", syncBar);
syncBar();
