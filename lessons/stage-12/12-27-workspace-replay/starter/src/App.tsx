import { useState } from 'react';
import { scopes } from './fixtures.ts';
import type { ReplayApi } from './model.ts';
import { RunDesk } from './RunDesk.tsx';
import { ScopePicker } from './ScopePicker.tsx';
import { useRuns } from './useRuns.ts';

export function App({ api, refresh = 0 }: { api: ReplayApi; refresh?: number }) {
  const [scope, setScope] = useState(scopes[0]);
  const view = useRuns(api, scope, refresh);

  function switchWorkspace() {
    setScope(scopes[0]);
  }

  return (
    <main className="desk">
      <header className="masthead">
        <h1>工作区运行回放</h1>
        <ScopePicker scope={scope} onSwitch={switchWorkspace} />
      </header>
      <RunDesk api={api} {...view} />
    </main>
  );
}
