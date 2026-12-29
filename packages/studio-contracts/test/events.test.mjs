import assert from 'node:assert/strict';
import { readdirSync } from 'node:fs';
import test from 'node:test';
import { checkLog, hashOf, validateRunEvent } from '../src/index.ts';
import { readJson, readText } from './support.mjs';

const read = (name) =>
  readText(`fixtures/events/valid/${name}`)
    .trimEnd()
    .split('\n')
    .map((line) => JSON.parse(line));

for (const name of readdirSync(new URL('../fixtures/events/valid/', import.meta.url))) {
  test(`${name}：逐条合规，整条日志通过 checkLog`, () => {
    const events = read(name);
    for (const event of events) assert.deepEqual(validateRunEvent(event), [], `序号 ${event.seq}`);
    assert.deepEqual(checkLog(events), []);
  });
}

test('局部运行：哈希是真实值，沿用的节点没有派发，改坏了判得出', () => {
  const events = read('partial-run.jsonl');
  const plan = readJson('fixtures/plan/valid/hello-claim.json');
  const { plan_hash, definition, derived_from } = events[0].data;
  assert.equal(plan_hash, hashOf(plan));
  assert.equal(definition.hash, plan.definition.hash);
  assert.deepEqual(derived_from.pinned, ['read']);
  assert.deepEqual(
    events.filter(({ data }) => data.node === 'read').map(({ type, data }) => [type, data.pinned]),
    [['node.completed', true]],
  );

  const broken = (change) => {
    const copy = structuredClone(events);
    change(copy);
    return checkLog(copy).map(({ rule, seq }) => [rule, seq]);
  };
  assert.deepEqual(
    broken((log) => delete log[0].data.derived_from),
    [['node_order', 2]],
  );
  assert.deepEqual(
    broken((log) => (log[0].data.derived_from.pinned = ['summary'])),
    [['node_order', 2]],
  );
  assert.deepEqual(
    broken((log) => delete log[1].data.pinned),
    [['node_order', 2]],
  );
});
