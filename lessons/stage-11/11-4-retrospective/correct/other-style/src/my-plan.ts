import type { ReviewPlan } from './types.ts';

/** 目标是前线部署工程师，另一批产物，另一批缺口 */
export const myPlan: ReviewPlan = {
  title: '差旅知识库交付复盘',
  scope: '只包括知识库和企业对接两块，用的是课程里虚构的制度，没有接过真实客户。',
  role: 'fde',
  decisions: [
    {
      question: '审批结果怎么告诉企业系统？',
      options: ['提交以后直接调用对方接口', '先写进发件箱，再由后台发送'],
      choice: '先写进发件箱，再由后台发送',
      reason: '对方停机时，已经批准的单不会丢，恢复后自动补发。',
      cost: '同一条可能发两次，对方要按编号去重。',
      revisit: '对方提供了消息队列，并且能和我们的数据库一起提交时。',
      evidence: ['9.20', 'site/docs/stage-9/9-20-enterprise-integration/index.mdx'],
    },
    {
      question: '没有依据的问题怎么答？',
      options: ['让模型凭常识回答', '说明没有找到依据'],
      choice: '说明没有找到依据',
      reason: '报销金额答错，员工要自己掏钱。',
      cost: '有些本来能答对的问题也被拒绝了。',
      revisit: '每周被拒绝的问题里，有一半以上其实写在制度里时。',
      evidence: ['4.14', '4.20'],
    },
  ],
  claims: [
    {
      claim: '同一次企业回调重复到达，只处理一次。',
      status: 'verified',
      evidence: ['lessons/stage-9/9-20-enterprise-integration/examples/drill.mjs'],
    },
    {
      claim: '真实的差旅制度也能答对八成以上的问题。',
      status: 'unverified',
      evidence: [],
      next: 'eval-real',
    },
  ],
  risks: [{ risk: '客户的制度是扫描件，解析出来的数字可能是错的。', next: 'eval-real' }],
  products: [
    {
      name: '企业知识库智能体',
      ref: 'site/docs/stage-4/4-20-knowledge-base-agent/index.mdx',
      shows: ['rag'],
    },
    {
      name: '企业系统对接服务',
      ref: 'lessons/stage-9/9-20-enterprise-integration/examples/drill.mjs',
      shows: ['integration', 'sso'],
    },
    { name: '我的演练记录', ref: 'https://example.com/drill', shows: ['release'] },
  ],
  nextSteps: [
    {
      id: 'eval-real',
      action: '用一份公开的差旅制度重做评测集。',
      owner: '周宁',
      sample: '40 道题，其中 10 道制度里没有写。',
      doneWhen: '答对 32 道以上，10 道没写的全部拒答，结果写进评测报告。',
      closes: 'eval',
    },
    {
      id: 'interview',
      action: '找一位做行政的朋友，访谈她每周重复做的事。',
      owner: '周宁',
      sample: '一次 45 分钟的访谈。',
      doneWhen: '写出三个候选场景，每个都有频率和现在花的时间。',
      closes: 'discovery',
    },
    {
      id: 'runbook',
      action: '给知识库写一份交接手册。',
      owner: '周宁',
      sample: '请没做过这个项目的同事照着做一遍。',
      doneWhen: '他不问我，也能导入新制度、回滚到旧版本。',
      closes: 'handover',
    },
  ],
};
