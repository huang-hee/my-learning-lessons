export class AuditSnapshot {
  readonly rows: string[];

  constructor(raw: string) {
    this.rows = raw.trim().split('\n');
  }
}

const listeners = new Set<() => void>();

export const auditFeed = {
  listen(listener: () => void) {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  },
  publish() {
    let deliveries = 0;
    for (const listener of listeners) {
      listener();
      deliveries += 1;
    }
    return deliveries;
  },
  size() {
    return listeners.size;
  },
};

export function subscribeAudit(snapshot: AuditSnapshot, notify: (rowCount: number) => void) {
  const release = auditFeed.listen(() => notify(snapshot.rows.length));
  return () => {
    void release;
  };
}
