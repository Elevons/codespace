import { S, V3, camera, canvas, colorForSystem, glowMaterial, layerRank, materialFor, scene, systemLabel } from "./state.js";
import { makeSilhouetteMesh } from "./boxes.js";
import { build } from "./city.js";
import { centerView } from "./meshes.js";
import { drawZones, zoneFileSpot } from "./zones.js";
import { movieStations } from "./rules.js";
import { setSpin } from "./controls.js";
import { escapeHtml, flashNote, select } from "./panels.js";
import type { MovieStation } from "./types.js";

const TraceKey = "__trace__";

const movieBtn = document.getElementById("movie-btn") as HTMLButtonElement | null;
const movieBar = document.getElementById("movie-bar") as HTMLElement | null;
const opSelect = document.getElementById("movie-op") as HTMLSelectElement | null;
const prevBtn = document.getElementById("movie-prev") as HTMLButtonElement | null;
const playBtn = document.getElementById("movie-play") as HTMLButtonElement | null;
const stepBtn = document.getElementById("movie-step") as HTMLButtonElement | null;
const scrubInput = document.getElementById("movie-scrub") as HTMLInputElement | null;
const countEl = document.getElementById("movie-count") as HTMLElement | null;
const followBtn = document.getElementById("movie-follow") as HTMLButtonElement | null;
const unfoldBtn = document.getElementById("movie-unfold") as HTMLButtonElement | null;
const closeBtn = document.getElementById("movie-close") as HTMLButtonElement | null;
const overlay = document.getElementById("movie-labels") as HTMLElement | null;

let stationMeshes: BABYLON.Mesh[] = [];
let spineMeshes: BABYLON.Mesh[] = [];
let arcSegments: BABYLON.Vector3[][] = [];
let packetMesh: BABYLON.Mesh | null = null;
let ringMesh: BABYLON.Mesh | null = null;
let stationBadges: HTMLElement[] = [];

let lastUnfold = -1;
let lastGap = -1;
let lastActive = -1;
let lastPlaying: boolean | null = null;

function ease(t: number): number
{
  const c = Math.max(0, Math.min(1, t));
  return c * c * (3 - 2 * c);
}

function quadPoint(from: BABYLON.Vector3, mid: BABYLON.Vector3, to: BABYLON.Vector3, t: number): BABYLON.Vector3
{
  const u = 1 - t;
  return new V3(
    u * u * from.x + 2 * u * t * mid.x + t * t * to.x,
    u * u * from.y + 2 * u * t * mid.y + t * t * to.y,
    u * u * from.z + 2 * u * t * mid.z + t * t * to.z);
}

function spineArc(from: BABYLON.Vector3, to: BABYLON.Vector3): BABYLON.Vector3[]
{
  const dist = V3.Distance(from, to);
  const lift = dist > 0.2 ? 0.65 + dist * 0.14 : 0.25;
  const mid = new V3((from.x + to.x) / 2, Math.max(from.y, to.y) + lift, (from.z + to.z) / 2);
  const pts: BABYLON.Vector3[] = [];
  for (let step = 0; step <= 14; step++) pts.push(quadPoint(from, mid, to, step / 14));
  return pts;
}

function stationsFor(name: string): { title: string; summary: string; stations: MovieStation[] } | null
{
  if (name === TraceKey)
  {
    if (!S.trace || S.trace.paths.length === 0) return null;
    const steps = S.trace.paths.map((path, index) => ({
      text: S.trace!.notes[index] || (path.split("/").pop() ?? path),
      files: [path],
    }));
    const stations = movieStations({ files: S.trace.paths, reads: [], writes: [], steps }, {}, S.FILE_SYSTEMS, S.FILE_LAYERS, S.FILE_TAGS);
    return stations.length > 0 ? { title: S.trace.title || "Traced flow", summary: S.trace.note, stations } : null;
  }
  const op = S.CONCEPTS.operations[name];
  if (!op) return null;
  const stations = movieStations(op, S.CONCEPTS.data, S.FILE_SYSTEMS, S.FILE_LAYERS, S.FILE_TAGS);
  return stations.length > 0 ? { title: name, summary: op.summary ?? "", stations } : null;
}

