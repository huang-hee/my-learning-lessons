import type { Role } from './types.ts';

/** 两个岗位的能力清单。照着真实的招聘要求加能力、改 must，已有的 id 不要动 */
export const ROLES: Role[] = [
  {
    id: 'agent-frontend',
    title: 'Agent 平台前端',
    abilities: [
      { id: 'stream', title: '流式界面和断线续传', lessons: ['1.11', '1.14', '2.20'], must: true },
      { id: 'timeline', title: '执行过程的时间线和回放', lessons: ['5.5', '5.6'], must: true },
      { id: 'approval', title: '人工确认和操作边界', lessons: ['1.10', '5.7'], must: true },
      { id: 'web-perf', title: '长页面的性能定位', lessons: ['1.12', '5.14', '5.15'], must: true },
      { id: 'bff', title: '自己写业务接口', lessons: ['2.6', '2.8', '2.19'], must: true },
      { id: 'release', title: '发布、监控和回滚', lessons: ['6.6', '6.7', '11.3'], must: true },
      { id: 'desktop', title: '桌面端', lessons: ['5.16', '8.20'], must: false },
      { id: 'eval', title: '量出回答的好坏', lessons: ['4.15', '4.19'], must: false },
    ],
  },
  {
    id: 'fde',
    title: '前线部署工程师',
    abilities: [
      { id: 'discovery', title: '在现场选对场景', lessons: ['6.13', '6.14'], must: true },
      { id: 'rag', title: '带引用和拒答的知识库', lessons: ['4.14', '4.20'], must: true },
      { id: 'eval', title: '量出回答的好坏', lessons: ['4.15', '4.19'], must: true },
      {
        id: 'integration',
        title: '接入企业的老系统',
        lessons: ['6.10', '6.11', '9.20'],
        must: true,
      },
      { id: 'sso', title: '接入企业账号', lessons: ['2.14', '6.9'], must: true },
      { id: 'release', title: '发布、监控和回滚', lessons: ['6.6', '6.7', '11.3'], must: true },
      { id: 'handover', title: '交付以后的运营和交接', lessons: ['6.15', '6.16'], must: true },
      { id: 'k8s', title: '部署到客户的集群', lessons: ['6.8'], must: false },
    ],
  },
];
