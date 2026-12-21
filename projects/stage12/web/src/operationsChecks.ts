import type {
  Stage12EnterpriseOverview,
  Stage12KnowledgeDocumentList,
  Stage12TaskListResponse,
} from '@mll/contracts';
import { taskStatusLabels } from './TaskDetail';
import { ApiError } from './api';
import type { createApi } from './api';
import { retryDelay, taskIsActive } from './useTaskData';

export type OperationsApi = Pick<
  ReturnType<typeof createApi>,
  'getEnterprise' | 'listTasks' | 'listDocuments'
>;

export const chains = {
  knowledge: {
    title: '住宿政策更新与历史证据',
    route: 'Rust Edge → Node → Python 知识服务',
    empty: '暂无知识库资料。导入资料后可检查当前版本和保留版本。',
  },
  tasks: {
    title: '差旅工单排队与执行',
    route: 'Rust Edge → Node → Go 任务执行器',
    empty: '暂无任务记录。在任务中心创建工单后可检查排队与执行状态。',
  },
  enterprise: {
    title: '企业审批回执同步到桌面',
    route: 'Java 回执 → Rust Edge → Node → Rust 桌面',
    empty: '暂无企业审批回执。工作台收到投递后可检查回执与审计。',
  },
};

export type Chain = keyof typeof chains;
export const chainIds = Object.keys(chains) as Chain[];

type Evidence = {
  title: string;
  rows: [label: string, value: string][];
  warning: string;
  state: 'recorded' | 'pending' | 'warning';
};

type Check =
  | { kind: 'loading' }
  | { kind: 'ready'; evidence?: Evidence; canWrite: boolean; sample: RequestSample }
  | { kind: 'denied' | 'failure'; message: string; sample: RequestSample; retryAt?: number };

export type CheckResults = Record<Chain, Check>;

export const loadingChecks: CheckResults = {
  knowledge: { kind: 'loading' },
  tasks: { kind: 'loading' },
  enterprise: { kind: 'loading' },
};

type RequestSample = { kind: 'correct'; durationMs: number } | { kind: 'failed' | 'excluded' };

export function summarizeRequests(samples: RequestSample[]) {
  const excluded = samples.filter(({ kind }) => kind === 'excluded').length;
  const times = samples
    .flatMap((sample) => (sample.kind === 'correct' ? [sample.durationMs] : []))
    .sort((a, b) => a - b);
  const eligible = samples.length - excluded;
  return {
    excluded,
    eligible,
    correct: times.length,
    availability: eligible > 0 ? times.length / eligible : undefined,
    p95: times[Math.ceil(times.length * 0.95) - 1],
  };
}

export const percent = new Intl.NumberFormat('zh-CN', {
  style: 'percent',
  maximumFractionDigits: 2,
});

function newest<T>(items: T[], time: (item: T) => string) {
  return items.reduce<T | undefined>(
    (latest, item) => (!latest || time(item) > time(latest) ? item : latest),
    undefined,
  );
}

function requireResponse(condition: boolean) {
  if (!condition) throw new Error('检查响应不符合契约');
}

function knowledgeEvidence(result: Stage12KnowledgeDocumentList): Evidence | undefined {
  requireResponse(
    Array.isArray(result.documents) &&
      result.documents.every(
        ({ sourceId, title, activeVersion, versions }) =>
          typeof sourceId === 'string' &&
          typeof title === 'string' &&
          Number.isSafeInteger(activeVersion) &&
          Array.isArray(versions) &&
          versions.every(
            ({ version, createdAt, chunkCount }) =>
              Number.isSafeInteger(version) &&
              typeof createdAt === 'string' &&
              Number.isSafeInteger(chunkCount),
          ),
      ),
  );
  const document = newest(
    result.documents,
    (record) => newest(record.versions, (version) => version.createdAt)?.createdAt ?? '',
  );
  if (!document) return;
  const current = document.versions.find(({ version }) => version === document.activeVersion);
  const unindexed = result.documents.filter(
    ({ activeVersion, versions }) =>
      !versions.some(({ version, chunkCount }) => version === activeVersion && chunkCount > 0),
  ).length;
  const previous = document.versions
    .filter(({ version }) => version !== document.activeVersion)
    .map(({ version }) => version)
    .sort((a, b) => a - b);
  return {
    title: document.title,
    state: unindexed ? 'warning' : 'recorded',
    warning: unindexed ? `${unindexed} 份资料的有效版本没有索引片段` : '未发现无索引的有效版本',
    rows: [
      ['资料 ID', document.sourceId],
      ['有效版本', `v${document.activeVersion} · ${current?.chunkCount ?? '暂无'} 个片段`],
      ['保留版本', previous.length ? previous.map((version) => `v${version}`).join('、') : '暂无'],
      ['历史引用', '暂无 · 此入口读取资料和版本'],
    ],
  };
}

function taskEvidence(result: Stage12TaskListResponse, workspaceId: string): Evidence | undefined {
  requireResponse(
    Array.isArray(result.tasks) &&
      result.tasks.every(
        ({ workspaceId: scope, title, runId, status, updatedAt, jobId, ticketId }) =>
          scope === workspaceId &&
          typeof title === 'string' &&
          typeof runId === 'string' &&
          Object.hasOwn(taskStatusLabels, status) &&
          typeof updatedAt === 'string' &&
          (jobId === null || typeof jobId === 'string') &&
          (ticketId === null || typeof ticketId === 'string'),
      ),
  );
  const task = newest(result.tasks, (record) => record.updatedAt);
  if (!task) return;
  const failed = result.tasks.filter(
    ({ status }) => status === 'failed' || status === 'dead_letter',
  ).length;
  const retrying = result.tasks.filter(({ status }) => status === 'retry_wait').length;
  return {
    title: task.title,
    state: failed || retrying ? 'warning' : taskIsActive(task.status) ? 'pending' : 'recorded',
    warning: `${failed} 条失败或死信 · ${retrying} 条待重试`,
    rows: [
      ['任务状态', taskStatusLabels[task.status]],
      ['运行 ID', task.runId],
      ['任务 ID', task.jobId ?? '暂无'],
      ['工单 ID', task.ticketId ?? '暂无'],
      ['追踪 ID', '暂无 · 列表未返回追踪'],
    ],
  };
}