function availableNames(): { key: string; label: string }[]
{
  const items: { key: string; label: string }[] = [];
  for (const name of Object.keys(S.CONCEPTS.operations))
  {
    const built = stationsFor(name);
    if (built && built.stations.length > 0) items.push({ key: name, label: name });
  }
  if (S.trace && S.trace.paths.length > 0)
  {
    items.push({ key: TraceKey, label: S.trace.title ? "Trace: " + S.trace.title : "Active trace" });
  }
  return items;
}

export function syncMovieButton(): void
{
  if (!movieBtn) return;
  const items = availableNames();
  movieBtn.hidden = items.length === 0 && S.movie === null;
  const on = S.movie !== null;
  movieBtn.classList.toggle("on", on);
  const tail = movieBtn.querySelector(".state");
  if (tail) tail.textContent = on ? "on" : "off";
}

function disposeMovieMeshes(): void
{
  for (const mesh of stationMeshes) mesh.dispose();
  for (const mesh of spineMeshes) mesh.dispose();
  if (packetMesh) { packetMesh.dispose(); packetMesh = null; }
  if (ringMesh) { ringMesh.dispose(); ringMesh = null; }
  stationMeshes = [];
  spineMeshes = [];
  arcSegments = [];
  stationBadges = [];
  overlay?.replaceChildren();
}

function stationPositions(stations: MovieStation[], unfold: number): BABYLON.Vector3[]
{
  const homes = stations.map((station) =>
  {
    const spot = zoneFileSpot(station.primaryFile);
    if (spot) return new V3(spot.x, spot.y, spot.z);
    const rank = station.layer ? layerRank(station.layer) : 0;
    return new V3(0, Math.max(0, rank) * S.layerGap + 0.55, 0);
  });
  if (unfold <= 1e-4) return homes;
  let sumX = 0, sumZ = 0;
  for (const h of homes) { sumX += h.x; sumZ += h.z; }
  const cx = sumX / Math.max(1, homes.length);
  const cz = sumZ / Math.max(1, homes.length);
  const span = Math.max(8, (homes.length - 1) * 3.4);
  const k = ease(unfold);
  return homes.map((h, i) =>
  {
    const stripX = cx - span / 2 + (homes.length > 1 ? (i / (homes.length - 1)) * span : 0);
    return new V3(h.x + (stripX - h.x) * k, h.y, h.z + (cz - h.z) * k);
  });
}

function rebuildSpines(positions: BABYLON.Vector3[], activeIdx: number): void
{
  for (const mesh of spineMeshes) mesh.dispose();
  spineMeshes = [];
  arcSegments = [];
  for (let i = 0; i < positions.length - 1; i++)
  {
    const pts = spineArc(positions[i]!, positions[i + 1]!);
    arcSegments.push(pts);
    const tube = BABYLON.MeshBuilder.CreateTube("movie-spine-" + i, { path: pts, radius: 0.06, tessellation: 8 }, scene);
    tube.material = i < activeIdx ? glowMaterial("#56d4dd") : materialFor("#445368", 0.55, 0.15);
    tube.isPickable = false;
    spineMeshes.push(tube);
  }
}

