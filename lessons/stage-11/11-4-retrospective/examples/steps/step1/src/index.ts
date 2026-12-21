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
  decisions: [],
  evidence: [],
  risks: [],
  nextSteps: [],
};
export function isCompletePlan(value: unknown): value is ReviewPlan {
  void value;
  return false;
}
