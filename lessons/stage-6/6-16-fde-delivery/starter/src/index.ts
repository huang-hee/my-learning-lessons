import { failure } from './contract.ts';
import type { Active, AuditEvent, Desk, Document, Release, Result, Review } from './contract.ts';
import { documents, releases } from './fixtures.ts';

export function createDesk(
  _documents: readonly Document[] = documents,
  releaseOptions: readonly Release[] = releases,
  initialId = 'pilot-a',
): Desk {
  const registry = new Map(releaseOptions.map((release) => [release.id, release]));
  const initial = registry.get(initialId);
  if (!initial) throw new Error('初始发布不存在');
  const state = { current: initial, previous: undefined as Release | undefined, epoch: 1 };
  const reviews = new Map<string, Review>();
  const events: AuditEvent[] = [];

  function snapshot(): Active {
    return { releaseId: state.current.id, epoch: state.epoch };
  }

  function append(event: Omit<AuditEvent, keyof Active | 'sequence'>): void {
    events.push({ ...snapshot(), ...event, sequence: events.length + 1 });
  }

  const desk: Desk = {
    active: () => ({ status: 200, body: snapshot() }),
    check(): Result {
      return failure(501, 'check_unimplemented');
    },
    decide(): Result {
      return failure(501, 'decide_unimplemented');
    },
    promote(): Result {
      return failure(501, 'promote_unimplemented');
    },
    rollback(): Result {
      return failure(501, 'rollback_unimplemented');
    },
    audit(): Result {
      return failure(501, 'audit_unimplemented');
    },
  };

  // 起始代码保留后面步骤要用的状态与辅助函数。
  void _documents;
  void reviews;
  void append;
  return desk;
}
