import { useState } from 'react';
import { scopes, scopeKey } from './fixtures.ts';
import type { ReplayApi, Scope } from './model.ts';
import { RunDesk } from './RunDesk.tsx';
import { ScopePicker } from './ScopePicker.tsx';
import { useRuns } from './useRuns.ts';

export function App({ api, refresh = 0 }: { api: ReplayApi; refresh?: number }) {
  const [scope, setScope] = useState(scopes[0]);
  const view = useRuns(api, scope, refresh);

  function switchWorkspace(next: Scope) {
    if (scopeKey(next) === scopeKey(scope)) return;
    view.reset();
    setScope(next);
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
