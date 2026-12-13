import { PulseGreenHex } from "../core/tags.js";
import { Batch } from "../render/batch.js";
import type { ICodespaceLayout } from "./codespace.js";
import type { OpenKind } from "../data/flows.js";
import type { IDesignFilterView } from "../core/rules.js";
import type { IProjection } from "./projection.js";
import type { IDrillLayout, ICurrentDrill } from "./drill.js";
import { type Choice, type DatumLook, type Lens, type SpotLook, type SpotState } from "./designconst.js";

export const D = {
  nav: {
    lens: "design" as Lens,
    enterPending: false,
    instantEnter: true,
    pendingOpen: null as { kind: "operation" | "subsystem" | "datum"; name: string } | null,
  },
  view: {
    codespace: null as ICodespace | null,
    filterView: null as IDesignFilterView | null,
    heat: new Map<string, number>(),
  },
  hover: {
    active: null as Choice,
    hovered: null as Choice,
    hoverFromMap: false,
    gapSince: null as number | null,
    chosenStep: null as number | null,
    hoverStep: null as number | null,
  },
  open: {
    projection: null as IProjection | null,
    projectionKey: "",
    framePending: false,
    projectedView: null as ICurrentDrill | null,
    openFoot: null as { name: string; width: number; depth: number; ox: number; oz: number } | null,
    openKey: "",
    openFolders: null as Set<string> | null,
    openBox: null as { minX: number; maxX: number; minZ: number } | null,
    openHome: null as ReadonlyMap<string, { x: number; y: number; z: number }> | null,
    openHidden: new Map() as ReadonlyMap<string, { band: string; x: number; y: number; z: number }>,
    homeVersion: 0,
    liftedFor: undefined as IDrillLayout | null | undefined,
  },
  pins: {
    pins: [] as IPin[],
    fileTags: [] as IPin[],
  },
  agent: {
    agentBuildings: new Map<string, { tint: { r: number; g: number; b: number }; k: number }>(),
    agentShown: "",
  },
};

export const OpShown = (name: string): boolean => D.view.filterView === null || D.view.filterView.operations.has(name);
export const DataShown = (name: string): boolean => D.view.filterView === null || D.view.filterView.data.has(name);

export const Gold = BABYLON.Color3.FromHexString("#e3b341");
export const Amber = new BABYLON.Color4(1, 0.69, 0.16, 1);
export const EdgeBase = new BABYLON.Color4(0.62, 0.8, 1, 1);
export const EdgeHot = new BABYLON.Color4(0.4, 0.95, 1, 1);
export const SideColor = BABYLON.Color3.FromHexString("#1b2533");
export const RoofColor = BABYLON.Color3.FromHexString("#2d3d54");

// One thin-instanced mesh of the campus and the buffer that holds its copies.
export interface IField
{
  mesh: BABYLON.Mesh;
  material: BABYLON.StandardMaterial;
  batch: Batch;
}

// A building that stands out on its own (the hovered or open operation, or one a live edit pulses) is
// a real mesh, not a copy: an outline colour and width belong to a mesh, so each one carries its own.
export interface IPooledBox
{
  mesh: BABYLON.Mesh;
  spot: ISpot | null;
  worn: [number, number, number] | null;
}

// The colour a building takes when it warms to `to`, as one multiplier per channel over its own baked
// colours: the same blend paintBuilding wrote into the vertex colours, now one number for a copy.
export function TintOver(base: BABYLON.Color3, to: BABYLON.Color3, blend: number): BABYLON.Color3
{
  return new BABYLON.Color3(1 + blend * (to.r / base.r - 1), 1 + blend * (to.g / base.g - 1), 1 + blend * (to.b / base.b - 1));
}

export const ChurnTint = TintOver(SideColor, Gold, 1);
export const PulseTint = TintOver(SideColor, BABYLON.Color3.FromHexString(PulseGreenHex), 1);

export interface ISpot
{
  name: string;
  subsystem: string | null;
  files: string[];
  count: number;
  goalX: number;
  goalZ: number;
  x: number;
  z: number;
  height: number;
  sink: number;
  sinkGoal: number;
  slot: number;
  look: SpotState | null;
  worn: [number, number, number] | null;
  roof: HTMLElement;
  badge: HTMLElement;
  changed: number;
}

export interface ITray
{
  subsystem: string | null;
  tint: string;
  goal: { x: number; z: number; w: number; d: number };
  x: number;
  z: number;
  w: number;
  d: number;
  plate: BABYLON.Mesh;
  edge: BABYLON.Mesh;
  material: BABYLON.StandardMaterial;
  tag: HTMLElement | null;
  blocker: BABYLON.Mesh | null;
}

// A system's plate: the larger border drawn under the trays of the subsystems it groups. Its wall takes a
// tap while the system is closed, as a tray's wall does for its subsystem.
export interface ISystemPad
{
  name: string;
  tint: string;
  goal: { x: number; z: number; w: number; d: number };
  x: number;
  z: number;
  w: number;
  d: number;
  plate: BABYLON.Mesh;
  edge: BABYLON.Mesh;
  material: BABYLON.StandardMaterial;
  tag: HTMLElement | null;
  blocker: BABYLON.Mesh | null;
}

