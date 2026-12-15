import type { ILink, IMark } from "../data/marks.js";

export interface IPoint
{
    x: number;
    y: number;
    z: number;
}

export const MarkSize = 0.5;

export const StackGap = 0.8;

export const RowGap = 1.2;

export const SlotSpacing = 0.7;

export const MaxLabelChars = 60;

export function Ellipsis(text: string, max: number = MaxLabelChars): string
{
    const one = text.replace(/\s+/g, " ").trim();
    return one.length <= max ? one : one.slice(0, Math.max(1, max - 1)) + "…";
}

function AnchorKey(mark: IMark): string
{
    return "step" in mark.at ? "s" + mark.at.step : "file" in mark.at ? "f" + mark.at.file : "d" + mark.at.datum;
}

// Every mark's resting place. A mark on a step, on a file (or on a data entry the map draws) stands
// above that spot, several on one anchor stacked in the order given; every other mark joins a row,
// one column per anchor in order of first appearance, centred on the row's point.
export function PlaceMarks(
    marks: ReadonlyArray<IMark>,
    stepSpots: ReadonlyArray<IPoint | null>,
    fileSpots: ReadonlyMap<string, IPoint>,
    datumSpots: ReadonlyMap<string, IPoint>,
    row: IPoint): Map<string, IPoint>
{
    const spotOf = (mark: IMark): IPoint | null =>
        "step" in mark.at ? stepSpots[mark.at.step] ?? null : "file" in mark.at ? fileSpots.get(mark.at.file) ?? null : datumSpots.get(mark.at.datum) ?? null;
    const columns: string[] = [];
    for (const mark of marks)
    {
        const key = AnchorKey(mark);
        if (spotOf(mark) === null && !columns.includes(key))
        {
            columns.push(key);
        }
    }
    const used = new Map<string, number>();
    const placed = new Map<string, IPoint>();
    for (const mark of marks)
    {
        const key = AnchorKey(mark);
        const level = used.get(key) ?? 0;
        used.set(key, level + 1);
        const spot = spotOf(mark);
        if (spot !== null)
        {
            placed.set(mark.id, { x: spot.x, y: spot.y + MarkSize + level * StackGap, z: spot.z });
            continue;
        }
        const column = columns.indexOf(key);
        placed.set(mark.id, {
            x: row.x + (column - (columns.length - 1) / 2) * RowGap,
            y: row.y + level * StackGap,
            z: row.z,
        });
    }
    return placed;
}

// For each link, how far its arc is pushed sideways: links between the same two marks (either
// direction) take offsets 0, +1, -1, +2, ... so they never lie on one another. The offset is in the
// frame of the pair's lower id so a reversed link bows to the opposite physical side.
export function LinkSlots(links: ReadonlyArray<ILink>): number[]
{
    const counts = new Map<string, number>();
    return links.map((link) =>
    {
        const reversed = link.from > link.to;
        const key = reversed ? link.to + "\u0000" + link.from : link.from + "\u0000" + link.to;
        const slot = counts.get(key) ?? 0;
        counts.set(key, slot + 1);
        const step = Math.ceil(slot / 2) * (slot % 2 === 1 ? 1 : -1);
        return (reversed ? -step : step) * SlotSpacing;
    });
}

// Points of an arc from one place to another that rises over the geometry between, bowed sideways by
// `side` and lifted a little more the longer the span.
export function ArcPoints(from: IPoint, to: IPoint, side: number, lift: number, segments: number): IPoint[]
{
    const dx = to.x - from.x, dz = to.z - from.z;
    const length = Math.hypot(dx, dz);
    const px = length < 1e-6 ? 1 : -dz / length, pz = length < 1e-6 ? 0 : dx / length;
    const reach = Math.hypot(length, to.y - from.y);
    const height = lift + reach * 0.25 + Math.abs(side) * 0.5;
    const points: IPoint[] = [];
    for (let index = 0; index <= segments; index++)
    {
        const t = index / segments;
        const bump = Math.sin(Math.PI * t);
        points.push({
            x: from.x + dx * t + px * side * bump,
            y: from.y + (to.y - from.y) * t + height * bump,
            z: from.z + dz * t + pz * side * bump,
        });
    }
    return points;
}
