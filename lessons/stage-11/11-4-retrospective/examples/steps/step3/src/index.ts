export type EvidenceStatus = 'verified' | 'unverified';
export interface Decision {
  question: string;
  choice: string;
  reason: string;
  evidence: string;
}
export interface Evidence {
  claim: string;
  status: EvidenceStatus;
  source: string;
}
export interface Risk {
  risk: string;
  mitigation: string;
}
export interface ReviewPlan {
  title: string;
  scope: string;
  decisions: Decision[];
  evidence: Evidence[];
  risks: Risk[];
  nextSteps: string[];
}
export const plan: ReviewPlan = {
  title: 'Agent 产品总装复盘',
  scope: '课堂仓库与本机 stub 的端到端演练，未覆盖真实模型和生产流量',
  decisions: [
    {
      question: '为什么先用契约测试固定服务边界？',
      choice: '先让 Node、Python、Rust、Java 实现通过同一份契约，再接入工作台流程。',
      reason: '接口行为稳定后，工作台可以替换实现，排查范围也能按契约缩小。',
      evidence: '2.19、3.18、8.17、9.19 的契约测试结果',
    },
    {
      question: '为什么课堂演练使用本地 stub？',
      choice: '用可重复的本地 stub 覆盖审批、知识库和流式响应。',
      reason: '练习不依赖密钥和外部网络，失败时能定位到编排逻辑。',
      evidence: '4.20 与 11.2 的本地流程测试',
    },
  ],
  evidence: [
    {
      claim: '四份 Agent 核心实现共享同一接口行为',
      status: 'verified',
      source: '2.19、3.18、8.17、9.19 的 CI 契约结果',
    },
    {
      claim: '三条工作台业务流程可以由本地 stub 串起来',
      status: 'verified',
      source: '11.2 的流程测试和录制输出',
    },
    {
      claim: '真实模型下的延迟和成本满足生产目标',
      status: 'unverified',
      source: '尚未接入真实模型和生产流量',
    },
  ],
  risks: [
    {
      risk: 'stub 的时序比真实依赖简单，可能漏掉重试和限流问题',
      mitigation: '下一步加入可控延迟、重复响应和故障注入，再重复三条流程',
    },
    {
      risk: '课程契约通过不能证明生产部署安全',
      mitigation: '在预发布环境补做权限、回滚和观测演练，并保留运行记录',
    },
  ],
  nextSteps: [
    '为真实模型调用增加成本、延迟和错误率的同口径采样',
    '在预发布环境完成一次故障注入和回滚演练',
    '把未验证项逐条转成带负责人、样本和完成条件的任务',
  ],
};
export function isCompletePlan(value: unknown): value is ReviewPlan {
  if (typeof value !== 'object' || value === null) return false;
  const candidate = value as Partial<ReviewPlan>;
  return (
    typeof candidate.title === 'string' &&
    candidate.title.length >= 6 &&
    typeof candidate.scope === 'string' &&
    candidate.scope.length >= 20 &&
    Array.isArray(candidate.decisions) &&
    candidate.decisions.length >= 2 &&
    candidate.decisions.every((item) =>
      Object.values(item).every((part) => typeof part === 'string' && part.length >= 6),
    ) &&
    Array.isArray(candidate.evidence) &&
    candidate.evidence.length >= 3 &&
    candidate.evidence.some((item) => item.status === 'verified') &&
    candidate.evidence.some((item) => item.status === 'unverified') &&
    candidate.evidence.every((item) => item.claim.length >= 8 && item.source.length >= 8) &&
    Array.isArray(candidate.risks) &&
    candidate.risks.length >= 2 &&
    candidate.risks.every((item) => item.risk.length >= 8 && item.mitigation.length >= 8) &&
    Array.isArray(candidate.nextSteps) &&
    candidate.nextSteps.length >= 3 &&
    candidate.nextSteps.every((item) => item.length >= 8)
  );
}
