export interface IScreenBox { left: number; right: number; top: number; bottom: number }

export interface ICandidate
{
  key: string;
  box: IScreenBox;
  tier: number;
  shown: boolean;
  depth: number;
}

export function BoxesOverlap(first: IScreenBox, second: IScreenBox): boolean
{
  return first.left < second.right && first.right > second.left && first.top < second.bottom && first.bottom > second.top;
}

export function ClaimBoxes(candidates: ICandidate[], taken: IScreenBox[]): Set<string>
{
  const order = [...candidates].sort((first, second) => first.tier - second.tier || Number(second.shown) - Number(first.shown) || first.depth - second.depth);
  const kept = new Set<string>();
  const claimed = [...taken];
  for (const one of order)
  {
    if (claimed.some((box) => BoxesOverlap(box, one.box)))
    {
      continue;
    }
    claimed.push(one.box);
    kept.add(one.key);
  }
  return kept;
}

// Remembers the last answer, so a frame whose boxes sit where they did (within a pixel) costs a compare and not a sort.
export function StableClaimer(): (candidates: ICandidate[], taken: IScreenBox[]) => Set<string>
{
  let lastCandidates: ICandidate[] = [];
  let lastTaken: IScreenBox[] = [];
  let lastKept = new Set<string>();
  const IsNear = (first: IScreenBox, second: IScreenBox): boolean =>
    Math.abs(first.left - second.left) < 1 && Math.abs(first.top - second.top) < 1 && Math.abs(first.right - second.right) < 1 && Math.abs(first.bottom - second.bottom) < 1;
  return (candidates, taken): Set<string> =>
  {
    const same = candidates.length === lastCandidates.length && taken.length === lastTaken.length
      && candidates.every((one, index) =>
      {
        const previous = lastCandidates[index];
        return one.key === previous.key && one.tier === previous.tier && one.shown === previous.shown && Math.abs(one.depth - previous.depth) < 0.001 && IsNear(one.box, previous.box);
      })
      && taken.every((one, index) => IsNear(one, lastTaken[index]));
    if (same)
    {
      return lastKept;
    }
    lastCandidates = candidates;
    lastTaken = taken;
    lastKept = ClaimBoxes(candidates, taken);
    return lastKept;
  };
}