export interface IDatum
{
  name: string;
  goalX: number;
  goalZ: number;
  x: number;
  z: number;
  slot: number;
  look: DatumLook | null;
  tag: HTMLElement;
}

export interface IPin
{
  el: HTMLElement;
  at: () => BABYLON.Vector3 | null;
  offset: string;
  angle?: (project: (point: BABYLON.Vector3) => { x: number; y: number }) => number;
  file?: string;
  datum?: string;
  last?: string;
}

export interface ICodespace
{
  spots: ISpot[];
  trays: ITray[];
  systems: ISystemPad[];
  data: IDatum[];
  owner: Map<string, ISpot>;
  buildings: Map<SpotLook, IField>;
  pool: IPooledBox[];
  dataFields: Map<DatumLook, IField>;
  meshes: BABYLON.Mesh[];
  materials: BABYLON.Material[];
  bounds: ICodespaceLayout["bounds"];
  version: number;
}

export const sizes = new WeakMap<import("../core/types.js").IFileRecord, { rest: BABYLON.Vector3; block: BABYLON.Vector3; mine: BABYLON.Vector3 }>();

// ---- the DOM this module owns ----
// Nothing here is created at import: the campus calls InitDesignDom once at boot, before anything
// registers a listener or draws, so an import of this file alone touches no document and no window.
export let overlay!: HTMLDivElement;
export let list!: HTMLElement;
export let listHead!: HTMLElement;
export let listBody!: HTMLElement;
export let dockRight!: HTMLElement | null;
export let rightTabs!: HTMLElement | null;
export let outlinerShow!: HTMLElement | null;
export let leaders!: SVGSVGElement;

export function InitDesignDom(): void
{
  overlay = document.createElement("div");
  overlay.id = "design-labels";
  overlay.hidden = true;
  const cityLabels = document.getElementById("labels");
  if (cityLabels !== null)
  {
    cityLabels.after(overlay);
  }
  else
  {
    document.body.appendChild(overlay);
  }

  list = document.createElement("aside");
  list.id = "design-list";
  list.className = "panel";
  list.hidden = true;
  listHead = document.createElement("div");
  listHead.className = "cl-head";
  listBody = document.createElement("div");
  listBody.className = "cl-body";
  list.append(listHead, listBody);
  dockRight = document.getElementById("dock-right");
  rightTabs = document.getElementById("dock-right-tabs");
  outlinerShow = document.getElementById("outliner-show");

  leaders = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  leaders.id = "design-leaders";
  leaders.setAttribute("hidden", "");
  document.body.appendChild(leaders);
}

export const pointers: { path: string; row: HTMLElement; line: SVGLineElement }[] = [];

export function El<K extends keyof HTMLElementTagNameMap>(tag: K, text = "", className = ""): HTMLElementTagNameMap[K]
{
  const node = document.createElement(tag);
  if (text !== "")
  {
    node.textContent = text;
  }
  if (className !== "")
  {
    node.className = className;
  }
  return node;
}

export function CssColor(color: BABYLON.Color3): string
{
  return "rgb(" + [color.r, color.g, color.b].map((channel) => Math.round(channel * 255)).join(",") + ")";
}

export function Pin(element: HTMLElement, at: () => BABYLON.Vector3 | null, offset = "-50%,-50%", angle?: IPin["angle"]): IPin
{
  overlay.appendChild(element);
  const one: IPin = { el: element, at, offset, angle };
  D.pins.pins.push(one);
  return one;
}

export function Unpin(list: IPin[]): void
{
  for (const one of list)
  {
    one.el.remove();
  }
  D.pins.pins = D.pins.pins.filter((one) => !list.includes(one));
}

// The sheet, the breadcrumbs and the diff viewer are DOM; the campus draws in 3D and may not import them.
// The lenses and the campus itself sit beside them. All of them register here at boot and the caller goes
// through the registry, so no two of those files import each other and the dependency points one way.
export const Hooks = {
  setActive: (_next: Choice): void => {},
  stepBack: (): boolean => false,
  renderSheet: (): void => {},
  closeOperation: (): void => {},
  designOpen: (_kind: OpenKind, _name: string): void => {},
  openFile: (_path: string): void => {},
  openDiff: (_paths: string[]): void => {},
  placeLeaders: (_transform: BABYLON.Matrix, _viewport: BABYLON.Viewport): void => {},
  setScenery: (_visible: boolean): void => {},
  designTargets: (): void => {},
  enterCodespace: (): void => {},
  setLens: (_next: Lens): void => {},
  applyOpen: (_kind: OpenKind, _name: string): void => {},
  openOperation: (_name: string): void => {},
  syncCrumbs: (): void => {},
};