function renderBadges(stations: MovieStation[], activeIdx: number): void
{
  if (!overlay) return;
  overlay.hidden = false;
  if (stationBadges.length !== stations.length)
  {
    overlay.replaceChildren();
    stationBadges = stations.map((_station, i) =>
    {
      const card = document.createElement("button");
      card.type = "button";
      card.className = "mcard";
      card.dataset.step = String(i);
      card.addEventListener("click", (event) =>
      {
        event.stopPropagation();
        if (!S.movie) return;
        S.movie.at = i;
        S.movie.playing = false;
        syncTransport();
      });
      overlay.appendChild(card);
      return card;
    });
  }
  stations.forEach((station, i) =>
  {
    const card = stationBadges[i]!;
    const stateCls = i === activeIdx ? " active" : i < activeIdx ? " visited" : " upcoming";
    card.className = "mcard" + stateCls;
    const file = station.primaryFile.split("/").pop() ?? station.primaryFile;
    const zoneTag = station.zone ? " · " + systemLabel(station.zone) : "";
    const chips = i === activeIdx && (station.reads.length > 0 || station.writes.length > 0)
      ? '<div class="mchips">' +
        station.reads.map((datum) => '<span class="mchip read">← ' + escapeHtml(datum) + "</span>").join("") +
        station.writes.map((datum) => '<span class="mchip write">+ ' + escapeHtml(datum) + "</span>").join("") +
        "</div>"
      : "";
    card.innerHTML = '<div class="mhead"><b>' + station.step + "</b><span>" + escapeHtml(station.verb) + "</span></div>" +
      '<small>' + escapeHtml(file + zoneTag) + "</small>" + chips;
  });
}

function renderSheet(activeIdx: number): void
{
  const body = document.getElementById("info-body");
  if (!body || !S.movie) return;
  const movie = S.movie;
  const rows = movie.stations.map((station, i) =>
  {
    const cls = i === activeIdx ? " sel" : i < activeIdx ? " done" : "";
    const chips = (station.reads.length > 0 || station.writes.length > 0)
      ? '<div class="mchips">' +
        station.reads.map((d) => '<span class="mchip read">← ' + escapeHtml(d) + "</span>").join("") +
        station.writes.map((d) => '<span class="mchip write">+ ' + escapeHtml(d) + "</span>").join("") + "</div>"
      : "";
    return '<li class="mstep' + cls + '" data-movie-jump="' + i + '">' +
      '<div class="mstep-head"><b>' + station.step + "</b><span>" + escapeHtml(station.verb) + "</span>" +
      (station.zone ? '<small style="color:' + colorForSystem(station.zone) + '">' + escapeHtml(systemLabel(station.zone)) + "</small>" : "") + "</div>" +
      (i === activeIdx ? '<div class="sum">' + escapeHtml(station.text) + "</div>" +
        '<div class="sum">' + station.files.map((f) => '<b class="open" data-openpath="' + escapeHtml(f) + '">' + escapeHtml(f.split("/").pop()!) + "</b>").join(", ") + "</div>" + chips : "") +
      "</li>";
  }).join("");
  body.innerHTML = '<h3 style="color:#56d4dd">' + escapeHtml(movie.name) + "</h3>" +
    '<p class="hint how">Flow Movie · <kbd>U</kbd> unfold strip · <kbd>Esc</kbd> exit</p>' +
    (movie.summary ? '<div class="chosen-sum">' + escapeHtml(movie.summary) + "</div>" : "") +
    '<h4>Stations (' + movie.stations.length + ")</h4>" +
    '<ol class="msteps">' + rows + "</ol>";
}

function syncTransport(): void
{
  const movie = S.movie;
  syncMovieButton();
  if (!movie || !movieBar) return;
  const N = movie.stations.length;
  const activeIdx = Math.min(N - 1, Math.max(0, Math.floor(movie.at)));
  if (playBtn) playBtn.textContent = movie.playing ? "Pause" : "Play";
  if (scrubInput)
  {
    scrubInput.max = String(Math.max(1, N - 1));
    scrubInput.value = String(Math.min(Math.max(0, movie.at), Math.max(1, N - 1)));
  }
  if (countEl) countEl.textContent = (activeIdx + 1) + " / " + N;
  followBtn?.classList.toggle("on", movie.follow);
  unfoldBtn?.classList.toggle("on", movie.unfolded);
}

