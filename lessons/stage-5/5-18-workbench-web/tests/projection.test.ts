import {
  answer,
  answered,
  check,
  entry,
  project,
  requested,
  started,
  test,
  waiting,
} from './support';

test('只采用同一个任务的连续事件，停下以后来的不算', () => {
  {
    const other = entry(
      2,
      { type: 'run.failed', data: { error: { code: 'internal_error', message: '其他任务' } } },
      'run_b',
    );
    const otherReply = entry(
      2,
      { type: 'message.completed', data: { message_id: 'msg_b', content: '其他任务的答复' } },
      'run_b',
    );
    const log = [otherReply, waiting, answered, other, started, answered, requested];
    const view = project('run_a', log);
    check(
      [view.status, view.answer, view.approval?.callId],
      ['waiting_approval', answer.answer, 'call_a'],
      '合并乱序、重发及串入其他任务的事件',
    );
    check(project('run_a', [started, waiting]).approval, null, '时间线中间缺两个序号');
  }
  {
    const stopped = entry(2, { type: 'run.cancelled', data: {} });
    const late = entry(3, {
      type: 'message.completed',
      data: { message_id: 'msg_a', content: '晚到回答' },
    });
    const view = project('run_a', [started, stopped, late]);
    check(
      [view.status, view.answer, view.approval],
      ['cancelled', '', null],
      '停止后投影晚到的回复',
    );
    const stoppedLater = entry(5, { type: 'run.cancelled', data: {} });
    const gone = project('run_a', [started, answered, requested, waiting, stoppedLater]);
    check(
      [gone.status, gone.approval, gone.nodes[1]?.state],
      ['cancelled', null, 'skipped'],
      '等待确认时停止，看任务状态、确认表单和「人工确认」那一步',
    );
    const broken = entry(2, {
      type: 'run.failed',
      data: { error: { code: 'internal_error', message: '知识库响应超时' } },
    });
    for (const [action, last, state] of [
      ['还在等答复', [], 'active'],
      ['等答复时停止', [stopped], 'skipped'],
      ['提问失败', [broken], 'failed'],
    ] as const) {
      const { nodes } = project('run_a', [started, ...last]);
      check(nodes[0]?.state, state, `${action}，看「检索制度」那一步`);
    }
    const afterAnswer = project('run_a', [
      started,
      answered,
      entry(3, { type: 'run.cancelled', data: {} }),
    ]);
    check(afterAnswer.nodes[0]?.state, 'done', '停止任务时保留已完成的检索');

    const log = [started, answered, requested, waiting];
    const unrelated = entry(5, {
      type: 'tool.failed',
      data: { call_id: 'call_other', error: { code: 'tool_rejected', message: '其他调用被拒绝' } },
    });
    const stillWaiting = project('run_a', [...log, unrelated]);
    check(
      [stillWaiting.approval?.callId, stillWaiting.nodes[2]?.state, stillWaiting.issue],
      ['call_a', 'ready', ''],
      '等待审批时忽略其他调用的失败',
    );

    const approved = entry(5, {
      type: 'tool.approval_resolved',
      data: {
        call_id: 'call_a',
        decision: 'approve',
        arguments: { title: '草案', content: '原报告' },
      },
    });
    const failed = entry(6, {
      type: 'tool.failed',
      data: { call_id: 'call_a', error: { code: 'tool_error', message: '保存失败' } },
    });
    const afterFailure = project('run_a', [...log, approved, failed]);
    check(
      [afterFailure.status, afterFailure.nodes[2]?.state, afterFailure.issue, afterFailure.report],
      ['running', 'failed', '保存失败', null],
      '仅更新匹配失败的工具，不提前结束任务',
    );
    const saved = entry(6, {
      type: 'tool.completed',
      data: { call_id: 'call_a', result: { note_id: 'note_a' } },
    });
    const ended = entry(7, { type: 'run.completed', data: { output: '原报告' } });
    const finished = project('run_a', [...log, approved, saved, ended]);
    check(
      [finished.status, finished.nodes.map(({ state }) => state)],
      ['completed', ['done', 'done', 'done']],
      '批准以后报告生成，看三步的状态',
    );
  }
});

test('回放只显示截止那一步已有的内容', () => {
  const log = [started, answered, requested, waiting];
  const views = [0, 1, 2, 4].map((seq) => project('run_a', log, seq));
  check(
    views.map((view) => [view.status, view.citations.length, !!view.approval]),
    [
      ['idle', 0, false],
      ['running', 0, false],
      ['running', 1, false],
      ['waiting_approval', 1, true],
    ],
    '将回放滑杆移到不同事件之后',
  );
  const refusal = '当前制度没有足够证据。';
  const refusedMessage = {
    ...entry(2, { type: 'message.completed', data: { message_id: 'msg_a', content: refusal } }),
    refusal,
  };
  const refusedRun = entry(3, { type: 'run.completed', data: { output: refusal } });
  const refusedView = project('run_a', [started, refusedMessage, refusedRun]);
  check(
    [refusedView.answer, refusedView.issue, refusedView.nodes.map(({ state }) => state)],
    ['', refusal, ['done', 'skipped', 'skipped']],
    '从拒答消息投影提示，完成后跳过审核和生成',
  );
});
