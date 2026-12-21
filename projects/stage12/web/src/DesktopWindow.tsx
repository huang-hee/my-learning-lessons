import { useEffect, useState } from 'react';
import type { Workspace } from './api';
import { Header } from './App';
import { desktopApi } from './desktopBridge';
import { SyncDraft } from './SyncDraft';

const api = desktopApi();

export function DesktopWindow() {
  const [workspace, setWorkspace] = useState<Workspace>();
  const [attempt, setAttempt] = useState(0);
  const [failed, setFailed] = useState(false);

  // 先确认本次连接的工作区，再用工作区和回执编号打开对应的 SQLite 记录。
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    void api.listWorkspaces(signal).then(
      ([first]) => {
        if (signal.aborted) return;
        if (first) setWorkspace(first);
        else setFailed(true);
      },
      () => {
        if (!signal.aborted) setFailed(true);
      },
    );
    return () => controller.abort();
  }, [attempt]);

  return (
    <div className="shell task-shell desktop-shell">
      <Header workspace={workspace?.name ?? '离线核对'} />
      <main className="view sync-center">
        <h1>离线草稿</h1>
        {workspace ? (
          <SyncDraft api={api} native workspaceId={workspace.id} />
        ) : failed ? (
          <section className="panel" role="alert">
            <h2>暂时无法打开工作区</h2>
            <p>请确认本机工作台仍在运行。恢复连接后可重新载入这个工作区的草稿。</p>
            <button
              className="primary"
              type="button"
              onClick={() => {
                setFailed(false);
                setAttempt((value) => value + 1);
              }}
            >
              重新连接
            </button>
          </section>
        ) : (
          <p role="status">正在确认工作区…</p>
        )}
      </main>
    </div>
  );
}
