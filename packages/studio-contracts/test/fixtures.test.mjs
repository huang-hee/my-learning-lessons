import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readdirSync } from 'node:fs';
import test from 'node:test';
import {
  canonicalize,
  checkLog,
  CORE_NODE_TYPES,
  hashOf,
  strictParse,
  validateAgent,
  validateBindings,
  validateCompileRequest,
  validateCondition,
  validateDiagnostic,
  validateExecutorMessage,
  validatePlan,
  validatePluginManifest,
  validateRule,
  validateRunEvent,
  validateWorkflow,
} from '../src/index.ts';
import { logicOf } from './derive-plan.mjs';
import { checkStructure } from './structure.mjs';
import { listJson, readJson, readText } from './support.mjs';

const ASSETS = {
  workflow: validateWorkflow,
  plan: validatePlan,
  manifest: validatePluginManifest,
  rule: validateRule,
  agent: validateAgent,
};
/** 样例的名字，不含和它放在一起的 *.expect.json、*.catalog.json */
const samples = (directory) => listJson(directory).filter((name) => !name.includes('.'));
const logs = (directory) =>
  readdirSync(new URL(`../${directory}`, import.meta.url)).filter((name) =>
    name.endsWith('.jsonl'),
  );
const readLog = (path) =>
  readText(path)
    .trimEnd()
    .split('\n')
    .map((line) => JSON.parse(line));

/** 资产正文的入口：先严格解析，再过校验函数，两边指到同一处的只算一次 */
function checkAsset(text, validate) {
  const parsed = strictParse(text);
  const issues = [
    ...(parsed.issues ?? []),
    ...('value' in parsed
      ? validate(parsed.value).map((issue) => ({ ...issue, code: 'schema_violation' }))
      : []),
  ];
  return unique(issues);
}
const unique = (issues) => [
  ...new Set(issues.map(({ code, pointer }) => `${code} ${pointer}`).sort()),
];
const expected = ({ code, pointers }) => unique(pointers.map((pointer) => ({ code, pointer })));

for (const [kind, validate] of Object.entries(ASSETS)) {
  for (const name of samples(`fixtures/${kind}/valid/`)) {
    test(`${kind}/valid/${name} 合规`, () => {
      assert.deepEqual(checkAsset(readText(`fixtures/${kind}/valid/${name}.json`), validate), []);
    });
  }
}

for (const kind of ['manifest', 'rule', 'agent']) {
  for (const name of samples(`fixtures/${kind}/invalid/`)) {
    const path = `fixtures/${kind}/invalid/${name}`;
    test(`${kind}/invalid/${name} 被拒，位置和期望的一致`, () => {
      const issues = checkAsset(readText(`${path}.json`), ASSETS[kind]);
      assert.deepEqual(issues, expected(readJson(`${path}.expect.json`)));
    });
  }
}

for (const name of samples('fixtures/executor/valid/')) {
  test(`executor/valid/${name} 合规`, () => {
    const { type, value } = readJson(`fixtures/executor/valid/${name}.json`);
    assert.deepEqual(validateExecutorMessage(type, value), []);
  });
}
for (const name of samples('fixtures/executor/invalid/')) {
  test(`executor/invalid/${name} 被拒，位置和期望的一致`, () => {
    const { type, value } = readJson(`fixtures/executor/invalid/${name}.json`);
    const issues = validateExecutorMessage(type, value);
    assert.deepEqual(
      unique(issues.map((issue) => ({ ...issue, code: 'schema_violation' }))),
      expected(readJson(`fixtures/executor/invalid/${name}.expect.json`)),
    );
  });
}

// region 定义的反样例

const invalidWorkflows = samples('fixtures/workflow/invalid/').map((name) => {
  const path = `fixtures/workflow/invalid/${name}`;
  return { name, path, expect: readJson(`${path}.expect.json`) };
});

