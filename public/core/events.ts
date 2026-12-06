import type { ChatEvent } from "../chat/chatwire.js";
import type { IActivity } from "../data/activity.js";
import type { MapLens, OpenKind } from "../data/flows.js";
import type { ViewChange } from "../net/viewcall.js";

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

export function emit<K extends keyof ICodespaceEvents>(
  name: K,
  ...args: ICodespaceEvents[K] extends void ? [] : [detail: ICodespaceEvents[K]]
): void
{
  const event = args.length === 0
    ? new Event(name)
    : new CustomEvent(name, { detail: args[0] });
  window.dispatchEvent(event);
}

export function on<K extends keyof ICodespaceEvents>(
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
