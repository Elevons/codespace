// When the view should drill to where an agent is working. A small state machine with no clock or scene of
// its own: the page feeds it the agent's touches and the user's input, and opens whatever it hands back.

export type FollowKind = "operation" | "subsystem";

export interface IFollowGoal { kind: FollowKind; name: string }

export interface IFollowState
{
  /** What the agent's latest touches have been inside, as kind:name. */
  key: string | null;
  goal: IFollowGoal | null;
  /** How many file touches in a row were in that place. */
  count: number;
  /** An edit settles it at once. */
  edited: boolean;
  /** What the follower opened last, so it is not opened again. */
  opened: string | null;
  /** Milliseconds, on the page's clock: follow rests until then after the user acts. */
  pausedUntil: number;
  /** The agent's turn is over; its next touch starts a fresh run. */
  ended: boolean;
}

export type FollowEvent =
  | { type: "touch"; goal: IFollowGoal | null; edit: boolean; now: number }
  | { type: "input"; now: number }
  | { type: "resume"; now: number }
  | { type: "tick"; now: number }
  | { type: "end" };

export interface IFollowContext
{
  /** The user has a file open, which the follower never leaves from under them. */
  held: boolean;
}

export const FollowDwell = 2;
export const FollowPauseMs = 20_000;

export function newFollow(): IFollowState
{
  return { key: null, goal: null, count: 0, edited: false, opened: null, pausedUntil: 0, ended: false };
}

export function isPaused(state: IFollowState, now: number): boolean
{
  return now < state.pausedUntil;
}

export function followStep(state: IFollowState, event: FollowEvent, context: IFollowContext): { state: IFollowState; open: IFollowGoal | null }
{
  let next = state;
  let now = 0;
  if (event.type === "touch")
  {
    now = event.now;
    if (event.goal !== null)
    {
      const key = event.goal.kind + ":" + event.goal.name;
      const fresh = state.ended;
      const same = !fresh && key === state.key;
      next = {
        ...state,
        key,
        goal: event.goal,
        count: same ? state.count + 1 : 1,
        edited: (same && state.edited) || event.edit,
        ended: false,
        // A new run begins where the follower may open again, even at the same place.
        opened: fresh ? null : state.opened,
      };
    }
  }
  else if (event.type === "end") return { state: { ...state, ended: true }, open: null };
  else
  {
    now = event.now;
    if (event.type === "input") next = { ...state, pausedUntil: now + FollowPauseMs, opened: null };
    else if (event.type === "resume") next = { ...state, pausedUntil: 0 };
  }
  if (next.goal === null || next.key === null || next.key === next.opened) return { state: next, open: null };
  if (isPaused(next, now) || context.held) return { state: next, open: null };
  if (next.count < FollowDwell && !next.edited) return { state: next, open: null };
  return { state: { ...next, opened: next.key }, open: next.goal };
}
