/* global document */
export function createButton(text) {
  const button = document.createElement('button');
  button.textContent = text;
  return button;
}
