/* global document */
import { createButton } from './button.js';

const button = createButton('编辑参数');
button.onclick = async () => {
  const { openEditor } = await import('./editor.js');
  openEditor(document.body);
};
document.body.append(button);