function framePositions(positions: BABYLON.Vector3[]): void
{
  if (positions.length === 0) { centerView(false); return; }
  let lo = positions[0]!.clone(), hi = positions[0]!.clone();
  for (const pos of positions) { lo = V3.Minimize(lo, pos); hi = V3.Maximize(hi, pos); }
  const center = V3.Center(lo, hi);
  const span = Math.max(10, V3.Distance(lo, hi) + 6);
  S.camGoal = { target: center, radius: Math.max(14, span * 1.15) };
}

export function playMovie(requested?: string): void
{
  const items = availableNames();
  if (items.length === 0)
  {
    flashNote("Add operations in Concepts or trace a route first to play a Flow Movie.");
    return;
  }
  const chosenKey = requested && stationsFor(requested) !== null ? requested : items[0]!.key;
  const built = stationsFor(chosenKey);
  if (!built || built.stations.length === 0) return;

  if (S.conceptZoom) window.dispatchEvent(new Event("codespace:concept-zoom"));
  if (document.body.classList.contains("phone")) window.dispatchEvent(new Event("codespace:see-map"));

  disposeMovieMeshes();
  if (S.localZone !== null) { S.localZone = null; build(); }
  select(-1);
  setSpin(false);

  S.movie = {
    name: built.title,
    summary: built.summary,
    stations: built.stations,
    activeZones: new Set(built.stations.map((station) => station.zone).filter((zone) => zone !== "")),
    at: 0,
    playing: true,
    unfold: 0,
    unfolded: false,
    follow: false,
  };

  if (opSelect)
  {
    opSelect.innerHTML = items.map((item) => '<option value="' + escapeHtml(item.key) + '">' + escapeHtml(item.label) + "</option>").join("");
    opSelect.value = chosenKey;
  }

  stationMeshes = S.movie.stations.map((station, i) =>
  {
    const mesh = makeSilhouetteMesh(station.role, "movie-st-" + i);
    mesh.isPickable = true;
    mesh.metadata = { movieStep: i };
    mesh.outlineColor = BABYLON.Color3.White();
    mesh.outlineWidth = 0.05;
    return mesh;
  });

  packetMesh = BABYLON.MeshBuilder.CreateSphere("movie-packet", { diameter: 0.42, segments: 12 }, scene);
  packetMesh.material = glowMaterial("#7ee787");
  packetMesh.isPickable = false;

  ringMesh = BABYLON.MeshBuilder.CreateTorus("movie-ring", { diameter: 1.5, thickness: 0.05, tessellation: 28 }, scene);
  ringMesh.material = glowMaterial("#56d4dd");
  ringMesh.isPickable = false;

  document.body.classList.add("movie-on");
  if (movieBar) movieBar.hidden = false;
  lastUnfold = -1;
  lastGap = -1;
  lastActive = -1;
  lastPlaying = null;

  drawZones();
  const positions = stationPositions(S.movie.stations, 0);
  rebuildSpines(positions, 0);
  framePositions(positions);
  renderBadges(S.movie.stations, 0);
  renderSheet(0);
  syncTransport();
}

export function stopMovie(restore = true): void
{
  if (S.movie === null && stationMeshes.length === 0) return;
  S.movie = null;
  disposeMovieMeshes();
  if (overlay) overlay.hidden = true;
  if (movieBar) movieBar.hidden = true;
  document.body.classList.remove("movie-on");
  syncMovieButton();
  if (restore)
  {
    drawZones();
    select(-1);
    centerView(false);
  }
}

export function movieTap(x: number, y: number): boolean
{
  if (!S.movie) return false;
  const hit = scene.pick(x, y, (mesh) => (mesh.metadata as { movieStep?: number } | null)?.movieStep !== undefined);
  if (hit.hit)
  {
    const step = (hit.pickedMesh.metadata as { movieStep: number }).movieStep;
    S.movie.at = step;
    S.movie.playing = false;
    syncTransport();
    return true;
  }
  return false;
}

