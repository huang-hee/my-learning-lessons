// #region configure
import * as monaco from 'monaco-editor';
import EditorWorker from 'monaco-editor/editor/editor.worker?worker';
import JsonWorker from 'monaco-editor/language/json/json.worker?worker';
import { draftFile } from './editorModel.ts';
import { parameterSchema } from './parameters.ts';

globalThis.MonacoEnvironment = {
  getWorker(_moduleId, label) {
    return label === 'json' ? new JsonWorker() : new EditorWorker();
  },
};

monaco.json.jsonDefaults.setDiagnosticsOptions({
  validate: true,
  allowComments: false,
  trailingCommas: 'error',
  schemaValidation: 'error',
  enableSchemaRequest: false,
  schemas: [
    {
      uri: 'inmemory://schemas/travel-notice',
      fileMatch: [`**/${draftFile}`],
      schema: parameterSchema,
    },
  ],
});

export function loadMonaco() {
  return { monaco };
}
// #endregion configure
