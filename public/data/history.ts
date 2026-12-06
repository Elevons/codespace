
export const MaxHistoryCommits = 400;

export const HeatWindow = 10;

export interface IHistoryCommit
{
  hash: string;
  date: string;
  subject: string;
  files: string[];
}

export interface IHistoryAnswer { commits: IHistoryCommit[]; }

export interface ITimeline
{
  touches: Map<string, number[]>;
  first: Map<string, number>;
  last: number;
}

export function BuildTimeline(commits: readonly IHistoryCommit[]): ITimeline
{
  const touches = new Map<string, number[]>();
  const first = new Map<string, number>();
  let index = 0;
  for (const commit of commits)
  {
    for (const path of commit.files)
    {
      const list = touches.get(path);
      if (list !== undefined)
      {
        list.push(index);
      }
      else
      {
        touches.set(path, [index]);
        first.set(path, index);
      }
    }
    index++;
  }
  return { touches, first, last: commits.length - 1 };
}

// -1 for a file that does not exist yet at commit `at`; otherwise 1 for a file the commit touched,
// fading to 0 over HeatWindow commits. A file git never saw (untracked) exists only at the newest commit.
export function HistoryHeat(timeline: ITimeline, path: string, at: number): number
{
  const born = timeline.first.get(path);
  if (born === undefined)
  {
    return at >= timeline.last ? 0 : -1;
  }
  if (born > at)
  {
    return -1;
  }

  const list = timeline.touches.get(path)!;
  let latest = born;
  for (let index = list.length - 1; index >= 0; index--)
  {
    if (list[index] <= at)
    {
      latest = list[index];
      break;
    }
  }

  return Math.max(0, 1 - (at - latest) / HeatWindow);
}