export function updateMovie(seconds: number): void
{
  const movie = S.movie;
  if (!movie || movie.stations.length === 0) return;
  const N = movie.stations.length;
  if (movie.playing && N > 1)
  {
    movie.at += seconds * 0.5;
    if (movie.at >= N - 1 + 0.6) movie.at = 0;
  }
  const targetUnfold = movie.unfolded ? 1 : 0;
  if (Math.abs(movie.unfold - targetUnfold) > 1e-4)
  {
    const step = seconds / 0.4;
    if (movie.unfold < targetUnfold) movie.unfold = Math.min(targetUnfold, movie.unfold + step);
    else movie.unfold = Math.max(targetUnfold, movie.unfold - step);
  }
  else
  {
    movie.unfold = targetUnfold;
  }

  const clampedAt = Math.min(N - 1, Math.max(0, movie.at));
  const activeIdx = Math.floor(clampedAt);
  const positions = stationPositions(movie.stations, movie.unfold);

  if (Math.abs(movie.unfold - lastUnfold) > 1e-4 || S.layerGap !== lastGap)
  {
    lastUnfold = movie.unfold;
    lastGap = S.layerGap;
    rebuildSpines(positions, activeIdx);
  }

  const changedStation = activeIdx !== lastActive;
  if (changedStation)
  {
    lastActive = activeIdx;
    drawZones();
    renderBadges(movie.stations, activeIdx);
    renderSheet(activeIdx);
    for (let i = 0; i < spineMeshes.length; i++)
    {
      spineMeshes[i]!.material = i < activeIdx ? glowMaterial("#56d4dd") : materialFor("#445368", 0.55, 0.15);
    }
    if (movie.follow)
    {
      const focusPos = positions[activeIdx]!;
      S.camGoal = { target: focusPos.clone(), radius: Math.min(camera.radius, 15) };
    }
  }

  if (scrubInput && movie.playing) scrubInput.value = String(clampedAt);
  if (countEl && changedStation) countEl.textContent = (activeIdx + 1) + " / " + N;
  if (movie.playing !== lastPlaying) { lastPlaying = movie.playing; if (playBtn) playBtn.textContent = movie.playing ? "Pause" : "Play"; }

  stationMeshes.forEach((mesh, i) =>
  {
    const pos = positions[i]!;
    const station = movie.stations[i]!;
    const hue = station.zone ? colorForSystem(station.zone) : "#58a6ff";
    const scaleY = i === activeIdx ? 1.35 : i < activeIdx ? 1.0 : 0.85;
    const scaleXZ = i === activeIdx ? 0.96 : i < activeIdx ? 0.78 : 0.64;
    mesh.position.set(pos.x, pos.y, pos.z);
    mesh.scaling.set(scaleXZ, scaleY, scaleXZ);
    mesh.material = materialFor(hue, i === activeIdx ? 1 : i < activeIdx ? 0.92 : 0.45, i === activeIdx ? 0.92 : i < activeIdx ? 0.45 : 0.16);
    mesh.renderOutline = i === activeIdx;
  });

  if (ringMesh)
  {
    const activePos = positions[activeIdx]!;
    const pulse = 1 + 0.12 * Math.sin(performance.now() * 0.005);
    ringMesh.position.set(activePos.x, activePos.y - 0.5, activePos.z);
    ringMesh.scaling.set(pulse, 1, pulse);
  }

  if (packetMesh)
  {
    if (N === 1 || activeIdx >= N - 1)
    {
      const p = positions[activeIdx]!;
      packetMesh.position.set(p.x, p.y + 0.85, p.z);
    }
    else
    {
      const seg = arcSegments[activeIdx];
      const frac = ease(clampedAt - activeIdx);
      if (seg && seg.length >= 2)
      {
        const f = frac * (seg.length - 1);
        const lo = Math.min(seg.length - 2, Math.floor(f));
        const t = f - lo;
        V3.LerpToRef(seg[lo]!, seg[lo + 1]!, t, packetMesh.position);
      }
    }
  }

  if (overlay && stationBadges.length === positions.length)
  {
    const width = canvas.clientWidth, height = canvas.clientHeight;
    const transform = scene.getTransformMatrix();
    const viewport = camera.viewport.toGlobal(width, height);
    for (let i = 0; i < positions.length; i++)
    {
      const badge = stationBadges[i]!;
      const pos = positions[i]!;
      const p = V3.Project(new V3(pos.x, pos.y + (i === activeIdx ? 1.05 : 0.75), pos.z), BABYLON.Matrix.IdentityReadOnly, transform, viewport);
      if (p.z < 0 || p.z > 1) { badge.style.visibility = "hidden"; continue; }
      badge.style.visibility = "";
      badge.style.transform = "translate(" + p.x.toFixed(1) + "px," + p.y.toFixed(1) + "px) translate(-50%, -100%)";
    }
  }
}

