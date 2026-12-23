/* global document */
import { createButton } from './ui.js';

const button = createButton('编辑参数');
button.onclick = async () => {
  const { openEditor } = await import('./editor.js');
  openEditor(document.body);
};
document.body.append(button);
