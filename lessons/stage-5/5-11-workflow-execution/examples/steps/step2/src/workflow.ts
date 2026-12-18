import type { ExecuteStep } from './execution.ts';

export const labels = {
  policy: '读取制度',
  lodging: '核对住宿',
  audience: '核对适用范围',
  draft: '拟写通知',
} as const;

export const graph = {
  nodes: [
    { id: 'draft', position: { x: 101, y: 282 } },
    { id: 'lodging', position: { x: 0, y: 141 } },
    { id: 'audience', position: { x: 202, y: 141 } },
    { id: 'policy', position: { x: 101, y: 0 } },
  ],
  edges: [
    {
      id: 'policy-lodging',
      source: 'policy',
      sourceHandle: 'citation',
      target: 'lodging',
      targetHandle: 'citation',
    },
    {
      id: 'policy-audience',
      source: 'policy',
      sourceHandle: 'citation',
      target: 'audience',
      targetHandle: 'citation',
    },
    {
      id: 'lodging-draft',
      source: 'lodging',
      sourceHandle: 'decision',
      target: 'draft',
      targetHandle: 'lodging',
    },
    {
      id: 'audience-draft',
      source: 'audience',
      sourceHandle: 'decision',
      target: 'draft',
      targetHandle: 'audience',
    },
  ],
} satisfies {
  nodes: { id: keyof typeof labels; position: { x: number; y: number } }[];
  edges: {
    id: string;
    source: keyof typeof labels;
    target: keyof typeof labels;
    sourceHandle: string;
    targetHandle: string;
  }[];
};

export const scenarios = {
  normal: '正常执行',
  failure: '住宿核对首次失败',
  late: '旧步骤忽略取消',
} as const;

export type Scenario = keyof typeof scenarios;

function wait(ms: number, signal?: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    signal?.throwIfAborted();
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', cancel);
      resolve();
    }, ms);
    function cancel() {
      clearTimeout(timer);
      reject(new Error('步骤已取消'));
    }
    signal?.addEventListener('abort', cancel, { once: true });
  });
}

function readPolicy(value: string | undefined) {
  if (!value) throw new Error('缺少制度产物');
  return JSON.parse(value) as {
    kbId: string;
    docId: string;
    version: number;
    nightlyLimit: number;
    scope: string;
  };
}

// #region execute-local
export function localExecutor(scenario: Scenario): ExecuteStep {
  return async ({ stepId, attempt, inputs, signal }) => {
    const late = scenario === 'late' && stepId === 'policy';
    await wait(late ? 2700 : 700, late ? undefined : signal);

    switch (stepId) {
      case 'policy':
        return JSON.stringify({
          kbId: 'travel',
          docId: 'expense-policy',
          version: late ? 3 : 2,
          nightlyLimit: late ? 710 : 650,
          scope: '国内出差',
        });
      case 'lodging': {
        if (scenario === 'failure' && attempt === 1) {
          throw new Error('住宿核对暂不可用，请重试');
        }
        const policy = readPolicy(inputs['policy']);
        return `住宿上限为每晚 ${policy.nightlyLimit} 元（${policy.kbId}/${policy.docId} v${policy.version}）。`;
      }
      case 'audience': {
        const policy = readPolicy(inputs['policy']);
        return `适用范围为${policy.scope}。`;
      }
      case 'draft':
        return `各位同事：${inputs['audience']} ${inputs['lodging']}`;
      default:
        throw new Error(`未注册的步骤：${stepId}`);
    }
  };
}
// #endregion execute-local
