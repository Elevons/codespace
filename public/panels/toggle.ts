export function setToggleText(button: HTMLButtonElement, label: string, state: string): void
{
  button.replaceChildren(label);
  const tail = document.createElement("span");
  tail.className = "state";
  tail.textContent = state;
  button.append(tail);
}