for (const { name, path, expect } of invalidWorkflows) {
  test(`workflow/invalid/${name}：期望文件是合规的诊断，至少一条 error`, () => {
    assert.deepEqual(Object.keys(expect), ['stage', 'diagnostics']);
    for (const diagnostic of expect.diagnostics) {
      assert.deepEqual(validateDiagnostic(diagnostic), []);
    }
    assert.ok(expect.diagnostics.some(({ severity }) => severity === 'error'));
  });

  if (expect.stage === 'structure') {
    test(`workflow/invalid/${name}：结构阶段判出，诊断码和位置和期望的一致`, () => {
      const text = readText(`${path}.json`);
      const issues = checkAsset(text, validateWorkflow);
      const found = issues.length > 0 ? issues : unique(checkStructure(JSON.parse(text)));
      assert.deepEqual(found, unique(expect.diagnostics));
    });
  } else {
    test(`workflow/invalid/${name}：结构合规，和目录组成编译请求，由编译器判`, () => {
      const definition = readJson(`${path}.json`);
      assert.deepEqual(checkStructure(definition), []);
      const catalog = readJson(`${path}.catalog.json`);
      const request = { definition, definitionHash: hashOf(logicOf(definition)), catalog };
      assert.deepEqual(validateCompileRequest(request), []);
      for (const { pointer } of expect.diagnostics) resolvePointer(definition, pointer);
    });
  }
}

test('params 里的条件和绑定由编译器查：位置就是校验函数给的位置接在参数后面', () => {
  for (const [name, validate, param] of [
    ['param-structures', validateCondition, '/until'],
    ['param-bad-template', validateBindings, '/vars'],
    ['param-condition-too-deep', validateCondition, '/cases/0/when'],
  ]) {
    const path = `fixtures/workflow/invalid/${name}`;
    const [{ params }] = readJson(`${path}.json`).nodes;
    const issues = validate(resolvePointer(params, param));
    assert.deepEqual(
      unique(prefixed(issues, `/nodes/0/params${param}`)),
      unique(readJson(`${path}.expect.json`).diagnostics),
      name,
    );
  }
});
const prefixed = (issues, prefix) =>
  issues.map(({ pointer }) => ({ code: 'param_invalid', pointer: `${prefix}${pointer}` }));

function resolvePointer(value, pointer) {
  for (const key of pointer.split('/').slice(1)) {
    assert.ok(Object.hasOwn(value, key), `${pointer} 指到了没有的位置`);
    value = value[key];
  }
  return value;
}

test('每个诊断码、每种内置节点类型都有反样例', () => {
  const { StructureCode, GraphCode, WarningCode, ReferenceCode } = readJson(
    'schemas/diagnostic.schema.json',
  ).$defs;
  const codes = invalidWorkflows.flatMap(({ expect }) => expect.diagnostics.map((d) => d.code));
  assert.deepEqual(
    [...new Set(codes)].sort(),
    [StructureCode, GraphCode, WarningCode, ReferenceCode].flatMap((c) => c.enum).sort(),
  );
  const rejected = invalidWorkflows
    .filter(({ expect }) => expect.stage !== 'structure')
    .flatMap(({ path, expect }) => {
      const definition = readJson(`${path}.json`);
      return expect.diagnostics
        .map(({ pointer }) => /^\/nodes\/\d+/.exec(pointer)?.[0])
        .filter((pointer) => pointer !== undefined)
        .map((pointer) => resolvePointer(definition, pointer).type);
    });
  for (const { type } of CORE_NODE_TYPES) assert.ok(rejected.includes(type), type);
});

test('每种内置节点类型都有正样例', () => {
  const used = new Set();
  const visit = ({ nodes }) => {
    for (const { type, body } of nodes) {
      used.add(type);
      if (body !== undefined) visit(body);
    }
  };
  for (const name of samples('fixtures/workflow/valid/')) {
    visit(readJson(`fixtures/workflow/valid/${name}.json`));
  }
  for (const { type } of CORE_NODE_TYPES) assert.ok(used.has(type), type);
});

// endregion 定义的反样例

// region 事件

for (const name of samples('fixtures/events/invalid/').filter(
  (name) => !logs('fixtures/events/invalid/').includes(`${name}.jsonl`),
)) {
  test(`events/invalid/${name}.json 被拒，位置和期望的一致`, () => {
    const issues = validateRunEvent(readJson(`fixtures/events/invalid/${name}.json`));
    assert.deepEqual(
      unique(issues.map((issue) => ({ ...issue, code: 'schema_violation' }))),
      expected(readJson(`fixtures/events/invalid/${name}.expect.json`)),
    );
  });
}

