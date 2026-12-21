export type Journey = {
  id: string;
  trigger: string;
  outcome: string;
  status: 'completed' | 'needs_approval' | 'failed';
};
export type ProductBrief = {
  name: string;
  actors: string[];
  journeys: Journey[];
  slo: { availability: number; p95Ms: number };
};
export function buildProductBrief(): ProductBrief {
  return {
    name: '企业智能运营工作台',
    actors: ['知识运营人员', '业务执行人员', '系统管理员'],
    journeys: [],
    slo: { availability: 0, p95Ms: 0 },
  };
}
