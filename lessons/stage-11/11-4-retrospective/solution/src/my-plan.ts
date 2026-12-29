import type { ReviewPlan } from './types.ts';

// region head
export const myPlan: ReviewPlan = {
  title: '工作台复盘：从对话页到能回滚的发布',
  scope:
    '复盘第 1、2、5、11 阶段里我自己写过的部分。模型全程是本地模拟的，没有真实用户，也没有真实流量。',
  // endregion head

  // region decisions
  decisions: [
    {
      question: '任务的事件怎么推给页面？',
      options: ['每秒轮询', '每个任务一条 SSE', '所有任务共用一条 WebSocket'],
      choice: '每个任务一条 SSE',
      reason: '事件只从服务端流向页面，断线后带上序号就能接着读，这套规则 SSE 自带。',
      cost: '同一个域名的 HTTP/1.1 连接最多 6 条，标签页一多就占满。',
      revisit: '同一个窗口要同时看两个以上任务时，改走实时网关的 WebSocket。',
      evidence: [
        'projects/agent-core/contract-tests/tests/07-resume.test.ts',
        'projects/realtime-gateway/spec/README.md',
      ],
    },
    {
      question: '新版本先放给多少会话？',
      options: ['滚动，一个实例一个实例换', '蓝绿，一次全切', '金丝雀，先放 10%'],
      choice: '金丝雀，先放 10%',
      reason: '出错时最多伤到一成会话，把比例改成 0 就回到旧版本。',
      cost: '新旧两版要能同时在线，改表结构只能先加后删。',
      revisit: '流量小到 10% 凑不够一个窗口的最少请求数时，改用蓝绿。',
      evidence: ['11.3', 'lessons/stage-11/11-3-launch-drill/examples/drill-report.md'],
    },
  ],
  // endregion decisions

  // region claims
  claims: [
    {
      claim: '断线重连以后，事件不重复、不遗漏、顺序正确。',
      status: 'verified',
      evidence: ['projects/agent-core/contract-tests/tests/07-resume.test.ts'],
    },
    {
      claim: '新版本说到一半就断时，监控 2 秒发现并切回旧版本。',
      status: 'verified',
      evidence: ['lessons/stage-11/11-3-launch-drill/examples/drill-report.md'],
    },
    {
      claim: '接上真实模型以后，九成五的首字时间在 2 秒以内。',
      status: 'unverified',
      evidence: ['2.15'],
      next: 'N1',
    },
  ],
  risks: [
    { risk: '模拟模型从不限流，重试写得对不对，没有真的试过。', next: 'N1' },
    { risk: '确认框里的字来自模型，用户可能没看清就点了同意。', next: 'N2' },
  ],
  // endregion claims

  // region products
  role: 'agent-frontend',
  products: [
    {
      name: '流式对话客户端',
      ref: 'lessons/stage-1/1-14-streaming-chat-client/solution/src/useRunEvents.ts',
      shows: ['stream'],
    },
    {
      name: '执行过程回放',
      ref: 'lessons/stage-5/5-6-run-replay/solution/src/projectReplay.ts',
      shows: ['timeline'],
    },
    {
      name: 'Agent 服务核心（Node 版）',
      ref: 'projects/agent-core/node/README.md',
      shows: ['bff'],
    },
    {
      name: '上线演练记录',
      ref: 'lessons/stage-11/11-3-launch-drill/examples/drill-report.md',
      shows: ['release'],
    },
  ],
  // endregion products

  // region steps
  nextSteps: [
    {
      id: 'N1',
      action: '给对话接上一个真实模型，记下每次运行的首字时间、限流次数和费用。',
      owner: '林晓',
      sample: '4.15 的 6 道评测题各跑 10 遍，晚上 8 点和早上 10 点各一次。',
      doneWhen: '得到一张 120 次运行的表，能算出首字时间的 P95；触发过的限流都重试成功。',
      closes: 'eval',
    },
    {
      id: 'N2',
      action: '重做确认卡片：先写清会发生什么，再放模型给的理由。',
      owner: '林晓',
      sample: '找 5 个没用过工作台的同事，每人看 6 张卡片，其中 2 张参数被改过。',
      doneWhen: '10 张改过的卡片里至少认出 9 张，记录和改动前后的截图放进作品集。',
      closes: 'approval',
    },
    {
      id: 'N3',
      action: '给 1000 条消息的会话录一次性能记录，写清最慢的一帧花在哪里。',
      owner: '林晓',
      sample: 'CPU 降速 4 倍，同一段会话录 3 次。',
      doneWhen: '最长的一帧低于 50 毫秒，或者写明卡在哪个函数、打算怎么改。',
      closes: 'web-perf',
    },
  ],
};
// endregion steps
