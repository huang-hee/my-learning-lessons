import { isDeepStrictEqual, inspect } from 'node:util';
import { join } from 'node:path';
import { test } from 'vitest';
import type {
  Stage12ErrorResponse,
  Stage12EventEnvelope,
  Stage12IdempotencyRequest,
  Stage12RequestContext,
} from '../../../../packages/contracts/src/index.ts';
import type * as Module from '../solution/src/index.ts';

const target = process.env['LESSON_TARGET'] ?? join(import.meta.dirname, '..', 'solution');
const learner = (await import(join(target, 'src', 'index.ts'))) as typeof Module;

function check(summary: string, expected: unknown, run: () => unknown): void {
  let actual: unknown;
  try {
    actual = run();
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new Error(`${summary}\n期望：${inspect(expected)}\n实际：抛出异常 ${message}`, {
      cause: error,
    });
  }
  if (!isDeepStrictEqual(actual, expected)) {
    throw new Error(`${summary}\n期望：${inspect(expected)}\n实际：${inspect(actual)}`);
  }
}

const context = {
  requestId: 'req-test',
  tenantId: 'acme',
  subjectId: 'operator-7',
  scopes: ['runs:read', 'knowledge:read'],
} satisfies Stage12RequestContext;

const request = {
  tenantId: 'acme',
  subjectId: 'operator-7',
  idempotencyKey: 'north:42',
  requestHash: 'hash-a',
} satisfies Stage12IdempotencyRequest & Pick<Stage12RequestContext, 'subjectId'>;

const { version, ...event } = {
  version: 1,
  eventId: 'evt-7',
  eventType: 'run.progress',
  seq: 2,
  occurredAt: '2025-01-01T00:00:00Z',
  requestId: context.requestId,
  runId: 'run-4',
  tenantId: context.tenantId,
  data: { percent: 50 },
} satisfies Stage12EventEnvelope<{ percent: number }>;

test('上下文保留租户、主体、权限和请求 ID，并按需附上追踪字段和凭据过期时间', () => {
  const traced = {
    ...context,
    requestId: 'req-traced',
    scopes: [],
    traceparent: '00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01',
  } satisfies Stage12RequestContext;
  check('有权限的请求上下文字段应原样保留，缺席的追踪字段应省略。', context, () =>
    learner.makeRequestContext(context),
  );
  check('允许空权限数组，有追踪字段时应透传。', traced, () => learner.makeRequestContext(traced));
  for (const credentialExpiresAt of [1_893_456_000, 0]) {
    const expiring = { ...context, credentialExpiresAt } satisfies Stage12RequestContext;
    check(
      `上下文带着 credentialExpiresAt: ${credentialExpiresAt}，丢掉它之后长连接不知道凭据何时失效，应原样保留。`,
      expiring,
      () => learner.makeRequestContext(expiring),
    );
  }
});

test('错误字段放在 error 对象中，并保留请求 ID 和明确的重试标记', () => {
  const response = {
    error: {
      code: 'upstream_unavailable',
      message: '策略服务不可用',
      requestId: context.requestId,
      retryable: true,
    },
  } satisfies Stage12ErrorResponse;
  check('上游错误应使用公共错误体，包含请求 ID 和重试标记。', response, () =>
    learner.makeError('upstream_unavailable', '策略服务不可用', context.requestId, true),
  );
});

test('支持 not_found，默认不可重试，可附上错误详情', () => {
  const response = {
    error: {
      code: 'not_found',
      message: '找不到运行',
      requestId: context.requestId,
      retryable: false,
    },
  } satisfies Stage12ErrorResponse;
  check('未指定重试行为的 not_found 应带有 retryable: false。', response, () =>
    learner.makeError('not_found', '找不到运行', context.requestId),
  );
  const details = { runId: 'run-unknown' };
  check('错误详情应按需放在 error 对象内。', { error: { ...response.error, details } }, () =>
    learner.makeError('not_found', '找不到运行', context.requestId, false, details),
  );
});

test('任务键绑定租户、主体和幂等键，字段包含冒号时也不冲突', () => {
  const sameAs = (change: Partial<typeof request>) => () =>
    learner.createRunKey({ ...request, ...change }) === learner.createRunKey(request)
      ? '同一个任务键'
      : '不同的任务键';
  check(
    '同一个用户用同一个幂等键重发，只有请求指纹变了，仍应找到原来的记录再比较指纹。',
    '同一个任务键',
    sameAs({ requestHash: 'hash-b' }),
  );
  check(
    '另一个租户的用户恰好用了相同的幂等键，两边不应共用一条记录。',
    '不同的任务键',
    sameAs({ tenantId: 'other' }),
  );
  check(
    '同一租户的另一个用户恰好用了相同的幂等键，共用一条记录会让他拿到别人的运行结果。',
    '不同的任务键',
    sameAs({ subjectId: 'reviewer-3' }),
  );
  check(
    '同一个用户换了幂等键，是另一次请求。',
    '不同的任务键',
    sameAs({ idempotencyKey: 'north:43' }),
  );
  check(
    '主体 operator-7 配键 north:42，和主体 operator-7:north 配键 42，是两个用户的请求。',
    '不同的任务键',
    sameAs({ subjectId: 'operator-7:north', idempotencyKey: '42' }),
  );
  check(
    '租户 acme 配主体 operator-7，和租户 acme:operator-7 配主体 north，是两个租户的请求。',
    '不同的任务键',
    sameAs({ tenantId: 'acme:operator-7', subjectId: 'north', idempotencyKey: '42' }),
  );
});

test('同一个任务键下，请求指纹相同则重放，指纹不同则冲突', () => {
  check(
    '已经找到幂等记录时，按原指纹和本次指纹是否相同返回重放或冲突。',
    {
      identical: 'replay',
      changed: 'conflict',
    },
    () => ({
      identical: learner.checkReplay(request.requestHash, request),
      changed: learner.checkReplay('hash-b', request),
    }),
  );
});

test('事件版本固定为 1', () => {
  check('事件生产者应写入固定的数值版本。', version, () => learner.makeEvent(event).version);
});

test('事件保留类型、序号、关联 ID、时间和业务数据', () => {
  check('将事件序列化时，信封和业务数据应使用公共字段名。', { ...event, version }, () => ({
    ...learner.makeEvent(event),
    version,
  }));
});

test('事件序号只接受正安全整数', () => {
  for (const seq of [1, 2, Number.MAX_SAFE_INTEGER]) {
    check(`有效事件序号 ${seq} 应保留原值。`, seq, () => learner.makeEvent({ ...event, seq }).seq);
  }
  for (const seq of [0, -1, 1.5, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1]) {
    check(`事件序号 ${seq} 超出契约允许的范围。`, '拒绝生成事件', () => {
      try {
        return learner.makeEvent({ ...event, seq });
      } catch {
        return '拒绝生成事件';
      }
    });
  }
});
