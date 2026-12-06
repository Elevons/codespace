import type { ChatEvent } from "../chat/chatwire.js";
import type { IActivity } from "../data/activity.js";
import type { MapLens, OpenKind } from "../data/flows.js";
import type { IShown } from "../data/shown.js";

// One way for the page's own buttons to change the view. A view call normally goes to the server, so
// every open page follows it. A host that serves the map read only, such as Bartleby's framed board,
// refuses that write, so the change is then made in this page alone instead of being lost.
export type ViewChange =
  | { type: "show"; shown: IShown }
  | { type: "isolate"; files: string[] | null }
  | { type: "select"; files: string[] | null }
  | { type: "clear" }
  | { type: "open"; kind: OpenKind; name: string }
  | { type: "lens"; lens: MapLens }
  | { type: "filter"; subsystems: string[]; layers: string[] };

interface ICodespaceEvents
{
  "codespace:built": void;
  "codespace:architecture": void;
  "codespace:activity": IActivity;
  "codespace:chat": ChatEvent;
  "codespace:view": ViewChange;
  "codespace:see-map": void;
  "codespace:chosen": void;
  "codespace:pane": string | null;
  "codespace:panel-open": string;
  "codespace:panel-closed": string;
  "codespace:panels-changed": void;
  "codespace:phone": boolean;
  "codespace:right-tab": "design" | "outliner";
  "codespace:close-repo": void;
  "codespace:open-chat": void;
  "codespace:open-insight": void;
  "codespace:open-history": void;
  "codespace:tour": void;
  "codespace:spin": boolean;
  "codespace:design-open": { kind: OpenKind; name: string };
  "codespace:design-lens": MapLens;
  "codespace:design-filter": { subsystems: string[]; layers: string[] };
}

export function Emit<K extends keyof ICodespaceEvents>(
  name: K,
  ...args: ICodespaceEvents[K] extends void ? [] : [detail: ICodespaceEvents[K]]
): void
{
  const event = args.length === 0
    ? new Event(name)
    : new CustomEvent(name, { detail: args[0] });
  window.dispatchEvent(event);
}

export function On<K extends keyof ICodespaceEvents>(
  name: K,
  handler: (detail: ICodespaceEvents[K]) => void,
  options?: AddEventListenerOptions,
): void
{
  window.addEventListener(name, (event) =>
  {
    handler((event as CustomEvent<ICodespaceEvents[K]>).detail);
  }, options);
}
