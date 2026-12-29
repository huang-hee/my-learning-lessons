import assert from 'node:assert/strict';
import test from 'node:test';
import {
  BUILTIN_TOOLS,
  CORE_NODE_TYPES,
  hashOf,
  validateCompileRequest,
  validateCompileResponse,
  validatePlan,
  validateWorkflow,
} from '../src/index.ts';
import { derivePlan, logicOf } from './derive-plan.mjs';
import { listJson, readAsset, readJson } from './support.mjs';

const builtinFlows = ['batch-check', 'expense-precheck', 'hello-claim'];

test('三份内置流程的定义、目录和计划齐全', () => {
  const definitions = listJson('fixtures/workflow/valid/').filter((n) => !n.includes('.'));
  for (const name of builtinFlows) {
    assert.ok(definitions.includes(name));
    assert.deepEqual(validateWorkflow(readAsset(`fixtures/workflow/valid/${name}.json`)), []);
  }
  const plans = listJson('fixtures/plan/valid/');
  assert.deepEqual(plans, definitions, '每份定义各有一份计划');
});

for (const name of listJson('fixtures/plan/valid/')) {
  const definition = readAsset(`fixtures/workflow/valid/${name}.json`);
  const catalog = readJson(`fixtures/workflow/valid/${name}.catalog.json`);
  const plan = readAsset(`fixtures/plan/valid/${name}.json`);

  test(`${name}：定义和目录能组成合规的编译请求`, () => {
    const request = { definition, definitionHash: hashOf(logicOf(definition)), catalog };
    assert.deepEqual(validateCompileRequest(request), []);
  });

  if (builtinFlows.includes(name)) {
    test(`${name}：目录带着全部内置节点类型和工具`, () => {
      assert.deepEqual(catalog.nodeTypes, CORE_NODE_TYPES);
      assert.deepEqual(catalog.tools, BUILTIN_TOOLS);
    });
  }

  test(`${name}：计划合规，没有 hash，能当编译响应`, () => {
    assert.deepEqual(validatePlan(plan), []);
    const outputsType = { type: 'object' };
    assert.deepEqual(validateCompileResponse({ ok: true, plan, outputsType, diagnostics: [] }), []);
    const hashed = { ...plan, hash: hashOf(plan) };
    assert.deepEqual(validatePlan(hashed), []);
    const response = { ok: true, plan: hashed, outputsType, diagnostics: [] };
    assert.deepEqual(
      validateCompileResponse(response).map(({ pointer }) => pointer),
      ['/plan/hash'],
    );
  });

  test(`${name}：节点的先后、策略默认值、kind、in、out、refs 和由定义推出的相同`, () => {
    assert.deepEqual(plan, derivePlan(definition, catalog));
  });
}