for (const file of logs('fixtures/events/invalid/')) {
  test(`events/invalid/${file}：逐条合规，checkLog 判出的和期望的一致`, () => {
    const events = readLog(`fixtures/events/invalid/${file}`);
    for (const event of events) assert.deepEqual(validateRunEvent(event), []);
    const expect = readJson(`fixtures/events/invalid/${file.replace('.jsonl', '.expect.json')}`);
    assert.deepEqual(
      checkLog(events).map(({ rule, seq }) => ({ rule, seq })),
      expect.log,
    );
  });
}

for (const file of logs('fixtures/events/tolerate/')) {
  test(`events/tolerate/${file}：Schema 逐条拒绝，都只因为不认识的字段或类型`, () => {
    const { enum: known } = readJson('schemas/run-event.schema.json').$defs.EventType;
    for (const event of readLog(`fixtures/events/tolerate/${file}`)) {
      const issues = validateRunEvent(event);
      assert.ok(issues.length > 0);
      const reason = known.includes(event.type) ? /^不认识的字段$/ : /^只能是 .* 之一$/;
      for (const { message } of issues) assert.match(message, reason);
    }
  });
}

test('智能体运行的 14 种事件在完整日志里都出现过', () => {
  const events = logs('fixtures/events/valid/')
    .map((file) => readLog(`fixtures/events/valid/${file}`))
    .filter(([first]) => first.data.kind === 'agent')
    .flat();
  const agentTypes = readJson('schemas/run-event.schema.json').$defs.EventType.enum.filter(
    (type) => !/^(node|iteration|human|timer)\./.test(type),
  );
  assert.deepEqual([...new Set(events.map(({ type }) => type))].sort(), agentTypes.sort());
});

// endregion 事件

for (const name of samples('fixtures/strict/')) {
  test(`strict/${name}：收或拒、诊断码和位置和期望的一致`, () => {
    const { text, expect } = readJson(`fixtures/strict/${name}.json`);
    const parsed = strictParse(text);
    const issues = checkAsset(text, validatePluginManifest);
    if (expect.accept) return assert.deepEqual([parsed.ok, issues], [true, []]);
    assert.equal(parsed.ok, expect.by !== 'strictParse');
    assert.deepEqual(issues, unique([expect]));
  });
}

for (const name of samples('fixtures/canonical/')) {
  test(`canonical/${name}：规范化字节和哈希和期望的一致`, () => {
    const { input, base64, hash } = readJson(`fixtures/canonical/${name}.json`);
    const bytes = Buffer.from(base64, 'base64');
    assert.equal(canonicalize(input), bytes.toString('utf8'));
    assert.equal(hashOf(input), hash);
    assert.equal(hash, `sha256:${createHash('sha256').update(bytes).digest('hex')}`);
  });
}

test('各组样例的数量', () => {
  const count = (directory) => samples(directory).length;
  for (const kind of ['workflow', 'executor', 'manifest', 'rule', 'agent']) {
    assert.ok(count(`fixtures/${kind}/valid/`) >= 5, kind);
    assert.ok(count(`fixtures/${kind}/invalid/`) >= 6, kind);
  }
  assert.ok(count('fixtures/plan/valid/') >= 5);
  assert.ok(logs('fixtures/events/valid/').length >= 5);
  assert.ok(count('fixtures/events/invalid/') >= 6);
  assert.ok(logs('fixtures/events/tolerate/').length >= 4);
  assert.ok(count('fixtures/strict/') >= 7);
  assert.ok(count('fixtures/canonical/') >= 6);
});

test('每个反样例都有期望文件，没有多出来的', () => {
  for (const kind of ['workflow', 'events', 'executor', 'manifest', 'rule', 'agent']) {
    const files = readdirSync(new URL(`../fixtures/${kind}/invalid/`, import.meta.url));
    const names = files.map((file) => file.split('.')[0]);
    for (const name of new Set(names)) {
      assert.ok(files.includes(`${name}.expect.json`), `${kind}/${name}`);
      assert.ok(files.includes(`${name}.json`) || files.includes(`${name}.jsonl`), name);
    }
  }
});
