import { useState } from 'react';
import type { createApi } from './api';
import { OperationsPanel } from './OperationsPanel';
import { SyncDraft } from './SyncDraft';
import './sync-center.css';

type Section = 'draft' | 'checks';

export function SyncCenter({
  api,
  workspaceId,
  openEnterprise,
  changeToken,
  onUnsavedChange,
}: {
  api: ReturnType<typeof createApi>;
  workspaceId: string;
  openEnterprise: () => void;
  changeToken: () => void;
  onUnsavedChange?: (value: boolean) => void;
}) {
  const [section, setSection] = useState<Section>('draft');
  return (
    <section className="view sync-center" aria-labelledby="sync-title">
      <h1 id="sync-title">同步与演练</h1>
      <nav className="sync-switch" aria-label="同步与演练功能">
        <button
          type="button"
          aria-pressed={section === 'draft'}
          onClick={() => setSection('draft')}
        >
          离线草稿
        </button>
        <button
          type="button"
          aria-pressed={section === 'checks'}
          onClick={() => setSection('checks')}
        >
          运行检查
        </button>
      </nav>
      <div hidden={section !== 'draft'}>
        <SyncDraft
          api={api}
          workspaceId={workspaceId}
          native={false}
          openEnterprise={openEnterprise}
          changeToken={changeToken}
          onUnsavedChange={onUnsavedChange}
        />
      </div>
      {section === 'checks' && <OperationsPanel api={api} workspaceId={workspaceId} />}
    </section>
  );
}
