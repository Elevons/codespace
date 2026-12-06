// Two ways a panel reaches an element by id: the plain cast, and the one that refuses to carry on
// when the page has no such element. Kept in one place so every panel shares the same pair.

export function ById<T extends HTMLElement>(id: string): T
{
  return document.getElementById(id) as T;
}

export function RequiredById<T extends HTMLElement>(id: string): T
{
  const element = document.getElementById(id);
  if (element === null)
  {
    throw new Error("Missing element #" + id);
  }
  return element as T;
}
