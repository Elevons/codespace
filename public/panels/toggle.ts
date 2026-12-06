export function SetToggleText(button: HTMLButtonElement, label: string, state: string): void
{
  button.replaceChildren(label);
  const stateLabel = document.createElement("span");
  stateLabel.className = "state";
  stateLabel.textContent = state;
  button.append(stateLabel);
}
