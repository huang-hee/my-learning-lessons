import { useEffect, useEffectEvent, useRef, useState } from 'react';
import { mountDiff } from './diffModel.ts';
import { mountEdit, type EditEvents, type Monaco, type Surface } from './editorModel.ts';

// #region host-types
export type Mode = 'edit' | 'diff';
export type Loader = () => Promise<{ monaco: Monaco }>;

interface Props extends EditEvents {
  mode: Mode;
  saved: string;
  draft: string;
  load?: Loader;
}

const loadMonaco = () => import('./loadEditor.ts').then((entry) => entry.loadMonaco());
// #endregion host-types

export function EditorHost({ mode, saved, draft, load = loadMonaco, ...events }: Props) {
  const host = useRef<HTMLDivElement>(null);
  const active = useRef<Surface | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading');

  // #region mount-current
  const mountCurrent = useEffectEvent((monaco: Monaco, node: HTMLElement) =>
    mode === 'edit'
      ? mountEdit(monaco, node, draft, events)
      : mountDiff(monaco, node, saved, draft),
  );
  // #endregion mount-current

  // #region load-effect
  useEffect(() => {
    let closed = false;
    const node = host.current;
    if (!node) return;
    async function open() {
      try {
        const { monaco } = await load();
        if (closed || !node) return;
        active.current = mountCurrent(monaco, node);
        setStatus('ready');
      } catch {
        if (!closed) setStatus('error');
      }
    }
    void open();
    return () => {
      closed = true;
      active.current?.dispose();
      active.current = null;
    };
  }, [attempt, load, mode]);
  // #endregion load-effect

  useEffect(() => {
    active.current?.replaceDraft(draft);
  }, [draft]);

  return (
    <>
      {status === 'loading' && (
        <p className="editor-overlay" role="status">
          正在加载编辑器…
        </p>
      )}
      {status === 'error' && (
        <div className="editor-overlay" role="alert">
          <p>编辑器加载失败，草稿仍在。</p>
          <button
            onClick={() => {
              setStatus('loading');
              setAttempt(attempt + 1);
            }}
          >
            重试加载
          </button>
        </div>
      )}
      <div className="editor-host" ref={host} aria-hidden={status !== 'ready'} />
    </>
  );
}
