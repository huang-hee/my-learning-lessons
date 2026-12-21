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
        trigger: '上传文档并发起问答',
        outcome: '返回带引用的回答',
        status: 'completed',
      },
      {
        id: 'approved-task',
        trigger: '提交需要副作用的执行计划',
        outcome: '审批后由任务执行器完成',
        status: 'needs_approval',
      },
      {
        id: 'enterprise-webhook',
        trigger: '接收企业系统事件',
        outcome: '写入审计并通知工作台',
        status: 'failed',
      },
    ],
    slo: { availability: 99.9, p95Ms: 800 },
  };
}
