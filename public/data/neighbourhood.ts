// One file's neighbourhood: the file, the files it imports, and the files that import it. It is
// the smallest honest answer to "what does this part of the code touch", and it needs no guess
// about frameworks: the server walks the same imports the map draws.

import { Api } from "../net/endpoint.js";
import { DefaultNeighbourDepth } from "./neighbours.js";
import { ChangeViewAsync } from "../net/viewcall.js";

export async function ShowNeighbourhoodAsync(path: string): Promise<void>
{
  try
  {
    const response = await fetch(Api("neighbours", { path, depth: String(DefaultNeighbourDepth) }), { cache: "no-cache" });
    const payload: { paths?: string[] } = await response.json().catch(() => ({}));
    if (!response.ok)
    {
      return;
    }
    const paths: string[] = Array.isArray(payload.paths) ? payload.paths : [];
    if (paths.length === 0)
    {
      return;
    }
    // Isolation and selection are both view calls, so every open page follows them.
    await ChangeViewAsync({ type: "isolate", files: paths });
    await ChangeViewAsync({ type: "select", files: [path] });
  }
  catch
  {
    // A page that cannot reach the server leaves the map as it is.
  }
}
