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
    journeys: [
      {
        id: 'knowledge-answer',
        trigger: '知识运营人员导入文档后发起问答',
        outcome: '返回带 sourceId 的引用，证据不足时拒答',
        status: 'completed',
      },
      {
        id: 'approved-task',
        trigger: '业务执行人员提交会修改外部状态的计划',
        outcome: '批准后才创建执行任务，工作台显示最终结果',
        status: 'needs_approval',
      },
      {
        id: 'enterprise-webhook',
        trigger: '企业系统通过 Webhook 推送事件',
        outcome: '写入审计并通知工作台，失败时保留重试记录',
        status: 'failed',
      },
    ],
    slo: { availability: 99.9, p95Ms: 800 },
  };
}
