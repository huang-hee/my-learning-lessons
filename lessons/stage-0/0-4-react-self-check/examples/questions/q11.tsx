import { useSyncExternalStore } from 'react';

const store = {
  unread: 3,
  total: 10,
  subscribe: (listener: () => void) => {
    void listener;
    return () => {};
  },
};

// region question
export function InboxSummary() {
  const { unread, total } = useSyncExternalStore(store.subscribe, () => ({
    unread: store.unread,
    total: store.total,
  }));
  return (
    <p>
      {unread} / {total}
    </p>
  );
}
// endregion question
