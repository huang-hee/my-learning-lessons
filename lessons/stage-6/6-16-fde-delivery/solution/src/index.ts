import { actsInTravel, failure } from './contract.ts';
import type { Active, AuditEvent, Desk, Document, Release, Result, Review } from './contract.ts';
import { resolveEvidence } from './evidence.ts';
import { documents, releases } from './fixtures.ts';

export function createDesk(
  source: readonly Document[] = documents,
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

  return {
    active: () => ({ status: 200, body: snapshot() }),
    check(actor, input): Result {
      if (!actor || !actsInTravel(actor)) return failure(403, 'forbidden');

      const manual = (reason: NonNullable<AuditEvent['reason']>): Result => {
        append({ kind: 'manual', actor, reason });
        return { status: 202, body: { status: 'manual', reason, queue: 'travel-ops' } };
      };
      if (input.subject !== 'lodging') return manual('unsupported_subject');
      if (input.exception) return manual('exception');

      const amountYuan = input.nightlyYuan;
      if (amountYuan === undefined) return manual('missing_amount');
      if (!Number.isSafeInteger(amountYuan) || amountYuan <= 0) return failure(400, 'invalid_body');

      const evidence = state.current.citation;
      const verified = resolveEvidence(source, evidence);
      if (!verified.ok) return manual(verified.reason);
      const { limitYuan } = verified;
      const review: Review = {
        ...snapshot(),
        id: `review-${reviews.size + 1}`,
        status: 'draft',
        evidence,
        amountYuan,
        limitYuan,
        outcome: amountYuan <= limitYuan ? 'within_limit' : 'over_limit',
      };
      reviews.set(review.id, review);
      append({ kind: 'draft', actor, reviewId: review.id });
      return { status: 201, body: review };
    },
    decide(actor, id, decision): Result {
      if (actor !== 'reviewer') return failure(403, 'forbidden');
      const review = reviews.get(id);
      if (!review) return failure(404, 'unknown_review');
      if (review.epoch !== state.epoch) return failure(409, 'stale_review');
      const status = decision === 'approve' ? 'approved' : 'rejected';
      if (review.status === status) return { status: 200, body: review };
      if (review.status !== 'draft') return failure(409, 'resolved_review');
      const updated: Review = { ...review, status };
      reviews.set(id, updated);
      append({ kind: status, actor, reviewId: id });
      return { status: 200, body: updated };
    },
    promote(actor, id): Result {
      if (actor !== 'owner') return failure(403, 'forbidden');
      const candidate = registry.get(id);
      if (!candidate) return failure(404, 'unknown_release');
      if (id === state.current.id) return { status: 200, body: snapshot() };
      if (!resolveEvidence(source, candidate.citation).ok) return failure(409, 'release_blocked');
      state.previous = state.current;
      state.current = candidate;
      state.epoch += 1;
      append({ kind: 'promoted', actor });
      return { status: 200, body: snapshot() };
    },
    rollback(actor): Result {
      if (actor !== 'owner') return failure(403, 'forbidden');
      if (!state.previous) return failure(409, 'no_previous_release');
      if (!resolveEvidence(source, state.previous.citation).ok)
        return failure(409, 'release_blocked');
      state.current = state.previous;
      state.previous = undefined;
      state.epoch += 1;
      append({ kind: 'rolled_back', actor });
      return { status: 200, body: snapshot() };
    },
    audit(actor): Result {
      if (actor !== 'owner') return failure(403, 'forbidden');
      return { status: 200, body: { events: events.slice() } };
    },
  };
}
