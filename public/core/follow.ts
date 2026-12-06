// When the view should drill to where an agent is working. A small state machine with no clock or scene of
// its own: the page feeds it the agent's touches and the user's input, and opens whatever it hands back.

type FollowKind = "operation" | "subsystem";

export interface IFollowGoal { kind: FollowKind; name: string }

export interface IFollowState
{
  key: string | null;
  goal: IFollowGoal | null;
  count: number;
  edited: boolean;
  opened: string | null;
  pausedUntil: number;
  ended: boolean;
}

export type FollowEvent =
  | { type: "touch"; goal: IFollowGoal | null; edit: boolean; now: number }
  | { type: "input"; now: number }
  | { type: "resume"; now: number }
  | { type: "tick"; now: number }
  | { type: "end" };

interface IFollowContext
{
  held: boolean;
}

const FollowDwell = 2;
export const FollowPauseMs = 20_000;

export function NewFollow(): IFollowState
{
  return { key: null, goal: null, count: 0, edited: false, opened: null, pausedUntil: 0, ended: false };
}

export function IsPaused(state: IFollowState, now: number): boolean
{
  return now < state.pausedUntil;
}

// A touch on a goal: the same goal again counts up, a new goal starts a fresh run.
function ApplyTouch(state: IFollowState, event: Extract<FollowEvent, { type: "touch" }>): IFollowState
{
  if (event.goal === null)
  {
    return state;
  }
  const key = event.goal.kind + ":" + event.goal.name;
  const fresh = state.ended;
  const same = !fresh && key === state.key;
  return {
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

export function FollowStep(state: IFollowState, event: FollowEvent, context: IFollowContext): { state: IFollowState; open: IFollowGoal | null }
{
  if (event.type === "end")
  {
    return { state: { ...state, ended: true }, open: null };
  }
  const now = event.now;
  let nextState = event.type === "touch" ? ApplyTouch(state, event) : state;
  if (event.type === "input")
  {
    nextState = { ...state, pausedUntil: now + FollowPauseMs, opened: null };
  }
  else if (event.type === "resume")
  {
    nextState = { ...state, pausedUntil: 0 };
  }
  if (nextState.goal === null || nextState.key === null || nextState.key === nextState.opened)
  {
    return { state: nextState, open: null };
  }
  if (IsPaused(nextState, now) || context.held)
  {
    return { state: nextState, open: null };
  }
  if (nextState.count < FollowDwell && !nextState.edited)
  {
    return { state: nextState, open: null };
  }
  return { state: { ...nextState, opened: nextState.key }, open: nextState.goal };
}
