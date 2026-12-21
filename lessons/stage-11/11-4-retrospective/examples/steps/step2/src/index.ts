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
      choice: '先让四份实现通过同一份契约。',
      reason: '接口稳定后工作台可以替换实现。',
      evidence: '2.19、3.18、8.17、9.19 的契约测试结果',
    },
    {
      question: '为什么课堂演练使用本地 stub？',
      choice: '用本地 stub 覆盖审批、知识库和流式响应。',
      reason: '练习不依赖密钥和外部网络。',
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
  risks: [],
  nextSteps: [],
};
export function isCompletePlan(value: unknown): value is ReviewPlan {
  void value;
  return false;
}