movieBtn?.addEventListener("click", () => { if (S.movie !== null) stopMovie(); else playMovie(); });
opSelect?.addEventListener("change", () => { if (opSelect.value) playMovie(opSelect.value); });
prevBtn?.addEventListener("click", () =>
{
  if (!S.movie) return;
  const idx = Math.max(0, Math.floor(S.movie.at) - 1);
  S.movie.at = idx;
  S.movie.playing = false;
  syncTransport();
});
playBtn?.addEventListener("click", () =>
{
  if (!S.movie) return;
  S.movie.playing = !S.movie.playing;
  syncTransport();
});
stepBtn?.addEventListener("click", () =>
{
  if (!S.movie) return;
  const N = S.movie.stations.length;
  S.movie.at = Math.min(N - 1, Math.floor(S.movie.at) + 1);
  S.movie.playing = false;
  syncTransport();
});
scrubInput?.addEventListener("input", () =>
{
  if (!S.movie) return;
  S.movie.at = Number(scrubInput.value);
  S.movie.playing = false;
  syncTransport();
});
followBtn?.addEventListener("click", () =>
{
  if (!S.movie) return;
  S.movie.follow = !S.movie.follow;
  syncTransport();
});
unfoldBtn?.addEventListener("click", () =>
{
  if (!S.movie) return;
  S.movie.unfolded = !S.movie.unfolded;
  syncTransport();
});
closeBtn?.addEventListener("click", () => stopMovie());

document.getElementById("info-body")?.addEventListener("click", (event) =>
{
  const jump = (event.target as HTMLElement).closest<HTMLElement>("[data-movie-jump]");
  if (!jump || !S.movie) return;
  if ((event.target as HTMLElement).closest("[data-openpath]")) return;
  S.movie.at = Number(jump.dataset.movieJump);
  S.movie.playing = false;
  syncTransport();
});

document.addEventListener("keydown", (event) =>
{
  if (!S.movie) return;
  const el = event.target as HTMLElement | null;
  if (el && (/^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName) || el.isContentEditable)) return;
  if (event.key === "Escape") { stopMovie(); event.preventDefault(); event.stopPropagation(); }
  else if (event.key === "u" || event.key === "U") { S.movie.unfolded = !S.movie.unfolded; syncTransport(); }
  else if (event.key === "ArrowRight") { stepBtn?.click(); event.preventDefault(); }
  else if (event.key === "ArrowLeft") { prevBtn?.click(); event.preventDefault(); }
}, true);

window.addEventListener("codespace:play-movie", (event) =>
{
  const name = (event as CustomEvent<string>).detail;
  playMovie(name);
});

window.addEventListener("codespace:built", () =>
{
  syncMovieButton();
  if (S.movie && S.movie.name !== TraceKey && !stationsFor(S.movie.name)) stopMovie();
});

syncMovieButton();
