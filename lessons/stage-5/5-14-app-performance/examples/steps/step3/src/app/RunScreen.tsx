// region imports
import { useSyncExternalStore } from 'react';
import type { Message } from '../gateway/fake-gateway.ts';
import type { RunStore } from '../projection/run-store.ts';
import { TimelinePanel } from '../run/TimelinePanel.tsx';
import { SessionView } from '../session/SessionView.tsx';
// endregion imports

// region screen
type Props = { store: RunStore; history: readonly Message[] };

/** 自己不订阅。谁要显示哪一块，就只订阅那一块 */
export function RunScreen({ store, history }: Props) {
  return (
    <div className="screen">
      <LiveSession store={store} history={history} />
      <LiveTimeline store={store} />
    </div>
  );
}
// endregion screen

// region slices
function LiveSession({ store, history }: Props) {
  const reply = useSyncExternalStore(store.subscribe, () => store.getSnapshot().reply);
  return <SessionView history={history} reply={reply} />;
}

function LiveTimeline({ store }: { store: RunStore }) {
  // 来的是文字时 run 换了新对象，run.tools 没换，这里就不会重新渲染
  const steps = useSyncExternalStore(store.subscribe, () => store.getSnapshot().run.tools);
  return <TimelinePanel steps={steps} />;
}
// endregion slices
