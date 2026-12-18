import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { inspect, isDeepStrictEqual } from 'node:util';
import { test } from 'vitest';
import type { Actor, Document, Release } from '../solution/src/contract.ts';
import type * as DeskModule from '../solution/src/index.ts';
import type * as HttpModule from '../solution/src/http.ts';
import { documents, releases } from '../solution/src/fixtures.ts';

const target =
  process.env.LESSON_TARGET ?? join(dirname(fileURLToPath(import.meta.url)), '../solution');
const { createDesk } = (await import(join(target, 'src/index.ts'))) as typeof DeskModule;
const { startHttp, closeHttp } = (await import(join(target, 'src/http.ts'))) as typeof HttpModule;

type Reply = { code: number; body: Record<string, unknown> };
type Call = (path: string, body?: object, actor?: Actor, method?: 'POST' | 'GET') => Promise<Reply>;

function same(note: string, actual: unknown, expected: unknown): void {
  if (!isDeepStrictEqual(actual, expected)) {
    throw new Error(
      `${note}\n期望：${JSON.stringify(expected)}\n实际：${JSON.stringify(actual) ?? '未返回'}`,
    );
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

async function attempt<T>(note: string, expected: string, run: () => T | Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (error) {
    const reason =
      error instanceof Error ? error.message : inspect(error, { customInspect: false, depth: 2 });
    throw new Error(`${note}\n期望：${expected}\n实际：${reason}`, { cause: error });
  }
}

function includes(note: string, reply: Reply, code: number, fields: Record<string, unknown>): void {
  const actual = {
    code: reply.code,
    ...Object.fromEntries(Object.keys(fields).map((key) => [key, reply.body[key]])),
  };
  same(note, actual, { code, ...fields });
}

async function withDesk(
  operation: (call: Call) => Promise<void>,
  docs: readonly Document[] = documents,
  releaseOptions: readonly Release[] = releases,
): Promise<void> {
  const { server, url } = await attempt('启动核对服务失败', '在本机环回地址监听', () =>
    startHttp(createDesk(docs, releaseOptions)),
  );
  try {
    await operation(async (path, body, actor = 'clerk', method = 'POST') => {
      const note = `调用 ${method} ${path}`;
      const { code, value } = await attempt(`${note} 失败`, '在 5 秒内收到 JSON 对象', async () => {
        const response = await fetch(url + path, {
          method,
          headers: { 'x-demo-actor': actor, 'content-type': 'application/json' },
          body: body === undefined ? undefined : JSON.stringify(body),
          signal: AbortSignal.timeout(5000),
        });
        const value: unknown = await response.json();
        return { code: response.status, value };
      });
      if (!isRecord(value)) {
        throw new Error(
          `${note} 返回了错误的响应格式\n期望：JSON 对象\n实际：${JSON.stringify(value)}`,
        );
      }
      return { code, body: value };
    });
  } finally {
    await attempt('关闭核对服务失败', '停止本次环回监听', () => closeHttp(server));
  }
}

const lodging = (nightlyYuan: number) => ({ subject: 'lodging', nightlyYuan });
const decisionPath = (draft: Reply) => `/reviews/${String(draft.body.id)}/decision`;
const approve = { decision: 'approve' };
const reject = { decision: 'reject' };
const active = (call: Call) => call('/active', undefined, 'owner', 'GET');
const audit = (call: Call, actor: Actor = 'owner') => call('/audit', undefined, actor, 'GET');
const error = (note: string, reply: Reply, code: number, key: string) =>
  same(note, reply, { code, body: { error: key } });
const manual = (note: string, reply: Reply, reason: string) =>
  same(note, reply, { code: 202, body: { status: 'manual', reason, queue: 'travel-ops' } });

async function eventsFrom(call: Call): Promise<Record<string, unknown>[]> {
  const { code, body } = await audit(call);
  same('运营人能读取内部流水', code, 200);
  const { events } = body;
  if (!Array.isArray(events) || !events.every(isRecord)) {
    throw new Error(
      `检查运营流水的响应结构\n期望：events 为事件对象数组\n实际：${JSON.stringify(events) ?? '未返回'}`,
    );
  }
  return events;
}

function baseline(): Release {
  const release = releases.find((candidate) => candidate.id === 'pilot-a');
  if (!release) throw new Error('缺少试点配置');
  return release;
}

test('按指定版本核验证据，等于上限和超过上限都只生成草稿', async () => {
  await withDesk(async (call) => {
    const evidence = baseline().citation;
    for (const [amount, outcome, actor, note] of [
      [650, 'within_limit', 'clerk', '经办人提交核对'],
      [651, 'over_limit', 'reviewer', '审核人也能提交普通住宿核对'],
    ] as const) {
      const reply = await call('/checks', lodging(amount), actor);
      includes(`${note}，按单晚金额比较并保留待审核状态`, reply, 201, {
        status: 'draft',
        releaseId: 'pilot-a',
        epoch: 1,
        amountYuan: amount,
        limitYuan: 650,
        outcome,
      });
      const actual = reply.body.evidence as Record<string, unknown> | undefined;
      const citation = Object.fromEntries(Object.keys(evidence).map((key) => [key, actual?.[key]]));
      same('引用使用库、文档、版本与 Unicode 码点区间', citation, evidence);
    }
  });

  const standard = baseline();
  const quote = '住宿每晚最高报销 480 元。';
  const example = '\n   ~~~markdown\n## 其他条款\n   ~~~~\n\n';
  const start = standard.citation.start + Array.from(example).length;
  const alternate = documents.map((row) =>
    row.kbId === 'travel' && row.version === 2
      ? { ...row, markdown: row.markdown.replace(standard.citation.quote, example + quote) }
      : row,
  );
  await withDesk(
    async (call) => {
      includes(
        '章节内的代码示例结束后，按围栏外的正式条款金额判断',
        await call('/checks', lodging(500)),
        201,
        { status: 'draft', limitYuan: 480, outcome: 'over_limit' },
      );
    },
    alternate,
    [
      {
        ...standard,
        citation: {
          ...standard.citation,
          start,
          end: start + Array.from(quote).length,
          quote,
        },
      },
    ],
  );
});

test('表单缺金额、存在例外或超出场景时转交人工', async () => {
  await withDesk(async (call) => {
    manual(
      '缺金额的请求进入差旅人工队列',
      await call('/checks', { subject: 'lodging' }),
      'missing_amount',
    );
    manual(
      '已标记例外，即使金额合规也交给人工',
      await call('/checks', { ...lodging(600), exception: true }),
      'exception',
    );
    manual(
      '本期只做单晚住宿核对',
      await call('/checks', { subject: 'reimbursement' }),
      'unsupported_subject',
    );
    error(
      '分数金额不是本课支持的整数元',
      await call('/checks', lodging(650.5)),
      400,
      'invalid_body',
    );
  });
});

test('遇到缺失、引用错位或同版本冲突的证据时不给草稿', async () => {
  const activeRelease = baseline();
  const source = documents.find((row) => row.kbId === 'travel' && row.version === 2);
  if (!source) throw new Error('缺少测试文档');
  await withDesk(
    async (call) => {
      manual(
        '丢失当前版本时不能回读旧版本或同号文档',
        await call('/checks', lodging(600)),
        'missing_evidence',
      );
    },
    documents.filter((row) => row !== source),
  );
  await withDesk(
    async (call) => {
      manual(
        '即使第一份文档看似正确也不能让歧义通过',
        await call('/checks', lodging(600)),
        'conflicting_evidence',
      );
    },
    [...documents, { ...source, markdown: source.markdown.replace('650 元', '500 元') }],
  );
  const { citation } = activeRelease;
  const variants = [
    { ...citation, start: citation.start + 1, end: citation.end + 1 },
    { ...citation, quote: '住宿每晚最高报销 500 元。' },
  ];
  for (const variant of variants) {
    await withDesk(
      async (call) => {
        manual(
          '错位或改写的引用不能出现在草稿中',
          await call('/checks', lodging(600)),
          'conflicting_evidence',
        );
      },
      documents,
      [{ ...activeRelease, citation: variant }],
    );
  }
  const heading = '## 住宿标准（TRAVEL-07）';
  for (const { markdown, reason, note } of [
    {
      markdown: source.markdown.replace(citation.quote, `已废止示例：${citation.quote}`),
      reason: 'conflicting_evidence',
      note: '字面摘录与区间能对上，仍须引用原文中的完整条款行',
    },
    {
      markdown: source.markdown.replace(heading, '## 其他条款'),
      reason: 'missing_evidence',
      note: '金额行完整也要确认属于住宿标准章节',
    },
    {
      markdown: source.markdown.replace(heading, '````markdown\n```\n~~~\n' + heading),
      reason: 'missing_evidence',
      note: '未闭合的反引号围栏中，示例标题和金额行不能作为正式出处',
    },
    {
      markdown: source.markdown.replace(heading, '~~~markdown\n' + heading + '\n~~~'),
      reason: 'missing_evidence',
      note: '围栏内的示例标题不能给围栏外的金额行建立住宿章节',
    },
  ]) {
    const start = Array.from(markdown.slice(0, markdown.indexOf(citation.quote))).length;
    const revisedCitation = { ...citation, start, end: start + Array.from(citation.quote).length };
    await withDesk(
      async (call) => manual(note, await call('/checks', lodging(600)), reason),
      documents.map((row) => (row === source ? { ...row, markdown } : row)),
      [{ ...activeRelease, citation: revisedCitation }],
    );
  }
  await withDesk(
    async (call) => {
      manual(
        '不能使用同名文档所在的财务库',
        await call('/checks', lodging(600)),
        'missing_evidence',
      );
    },
    documents,
    [{ ...activeRelease, citation: { ...citation, kbId: 'finance', version: 1 } }],
  );
});

test('没有差旅权限的来访者看不到原文，经办人也不能代审核', async () => {
  await withDesk(async (call) => {
    error('未经授权不能核对', await call('/checks', lodging(600), 'visitor'), 403, 'forbidden');
    const draft = await call('/checks', lodging(600));
    error('创建草稿不能带来审核权限', await call(decisionPath(draft), approve), 403, 'forbidden');
    error('普通经办人不能看流水', await audit(call, 'clerk'), 403, 'forbidden');
  });
});

test('人工批准和拒绝都只能作决定一次，重试同一决定不会新增流水', async () => {
  await withDesk(async (call) => {
    const approveDraft = await call('/checks', lodging(600));
    const rejectDraft = await call('/checks', lodging(700));
    for (const [draft, decision, opposite, status] of [
      [approveDraft, approve, reject, 'approved'],
      [rejectDraft, reject, approve, 'rejected'],
    ] as const) {
      const requests = await Promise.all([
        call(decisionPath(draft), decision, 'reviewer'),
        call(decisionPath(draft), decision, 'reviewer'),
      ]);
      for (const response of requests) {
        includes('同一审核决定重试返回相同结果', response, 200, { status, id: draft.body.id });
      }
      error(
        '已经决定的草稿不能反向决定',
        await call(decisionPath(draft), opposite, 'reviewer'),
        409,
        'resolved_review',
      );
    }
    const events = await eventsFrom(call);
    same(
      '每张草稿都只有一次人工决定事件',
      events.map(({ kind }) => kind),
      ['draft', 'draft', 'approved', 'rejected'],
    );
    error(
      '未知草稿要有可区分的响应',
      await call('/reviews/unknown/decision', approve, 'reviewer'),
      404,
      'unknown_review',
    );
  });
});

test('运营流水可复核发布、顺序和去向，且不留金额与原文', async () => {
  await withDesk(async (call) => {
    await call('/checks', { ...lodging(599), freeText: '模拟发票号码' }, 'visitor');
    const draft = await call('/checks', lodging(600));
    await call('/checks', { subject: 'lodging' });
    const events = await eventsFrom(call);
    same(
      '按实际追加次序投影，与草稿做关联',
      events.map((item) => [
        item.sequence,
        item.kind,
        item.actor,
        item.releaseId,
        item.epoch,
        item.reviewId ?? item.reason,
      ]),
      [
        [1, 'draft', 'clerk', 'pilot-a', 1, draft.body.id],
        [2, 'manual', 'clerk', 'pilot-a', 1, 'missing_amount'],
      ],
    );
    const allowed = new Set([
      'sequence',
      'kind',
      'actor',
      'releaseId',
      'epoch',
      'reviewId',
      'reason',
    ]);
    same(
      '流水只允许最小业务字段',
      events.flatMap((item) => Object.keys(item).filter((key) => !allowed.has(key))),
      [],
    );
  });
});

test('候选发布证据不成立时保留活跃发布和代次', async () => {
  await withDesk(async (call) => {
    error(
      '审核人的角色不能切换版本',
      await call('/promote', { releaseId: 'pilot-b' }, 'reviewer'),
      403,
      'forbidden',
    );
    error(
      '坏候选的摘录与原文不一致，应挡在切换前',
      await call('/promote', { releaseId: 'bad-quote' }, 'owner'),
      409,
      'release_blocked',
    );
    error(
      '无法切到未登记的发布',
      await call('/promote', { releaseId: 'unregistered' }, 'owner'),
      404,
      'unknown_release',
    );
    includes('挡住坏候选后继续提供原发布', await active(call), 200, {
      releaseId: 'pilot-a',
      epoch: 1,
    });
    includes('失败门禁不能写成发布成功', await audit(call), 200, { events: [] });
    const current = await call('/checks', lodging(650));
    includes('拒绝发布后重新核对仍可生成草稿', current, 201, { releaseId: 'pilot-a', epoch: 1 });
  });
});

test('回退恢复上一发布，回退前的两批草稿均需重新核对', async () => {
  await withDesk(async (call) => {
    const before = await call('/checks', lodging(600));
    const settled = await call('/checks', lodging(600));
    includes('切换前先批准一张草稿', await call(decisionPath(settled), approve, 'reviewer'), 200, {
      id: settled.body.id,
      status: 'approved',
    });
    error(
      '无前序目标时不能回退',
      await call('/rollback', undefined, 'owner'),
      409,
      'no_previous_release',
    );
    includes('通过门禁后切换发布', await call('/promote', { releaseId: 'pilot-b' }, 'owner'), 200, {
      releaseId: 'pilot-b',
      epoch: 2,
    });
    const eventsBeforeRetry = await eventsFrom(call);
    error(
      '已批准的旧草稿也要先核对代次，再处理相同决定的重试',
      await call(decisionPath(settled), approve, 'reviewer'),
      409,
      'stale_review',
    );
    same('跨代重试不增加审核流水', await eventsFrom(call), eventsBeforeRetry);
    const during = await call('/checks', lodging(600));
    includes(
      '重复发布相同候选不替换回退目标',
      await call('/promote', { releaseId: 'pilot-b' }, 'owner'),
      200,
      { releaseId: 'pilot-b', epoch: 2 },
    );
    error('审核人不能私自回退', await call('/rollback', undefined, 'reviewer'), 403, 'forbidden');
    includes('恢复前一发布并换一个代次', await call('/rollback', undefined, 'owner'), 200, {
      releaseId: 'pilot-a',
      epoch: 3,
    });
    for (const draft of [before, during]) {
      error(
        '切换前后的待审草稿都已过期',
        await call(decisionPath(draft), approve, 'reviewer'),
        409,
        'stale_review',
      );
    }
    const fresh = await call('/checks', lodging(600));
    includes('回退后重跑并批准', await call(decisionPath(fresh), approve, 'reviewer'), 200, {
      status: 'approved',
      releaseId: 'pilot-a',
      epoch: 3,
    });
    error(
      '重复回退不能在两个版本间来回切换',
      await call('/rollback', undefined, 'owner'),
      409,
      'no_previous_release',
    );
    const events = await eventsFrom(call);
    same(
      '发布和回退各留一条新代次的记录',
      events
        .filter((item) => item.kind === 'promoted' || item.kind === 'rolled_back')
        .map(({ kind, releaseId, epoch }) => [kind, releaseId, epoch]),
      [
        ['promoted', 'pilot-b', 2],
        ['rolled_back', 'pilot-a', 3],
      ],
    );
  });

  const previous = baseline();
  await withDesk(
    async (call) => {
      includes(
        '可以从失效的初始发布切换到有效候选',
        await call('/promote', { releaseId: 'pilot-b' }, 'owner'),
        200,
        { releaseId: 'pilot-b', epoch: 2 },
      );
      const eventsBeforeRollback = await eventsFrom(call);
      error(
        '上一发布的证据失效时拒绝回退',
        await call('/rollback', undefined, 'owner'),
        409,
        'release_blocked',
      );
      includes('回退门禁失败时保留活跃发布和代次', await active(call), 200, {
        releaseId: 'pilot-b',
        epoch: 2,
      });
      same('回退门禁失败不追加回退成功事件', await eventsFrom(call), eventsBeforeRollback);
    },
    documents,
    [
      { ...previous, citation: { ...previous.citation, quote: '住宿每晚最高报销 500 元。' } },
      ...releases.filter((release) => release.id !== previous.id),
    ],
  );
});
