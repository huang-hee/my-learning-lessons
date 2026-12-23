/* global document */
import { createButton } from './button.js';
import { openEditor } from './editor.js';

const button = createButton('编辑参数');
button.onclick = () => openEditor(document.body);
document.body.append(button);
