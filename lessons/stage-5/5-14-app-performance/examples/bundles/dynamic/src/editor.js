import * as monaco from 'monaco-editor';

export function openEditor(element) {
  return monaco.editor.create(element, { value: '{}', language: 'json' });
}
