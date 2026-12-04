export interface IIngestStatus
{
  files: number;
  incomplete: number;
  folders: number;
  remaining: number;
  changed: number;
  stale: number;
  described: number;
  refine: { remaining: number; breaks: number };
  design: { started: boolean; operations: number; data: number; unplaced: number; changedOperations?: number; changedData?: number };
  prompt: string;
}
