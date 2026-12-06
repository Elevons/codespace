// One way for the page's own buttons to change the view. A view call normally goes to the server, so
// every open page follows it. A host that serves the map read only, such as Bartleby's framed board,
// refuses that write, so the change is then made in this page alone instead of being lost.

import { Api } from "./endpoint.js";
import { Emit, type ViewChange } from "../core/events.js";

// A write the map host refuses because the page is read only: the server answers one of these.
const READ_ONLY_STATUSES: ReadonlyArray<number> = [403, 404, 405];

let readOnly = false;

function Body(change: ViewChange): Record<string, unknown>
{
  if (change.type === "show")
  {
    return { action: "show", ...change.shown };
  }
  if (change.type === "clear")
  {
    return { action: "clear" };
  }
  if (change.type === "open")
  {
    return { action: "open", kind: change.kind, name: change.name };
  }
  if (change.type === "lens")
  {
    return { action: "lens", lens: change.lens };
  }
  if (change.type === "filter")
  {
    return { action: "filter", subsystems: change.subsystems, layers: change.layers };
  }
  return { action: change.type, files: change.files ?? [] };
}

export async function ChangeViewAsync(change: ViewChange): Promise<void>
{
  // On a phone the button sits in a sheet over the map, so put the sheet away to show the change.
  Emit("codespace:see-map");
  // The server cannot take an empty selection, so clearing one is always this page's own change.
  const local = readOnly || (change.type === "select" && (change.files ?? []).length === 0);
  if (!local)
  {
    try
    {
      const response = await fetch(Api("view"), { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(Body(change)) });
      if (response.ok)
      {
        return;
      }
      // A refused write means the map is read only here; anything else is a fault in the call.
      if (!READ_ONLY_STATUSES.includes(response.status))
      {
        return;
      }
      readOnly = true;
    }
    catch
    {
      // A dropped or unreachable call is a fault in this one call, not a refusal, so the page stays writable.
    }
  }
  Emit("codespace:view", change);
}
