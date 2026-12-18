export type Monaco = typeof import('monaco-editor');

export interface Surface {
  replaceDraft(text: string): void;
  dispose(): void;
}

export interface EditEvents {
  onDraftChange: (text: string) => void;
  onDiagnostics: (messages: string[]) => void;
}

export const draftFile = 'draft-parameters.json';
let nextModel = 0;

// #region edit-model
export function mountEdit(
  monaco: Monaco,
  host: HTMLElement,
  text: string,
  events: EditEvents,
): Surface {
  const { editor, Uri, MarkerSeverity } = monaco;
  const uri = Uri.parse(`inmemory://tools/${++nextModel}/${draftFile}`);
  const model = editor.createModel(text, 'json', uri);
  let view: ReturnType<typeof editor.create>;
  try {
    view = editor.create(host, {
      model,
      automaticLayout: true,
      minimap: { enabled: false },
      scrollBeyondLastLine: false,
      ariaLabel: '草稿 JSON',
      fontSize: 14,
    });
  } catch (error) {
    model.dispose();
    throw error;
  }

  const changes = model.onDidChangeContent(() => events.onDraftChange(model.getValue()));
  const diagnostics = editor.onDidChangeMarkers((uris) => {
    if (!uris.some((changed) => changed.toString() === uri.toString())) return;
    const markers = editor.getModelMarkers({ resource: uri });
    events.onDiagnostics(
      markers
        .filter((marker) => marker.severity === MarkerSeverity.Error)
        .map((marker) => `第 ${marker.startLineNumber} 行 · ${marker.message}`),
    );
  });
  // #endregion edit-model

  // #region edit-release
  return {
    replaceDraft(next) {
      if (model.getValue() !== next) model.setValue(next);
    },
    dispose() {
      changes.dispose();
      diagnostics.dispose();
      view.dispose();
      model.dispose();
    },
  };
}
// #endregion edit-release
