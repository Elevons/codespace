export interface IScreenBox { left: number; right: number; top: number; bottom: number }

export interface ICandidate
{
  key: string;
  box: IScreenBox;
  tier: number;
  shown: boolean;
  depth: number;
}

export function boxesOverlap(a: IScreenBox, b: IScreenBox): boolean
{
  return a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
}

export function claimBoxes(candidates: ICandidate[], taken: IScreenBox[]): Set<string>
{
  const order = [...candidates].sort((a, b) => a.tier - b.tier || Number(b.shown) - Number(a.shown) || a.depth - b.depth);
  const kept = new Set<string>();
  const claimed = [...taken];
  for (const one of order)
  {
    if (claimed.some((box) => boxesOverlap(box, one.box))) continue;
    claimed.push(one.box);
    kept.add(one.key);
  }
  return kept;
}