const deliveryLabels = {
  delivered: '已投递',
  pending: '待投递',
  retry_wait: '等待重试',
  dead_letter: '已进入死信',
};

function enterpriseEvidence(
  result: Stage12EnterpriseOverview,
  workspaceId: string,
): Evidence | undefined {
  requireResponse(
    Array.isArray(result.receipts) &&
      result.receipts.every(
        ({
          workspaceId: scope,
          title,
          traceId,
          eventId,
          ticketId,
          externalId,
          localStatus,
          createdAt,
          deliveries,
          audit,
        }) =>
          scope === workspaceId &&
          [title, traceId, eventId, ticketId, externalId, createdAt].every(
            (part) => typeof part === 'string',
          ) &&
          ['approved', 'rejected', 'pending'].includes(localStatus) &&
          Array.isArray(audit) &&
          audit.every(
            ({ occurredAt, requestId }) =>
              typeof occurredAt === 'string' && typeof requestId === 'string',
          ) &&
          Array.isArray(deliveries) &&
          deliveries.every(
            ({ round, status, requestId, attempts }) =>
              Number.isSafeInteger(round) &&
              Object.hasOwn(deliveryLabels, status) &&
              typeof requestId === 'string' &&
              Array.isArray(attempts) &&
              attempts.every(({ httpStatus }) => Number.isSafeInteger(httpStatus)),
          ),
      ),
  );
  const receipt = newest(
    result.receipts,
    (record) => newest(record.audit, (event) => event.occurredAt)?.occurredAt ?? record.createdAt,
  );
  if (!receipt) return;
  const delivery = receipt.deliveries.at(-1);
  const dead = result.receipts.filter(
    ({ deliveries }) => deliveries.at(-1)?.status === 'dead_letter',
  ).length;
  const retrying = result.receipts.filter(
    ({ deliveries }) => deliveries.at(-1)?.status === 'retry_wait',
  ).length;
  const attempts = receipt.deliveries.flatMap(({ attempts }) => attempts);
  const failed = attempts.filter(({ httpStatus }) => httpStatus < 200 || httpStatus >= 300).length;
  const outcome =
    receipt.localStatus === 'pending'
      ? '工作台待接收'
      : receipt.localStatus === 'approved'
        ? '已批准'
        : '已拒绝';
  return {
    title: receipt.title,
    state:
      dead || retrying ? 'warning' : receipt.localStatus === 'pending' ? 'pending' : 'recorded',
    warning: `${dead} 条死信 · ${retrying} 条待重试`,
    rows: [
      ['审批与工单', `${outcome} · ${receipt.externalId} / ${receipt.ticketId}`],
      ['回执 ID', receipt.eventId],
      [
        '投递结果',
        delivery
          ? `第 ${delivery.round} 轮 · ${deliveryLabels[delivery.status]} · 累计失败 ${failed} 次`
          : '暂无',
      ],
      ['追踪 ID', receipt.traceId],
      [
        '请求 ID',
        newest(receipt.audit, (event) => event.occurredAt)?.requestId ??
          delivery?.requestId ??
          '暂无',
      ],
      ['桌面同步', '暂无 · 此入口仅核对工作台回执'],
    ],
  };
}

function checkFailure(error: unknown): Check {
  if (error instanceof ApiError) {
    if (error.status === 401 || error.status === 403 || error.status === 404) {
      return {
        kind: 'denied',
        message:
          error.status === 401
            ? '当前身份已失效。更新平台与权限中的凭据后重新检查。'
            : '当前身份无法读取这条链路在此工作区的记录。',
        sample: { kind: 'excluded' },
      };
    }
    if (error.status === 429) {
      return {
        kind: 'failure',
        message: '这次入口读取触发了限流，请稍后重试。',
        retryAt: Date.now() + (retryDelay(error) ?? 1000),
        sample: { kind: 'failed' },
      };
    }
  }
  return {
    kind: 'failure',
    message: '无法加载这条链路的记录。连接恢复后可重试。',
    sample: { kind: 'failed' },
  };
}

export async function readCheck(
  chain: Chain,
  api: OperationsApi,
  workspaceId: string,
  signal: AbortSignal,
): Promise<Check> {
  const start = performance.now();
  try {
    let evidence: Evidence | undefined;
    let canWrite: boolean;
    let durationMs: number;
    switch (chain) {
      case 'knowledge': {
        const result = await api.listDocuments(workspaceId, signal);
        durationMs = performance.now() - start;
        evidence = knowledgeEvidence(result);
        canWrite = result.canWrite;
        break;
      }
      case 'tasks': {
        const result = await api.listTasks(workspaceId, signal);
        durationMs = performance.now() - start;
        evidence = taskEvidence(result, workspaceId);
        canWrite = result.canWrite;
        break;
      }
      case 'enterprise': {
        const result = await api.getEnterprise(workspaceId, signal);
        durationMs = performance.now() - start;
        evidence = enterpriseEvidence(result, workspaceId);
        canWrite = result.canWrite;
        break;
      }
    }
    requireResponse(typeof canWrite === 'boolean');
    return {
      kind: 'ready',
      evidence,
      canWrite,
      sample: { kind: 'correct', durationMs },
    };
  } catch (error) {
    return checkFailure(error);
  }
}
