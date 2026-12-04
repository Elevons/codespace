
import type { GroupAxis } from "./filter.js";
export type { GroupAxis };

export interface GraphNode
{
    id: string;
    layer: string;
    rank: number;
    files: string[];
    children: GraphNode[];
    name?: string;
    index?: number;
    parent?: GraphNode | null;
    hidden?: boolean;
    weight?: number;
    entries?: Entry[];
    level?: number;
    cx?: number;
    cz?: number;
    tileW?: number;
    tileD?: number;
    baseY?: number;
    topY?: number;
}

export interface Entry
{
    dir?: GraphNode;
    fileIndex?: number;
    path?: string;
    weight: number;
    x: number;
    z: number;
    w: number;
    d: number;
}

export interface Box
{
    path: string;
    node: number;
    file: number;
    terrace: BABYLON.Vector3;
    terraceSize: BABYLON.Vector3;
}

export interface FileSpot
{
    path: string;
    node: number;
    file: number;
}

interface Shape
{
    position: BABYLON.Vector3;
    scaling: BABYLON.Vector3;
}

export interface FileRecord
{
    path: string;
    shape: Shape;
    slot: number;
    lit: boolean;
    accent: BABYLON.Mesh | null;
    node: number;
    file: number;
    terrace: BABYLON.Vector3;
    target: BABYLON.Vector3;
    targetSize: BABYLON.Vector3;
    delay?: number;
}

export type ColorBy = "tag" | "layer" | "subsystem" | "folder" | "size" | "changes";

export interface OutlinerState
{
  query: string;
  subsystems: Set<string>;
  layers: Set<string>;
  group: GroupAxis;
  hiddenFiles: Set<string>;
  shownFiles: Set<string>;
  shownExtraFolders: Set<string>;
  collapsed: Set<string>;
}

export interface Trace
{
    paths: string[];
    set: Set<string>;
    notes: string[];
    trace: boolean;
    title: string;
    note: string;
}

export interface CamGoal
{
    target: BABYLON.Vector3;
    radius: number;
    beta?: number;
    alpha?: number;
}

export interface Graph
{
    fingerprint: string;
    nodes: GraphNode[];
    edges: [string, string, number][];
    fileEdges: [string, string][];
    lines: Map<string, number>;
    tags: Map<string, string[]>;
    layers: Map<string, string>;
    subsystems: Map<string, string>;
    subsystemOrder: string[];
    subsystemDefs: Record<string, SubsystemDef>;
    summaries: Map<string, string>;
    symbols: Map<string, string[]>;
    changes: Map<string, number>;
    layerOrder: string[] | null;
    notes: string[];
    design: Design;
}

export interface SubsystemDef
{
    summary?: string;
    folders: string[];
}

export interface Design
{
    data: Record<string, { summary?: string; layer?: string; files?: string[]; rules?: string[] }>;
    operations: Record<string, { summary?: string; files: string[]; reads: string[]; writes: string[]; steps: { text: string; files: string[] }[]; rules: string[] }>;
}
