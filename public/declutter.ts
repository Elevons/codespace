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

// Remembers the last answer, so a frame whose boxes sit where they did (within a pixel) costs a compare and not a sort.
export function stableClaimer(): (candidates: ICandidate[], taken: IScreenBox[]) => Set<string>
{
  let lastCandidates: ICandidate[] = [];
  let lastTaken: IScreenBox[] = [];
  let lastKept = new Set<string>();
  const near = (a: IScreenBox, b: IScreenBox): boolean => Math.abs(a.left - b.left) < 1 && Math.abs(a.top - b.top) < 1 && Math.abs(a.right - b.right) < 1 && Math.abs(a.bottom - b.bottom) < 1;
  return (candidates, taken) =>
  {
    const same = candidates.length === lastCandidates.length && taken.length === lastTaken.length
      && candidates.every((one, i) => { const was = lastCandidates[i]; return one.key === was.key && one.tier === was.tier && one.shown === was.shown && Math.abs(one.depth - was.depth) < 0.001 && near(one.box, was.box); })
      && taken.every((one, i) => near(one, lastTaken[i]));
    if (same) return lastKept;
    lastCandidates = candidates;
    lastTaken = taken;
    lastKept = claimBoxes(candidates, taken);
    return lastKept;
  };
}
