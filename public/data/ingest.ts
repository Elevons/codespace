
interface IRefineStatus
{
  remaining: number;
  breaks: number;
}

interface IDesignStatus
{
  started: boolean;
  operations: number;
  data: number;
  unplaced: number;
  changedOperations?: number;
  changedData?: number;
}

export interface IIngestStatus
{
  files: number;
  incomplete: number;
  folders: number;
  remaining: number;
  changed: number;
  stale: number;
  described: number;
  refine: IRefineStatus;
  design: IDesignStatus;
  prompt: string;
}
