import assert from 'node:assert/strict';
import test from 'node:test';
import { checkLog, hashOf, validatePlan, validateRunEvent } from '../src/index.ts';
import { listJson, readJson } from './support.mjs';
import { schemaValidator } from './schemas.mjs';

const checkShape = schemaValidator('fixtures/kernel/fixture.schema.json');
const TERMINALS = new Set(['run.completed', 'run.failed', 'run.cancelled']);

/** 每一级认识的引擎节点类型、处理的输入事件；带 kind 的节点从第 1 级就认识 */
const LEVELS = {
  L1: { types: ['core/compose'], inputs: ['run.started', 'node.completed', 'node.failed'] },
  L2: {
    types: ['core/compose', 'core/branch'],
    inputs: ['run.started', 'node.completed', 'node.failed'],
  },
};

for (const [level, { types, inputs }] of Object.entries(LEVELS)) {
  const names = listJson(`fixtures/kernel/${level}/`);

  test(`${level} 不少于 12 组`, () => assert.ok(names.length >= 12));

  for (const name of names) {
    const sample = readJson(`fixtures/kernel/${level}/${name}.json`);
    const plan =
      typeof sample.plan === 'string' ? readJson(`fixtures/${sample.plan}`) : sample.plan;

    test(`${level}/${name}：写法合规，事件连成日志后逐条合规，到终态的通过 checkLog`, () => {
      assert.deepEqual(checkShape(sample), []);
      assert.deepEqual(validatePlan(plan), []);
      const log = toLog(sample);
      for (const event of log) assert.deepEqual(validateRunEvent(event), [], `序号 ${event.seq}`);
      assert.equal(log[0].data.workspace_id, 'ws_demo');
      assert.equal(log[0].data.plan_hash, hashOf(plan));
      assert.deepEqual(log[0].data.definition.hash, plan.definition.hash);
      if (TERMINALS.has(log.at(-1).type)) assert.deepEqual(checkLog(log), []);
    });

    test(`${level}/${name}：只用这一级认识的节点类型和事件`, () => {
      for (const node of plan.nodes) {
        assert.ok(node.kind !== undefined || types.includes(node.type), node.type);
        assert.equal(node.policy.onError, 'fail');
        assert.equal(node.policy.retry?.max ?? 0, 0);
      }
      for (const { in: event } of sample.steps) {
        assert.ok(inputs.includes(event.type), event.type);
        if (event.type === 'node.failed') assert.equal(event.data.will_retry, false);
      }
    });
  }
}

test('L1 有失败即停、取消在途节点的样例', () => {
  const stopped = listJson('fixtures/kernel/L1/').filter((name) => {
    const { steps } = readJson(`fixtures/kernel/L1/${name}.json`);
    return steps.at(-1).out.some(({ type }) => type === 'node.cancelled');
  });
  assert.ok(stopped.length > 0);
});

test('L1 有流程的 outputs 取不到值的样例：节点都完成了，运行失败，不指到节点', () => {
  const { steps } = readJson('fixtures/kernel/L1/outputs-missing-value.json');
  const [{ type, data }] = steps.at(-1).out;
  assert.equal(type, 'run.failed');
  assert.equal(data.error.code, 'binding_failed');
  assert.match(data.error.message, /approver/);
  assert.equal(data.error.node, undefined);
});

/** in 和 out 依次连成一条日志 */
function toLog({ run_id, steps }) {
  let seq = 0;
  return steps.flatMap((step) =>
    [step.in, ...step.out].map(({ type, data }) => ({
      seq: ++seq,
      run_id,
      type,
      at: step.in.at,
      data,
    })),
  );
}
