import assert from 'node:assert/strict';
import test from 'node:test';
import { validateRunEvent } from '../src/index.ts';
import { listJson, readJson } from './support.mjs';
import { schemaValidator } from './schemas.mjs';

const directory = 'fixtures/projection/';
const names = listJson(directory).filter((name) => name !== 'fixture.schema');
const checkShape = schemaValidator(`${directory}fixture.schema.json`);
const KNOWN = new Set(readJson('schemas/run-event.schema.json').$defs.EventType.enum);

const NODE_STATUS = {
  'node.scheduled': 'queued',
  'node.started': 'running',
  'node.child_started': 'running',
  'iteration.started': 'running',
  'human.requested': 'waiting_human',
  'node.completed': 'completed',
  'node.skipped': 'skipped',
  'node.cancelled': 'cancelled',
};
const RUN_STATUS = {
  'run.started': 'running',
  'run.completed': 'completed',
  'run.failed': 'failed',
  'run.cancelled': 'cancelled',
};

/** 照画布状态的规则投影，用来核对手写的 expect */
function project(frames) {
  const view = { run: { status: 'running', lastSeq: 0 }, nodes: {} };
  const containers = {};
  for (const { seq, event, data } of frames) {
    if (seq <= view.run.lastSeq) continue;
    view.run.lastSeq = seq;
    if (event in RUN_STATUS) view.run.status = RUN_STATUS[event];
    if (event === 'run.failed') view.run.error = data.error;

    const waiting = event === 'timer.set' && data.purpose === 'wait';
    const failed = event === 'node.failed' && (data.will_retry ? 'retrying' : 'failed');
    const status = NODE_STATUS[event] ?? (waiting ? 'running' : failed);
    if (status) {
      const node = (view.nodes[data.node] ??= { status, attempt: 0 });
      node.status = status;
      if (data.attempt !== undefined) node.attempt = data.attempt;
      if (event === 'node.scheduled') {
        delete node.error;
        delete node.retryAt;
      }
      if (data.port !== undefined) node.port = data.port;
      if (data.pinned) node.pinned = true;
      if (failed) node.error = { code: data.error.code, message: data.error.message };
      if (data.retry_at !== undefined) node.retryAt = data.retry_at;
    }

    if (event === 'node.scheduled' && data.item_count !== undefined) {
      containers[data.node] = { itemCount: data.item_count, iterations: {} };
    } else if (event === 'iteration.started') {
      (containers[data.node] ??= { iterations: {} }).iterations[data.index] = 'running';
    } else if (event === 'iteration.completed') {
      containers[data.node].iterations[data.index] = data.status;
    }
  }
  return { view, containers };
}

test('样例的数量，带容器的、带重复帧和不认识的事件类型的都有', () => {
  assert.ok(names.length >= 6);
  const fixtures = names.map((name) => readJson(`${directory}${name}.json`));
  assert.ok(fixtures.some(({ expect }) => expect.some(({ features }) => features?.containers)));
  assert.ok(
    fixtures.some(
      ({ frames }) =>
        new Set(frames.map(({ seq }) => seq)).size < frames.length &&
        frames.some(({ event }) => !KNOWN.has(event)),
    ),
  );
});

for (const name of names) {
  test(`${name}：格式合规，照规则投影得到 expect`, () => {
    const fixture = readJson(`${directory}${name}.json`);
    assert.deepEqual(checkShape(fixture), []);
    const { frames, expect } = fixture;
    for (const { afterSeq, view, features } of expect) {
      const actual = project(frames.filter(({ seq }) => seq <= afterSeq));
      assert.deepEqual(actual.view, view, `序号 ${afterSeq} 之后`);
      if (features?.containers) assert.deepEqual(actual.containers, features.containers);
    }
    assert.equal(expect.at(-1).afterSeq, Math.max(...frames.map(({ seq }) => seq)));
    if (frames.some(({ event }) => !KNOWN.has(event))) return;
    for (const { event, ...rest } of frames) {
      assert.deepEqual(validateRunEvent({ ...rest, run_id: 'run_p', type: event }), []);
    }
  });
}
