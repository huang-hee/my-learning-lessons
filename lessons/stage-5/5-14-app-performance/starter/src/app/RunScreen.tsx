// region imports
import { useSyncExternalStore } from 'react';
import type { Message } from '../gateway/fake-gateway.ts';
import type { RunStore } from '../projection/run-store.ts';
import { TimelinePanel } from '../run/TimelinePanel.tsx';
import { SessionView } from '../session/SessionView.tsx';
// endregion imports

// region screen
type Props = { store: RunStore; history: readonly Message[] };

export function RunScreen({ store, history }: Props) {
  const live = useSyncExternalStore(store.subscribe, store.getSnapshot);
  return (
    <div className="screen">
      <SessionView history={history} reply={live.reply} />
      <TimelinePanel steps={live.run.tools} />
    </div>
  );
}
// endregion screen
