import { memo, useSyncExternalStore } from 'react';
import type { Message } from '../gateway/fake-gateway.ts';
import type { RunStore } from '../projection/run-store.ts';
import { TimelinePanel } from '../run/TimelinePanel.tsx';
import { SessionView } from '../session/SessionView.tsx';

const Session = memo(SessionView);
const Timeline = memo(TimelinePanel);

/** 订阅整份状态，靠两块面板各自比较 props 挡住 */
export function RunScreen({ store, history }: { store: RunStore; history: readonly Message[] }) {
  const { reply, run } = useSyncExternalStore(store.subscribe, store.getSnapshot);
  return (
    <div className="screen">
      <Session history={history} reply={reply} />
      <Timeline steps={run.tools} />
    </div>
  );
}
