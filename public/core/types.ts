
import type { IConcepts, ILink, IMark } from "../data/marks.js";
import type { GroupAxis } from "./filter.js";

export interface IGraphNode
{
    id: string;
    layer: string;
    rank: number;
    files: string[];
    children: IGraphNode[];
    name?: string;
    index?: number;
    parent?: IGraphNode | null;
    hidden?: boolean;
    weight?: number;
    entries?: IEntry[];
    level?: number;
    cx?: number;
    cz?: number;
    tileW?: number;
    tileD?: number;
    baseY?: number;
    topY?: number;
}

export interface IEntry
{
    dir?: IGraphNode;
    fileIndex?: number;
    path?: string;
    weight: number;
    x: number;
    z: number;
    w: number;
    d: number;
}

export interface IBox
{
    path: string;
    node: number;
    file: number;
    terrace: BABYLON.Vector3;
    terraceSize: BABYLON.Vector3;
}

export interface IFileSpot
{
    path: string;
    node: number;
    file: number;
}

interface IShape
{
    position: BABYLON.Vector3;
    scaling: BABYLON.Vector3;
}

export interface IFileRecord
{
    path: string;
    shape: IShape;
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

export type ColorBy =
    "tag"
    | "layer"
    | "subsystem"
    | "folder"
    | "size"
    | "changes";

export interface IOutlinerState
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

export interface ITrace
{
    paths: string[];
    set: Set<string>;
    notes: string[];
    blocks: string[];
    marks: IMark[];
    links: ILink[];
    concepts: IConcepts;
    trace: boolean;
    title: string;
    note: string;
}

export interface ICamGoal
{
    target: BABYLON.Vector3;
    radius: number;
    beta?: number;
    alpha?: number;
}

export interface IGraph
{
    fingerprint: string;
    nodes: IGraphNode[];
    edges: [string, string, number][];
    fileEdges: [string, string][];
    lines: Map<string, number>;
    tags: Map<string, string[]>;
    layers: Map<string, string>;
    subsystems: Map<string, string>;
    subsystemOrder: string[];
    subsystemDefs: Record<string, ISubsystemDef>;
    systemOrder: string[];
    systemDefs: Record<string, ISystemDef>;
    summaries: Map<string, string>;
    symbols: Map<string, string[]>;
    changes: Map<string, number>;
    layerOrder: string[] | null;
    notes: string[];
    design: IDesign;
}

export interface ISubsystemDef
{
    summary?: string;
    folders: string[];
}

export interface ISystemDef
{
    summary?: string;
    subsystems: string[];
}

export interface IDesign
{
    data: Record<string, { summary?: string; layer?: string; files?: string[]; rules?: string[] }>;
    operations: Record<string, { summary?: string; files: string[]; reads: string[]; writes: string[]; steps: { text: string; files: string[] }[]; rules: string[] }>;
}
