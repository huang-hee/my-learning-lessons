import { vi } from 'vitest';
import type { Monaco } from '../solution/src/editorModel.ts';

type Uri = { toString(): string };
export type Marker = { severity: number; startLineNumber: number; message: string };

const uriFrom = (value: string): Uri => ({ toString: () => value });

function modelStub(text: string, language: string, uri: Uri) {
  const listeners = new Set<() => void>();
  return {
    uri,
    language,
    version: 1,
    getValue: () => text,
    setValue(next: string) {
      text = next;
      this.version += 1;
      listeners.forEach((listener) => listener());
    },
    onDidChangeContent(callback: () => void) {
      listeners.add(callback);
      return { dispose: () => listeners.delete(callback) };
    },
    dispose: vi.fn(),
    listeners,
  };
}

type Model = ReturnType<typeof modelStub>;
type EditOptions = { model?: Model | null; value?: string; language?: string };
type DiffModels = { original: Model; modified: Model };
type DiffOptions = { readOnly?: boolean; originalEditable?: boolean };

function viewStub(model: Model | null) {
  return {
    dispose: vi.fn(),
    getModel: () => model,
    getValue: () => model?.getValue() ?? '',
    setModel(next: Model | null) {
      model = next;
    },
    setValue(value: string) {
      model?.setValue(value);
    },
  };
}

export function fixture() {
  const markerListeners = new Set<(uris: readonly Uri[]) => void>();
  const markers = new Map<string, (Marker & { resource: Uri })[]>();
  const models: Model[] = [];
  const createModel = vi.fn(
    (
      text: string,
      language: string,
      uri: Uri = uriFrom(`inmemory://model/${models.length + 1}`),
    ) => {
      const model = modelStub(text, language, uri);
      models.push(model);
      return model;
    },
  );
  const views: ReturnType<typeof viewStub>[] = [];
  const diff = {
    models: null as DiffModels | null,
    options: {} as DiffOptions,
    dispose: vi.fn(),
    setModel(pair: DiffModels | null) {
      this.models = pair;
    },
    updateOptions(options: DiffOptions) {
      Object.assign(this.options, options);
    },
  };

  const editor = {
    create: vi.fn((_host: HTMLElement, options: EditOptions = {}) => {
      // 省略 model 时 Monaco 会自动创建模型；传 null 时仍可显式绑定。
      const model =
        options.model === undefined
          ? createModel(options.value ?? '', options.language ?? 'plaintext')
          : options.model;
      const view = viewStub(model);
      views.push(view);
      return view;
    }),
    createDiffEditor: vi.fn((_host: HTMLElement, options: DiffOptions = {}) => {
      diff.updateOptions(options);
      return diff;
    }),
    createModel,
    onDidChangeMarkers(callback: (uris: readonly Uri[]) => void) {
      markerListeners.add(callback);
      return { dispose: () => markerListeners.delete(callback) };
    },
    getModelMarkers({ resource, take }: { resource?: Uri; take?: number } = {}) {
      const found = resource
        ? (markers.get(resource.toString()) ?? [])
        : [...markers.values()].flat();
      return take === undefined ? found : found.slice(0, take);
    },
  };
  return {
    editor,
    views,
    diff,
    markerListeners,
    models,
    emitMarkers(...batch: { uri: Uri; markers: Marker[] }[]) {
      for (const { uri, markers: next } of batch) {
        markers.set(
          uri.toString(),
          next.map((marker) => ({ ...marker, resource: uri })),
        );
      }
      markerListeners.forEach((listener) => listener(batch.map(({ uri }) => uri)));
    },
    monaco: {
      Uri: { parse: uriFrom },
      MarkerSeverity: { Error: 8, Warning: 4 },
      editor,
    } as unknown as Monaco,
  };
}
