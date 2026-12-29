// 手写的类型和 Schema 对得上：字段名、必填、字符串枚举逐个比对，挡住只改了一边的情况。
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import ts from 'typescript';
import { validateExecutorMessage, validateRunEvent } from '../src/index.ts';
import { readJson } from './support.mjs';

const configFile = fileURLToPath(new URL('../tsconfig.json', import.meta.url));
const config = ts.getParsedCommandLineOfConfigFile(configFile, {}, ts.sys);
const entry = fileURLToPath(new URL('../src/index.ts', import.meta.url));
const program = ts.createProgram([entry], config.options);
const checker = program.getTypeChecker();
const source = program.getSourceFile(entry);
const exported = new Map(
  checker
    .getExportsOfModule(checker.getSymbolAtLocation(source))
    .map((symbol) => [symbol.name, checker.getDeclaredTypeOfSymbol(symbol)]),
);

/** 类型名 → Schema 里的位置。条件在两边的写法不同（Schema 按层展开），由 validate.test.mjs 核对 */
const PAIRS = {
  TypeDescriptor: 'common#TypeDescriptor',
  ErrorResponse: 'common#ErrorResponse',
  Binding: 'common#Binding',
  WorkflowDefinition: 'workflow',
  Plan: 'plan',
  CompileRequest: 'compile#CompileRequest',
  CompileResponse: 'compile#CompileResponse',
  Diagnostic: 'diagnostic',
  ClaimRequest: 'executor#ClaimRequest',
  ClaimResponse: 'executor#ClaimResponse',
  HeartbeatRequest: 'executor#HeartbeatRequest',
  HeartbeatResponse: 'executor#HeartbeatResponse',
  CompleteRequest: 'executor#CompleteRequest',
  FailRequest: 'executor#FailRequest',
  AcceptedResponse: 'executor#AcceptedResponse',
  ProtocolErrorCode: 'executor#ProtocolErrorCode',
  PluginInvocation: 'plugin-abi#Invocation',
  PluginResult: 'plugin-abi#Result',
  PluginHostRequest: 'plugin-abi#HostRequest',
  PluginErrorCode: 'plugin-abi#PluginErrorCode',
  PluginManifest: 'plugin-manifest',
  Rule: 'rule',
  AgentDefinition: 'agent',
};

for (const [name, place] of Object.entries(PAIRS)) {
  test(`${name} 和 ${place} 相同`, () => compare(exported.get(name), locate(place), name));
}

test('每种事件的 data 和 run-event 相同，类型一个不多一个不少', () => {
  const [document] = locate('run-event');
  const { EventType, EventBody } = document.$defs;
  const data = exported.get('RunEventData');
  const members = new Map(data.getProperties().map((symbol) => [symbol.name, symbol]));
  assert.deepEqual([...members.keys()].sort(), [...EventType.enum].sort());
  for (const branch of EventBody.allOf) {
    const type = branch.if.properties.type.const;
    compare(
      checker.getTypeOfSymbolAtLocation(members.get(type), source),
      [document, branch.then.properties.data],
      type,
    );
  }
});

test('各语言绑定读写的那组事件和消息合规，每个字段都出现过', () => {
  const events = readJson('bindings/testdata/events.json');
  const fields = (values) => [...new Set(values.flatMap((value) => Object.keys(value)))].sort();
  for (const event of events) assert.deepEqual(validateRunEvent(event), [], `序号 ${event.seq}`);
  const [document] = locate('run-event');
  for (const branch of document.$defs.EventBody.allOf) {
    const type = branch.if.properties.type.const;
    if (!WORKFLOW_EVENTS.test(type)) continue;
    const { properties } = shapeOf([document, branch.then.properties.data]);
    const samples = events.filter((event) => event.type === type).map(({ data }) => data);
    assert.deepEqual(fields(samples), [...properties.keys()].sort(), type);
  }
  const messages = readJson('bindings/testdata/executor-messages.json');
  for (const { type, value } of messages) {
    assert.deepEqual(validateExecutorMessage(type, value), [], type);
    const samples = messages.filter((message) => message.type === type);
    const { properties } = shapeOf(locate(`executor#${type}`));
    assert.deepEqual(fields(samples.map((sample) => sample.value)), [...properties.keys()].sort());
  }
});

/** 工作流运行会写的事件；其余的只有智能体运行会写 */
const WORKFLOW_EVENTS = /^(run|node|iteration|human|timer)\./;

/** 'executor#Task' → [整份文件, 那个定义] */
function locate(place) {
  const [file, definition] = place.split('#');
  const document = readJson(`schemas/${file}.schema.json`);
  return [document, definition === undefined ? document : document.$defs[definition]];
}

function resolve([document, schema]) {
  if (schema.$ref === undefined) return [];
  const [file, pointer = ''] = schema.$ref.split('#');
  const target = file === '' ? document : readJson(`schemas/${file}`);
  return [[target, pointer === '' ? target : target.$defs[pointer.replace('/$defs/', '')]]];
}

/** 一份 Schema 可能的几种写法，每种是要同时满足的若干片段 */
function alternatives(at, depth = 0) {
  const [document, schema] = at;
  if (schema === true || schema === false || depth > 8) return [[at]];
  let result = [[at]];
  const combine = (options) => {
    result = result.flatMap((parts) => options.map((option) => [...parts, ...option]));
  };
  const expand = (part) => alternatives([document, part], depth + 1);
  for (const target of resolve(at)) combine(alternatives(target, depth + 1));
  for (const part of schema.allOf ?? []) combine(expand(part));
  for (const key of ['oneOf', 'anyOf']) if (schema[key]) combine(schema[key].flatMap(expand));
  if (schema.if && (schema.then || schema.else)) {
    // 没有 else 的一支不带字段，靠 then 里的 const 和前面的枚举区分
    combine([...expand(schema.then ?? {}), ...(schema.else ? expand(schema.else) : [[]])]);
  }
  return result;
}

function shapeOf(at) {
  const properties = new Map();
  const names = [];
  const literals = new Set();
  let items;
  let additional;
  for (const parts of alternatives(at)) {
    const required = new Set();
    const forbidden = new Set();
    const present = new Map();
    let allowed;
    for (const [document, schema] of parts) {
      if (typeof schema === 'boolean') continue;
      schema.required?.forEach((name) => required.add(name));
      for (const [name, property] of Object.entries(schema.properties ?? {})) {
        if (property === false) forbidden.add(name);
        else if (property !== true)
          present.set(name, [...(present.get(name) ?? []), [document, property]]);
      }
      if (schema.items !== undefined) items ??= [document, schema.items];
      if (typeof schema.additionalProperties === 'object') {
        additional ??= [document, schema.additionalProperties];
      }
      const values = schema.enum ?? (schema.const === undefined ? undefined : [schema.const]);
      if (values !== undefined) {
        allowed = allowed === undefined ? values : allowed.filter((v) => values.includes(v));
      }
    }
    allowed?.forEach((value) => literals.add(value));
    for (const [name, found] of present) {
      if (!forbidden.has(name)) properties.set(name, [...(properties.get(name) ?? []), ...found]);
    }
    names.push({ required, forbidden });
  }
  const isRequired = (name) => names.every(({ required }) => required.has(name));
  return { properties, literals, items, additional, isRequired };
}

function compare(type, at, path, seen = new Set()) {
  const key = `${path.split('.').length > 12 ? 'deep' : checker.typeToString(type)} ${JSON.stringify(at[1])}`;
  if (seen.has(key)) return;
  seen.add(key);
  const shape = shapeOf(at);
  const members = type.isUnion() ? type.types : [type];
  if (shape.literals.size > 0 && members.every((member) => member.isStringLiteral())) {
    assert.deepEqual(members.map(({ value }) => value).sort(), [...shape.literals].sort(), path);
    return;
  }
  const objects = members.filter((member) => member.flags & ts.TypeFlags.Object);
  // 任意 JSON 不往里比；条件由 validate.test.mjs 核对
  if (objects.length === 0 || type.aliasSymbol?.name === 'Condition') return;
  if (objects.length < members.length) return;
  if (objects.every((member) => checker.isArrayType(member))) {
    if (shape.items)
      compare(checker.getTypeArguments(objects[0])[0], shape.items, `${path}[]`, seen);
    return;
  }
  const index = checker.getIndexTypeOfType(objects[0], ts.IndexKind.String);
  if (index !== undefined) {
    if (shape.additional) compare(index, shape.additional, `${path}.*`, seen);
    return;
  }
  const symbols = new Map();
  for (const member of objects) {
    for (const symbol of member.getProperties()) {
      symbols.set(symbol.name, [...(symbols.get(symbol.name) ?? []), symbol]);
    }
  }
  assert.deepEqual(
    [...symbols.keys()].sort(),
    [...shape.properties.keys()].sort(),
    `${path} 的字段`,
  );
  for (const [name, found] of symbols) {
    const required =
      found.length === objects.length &&
      found.every((symbol) => !(symbol.flags & ts.SymbolFlags.Optional));
    assert.equal(required, shape.isRequired(name), `${path}.${name} 是不是必填`);
    const places = shape.properties.get(name);
    // 同一个字段在几种写法里各有取值（判别字段）时，把各处的取值合起来比
    const literals = places.flatMap((place) => [...shapeOf(place).literals]);
    const types = found
      .map((symbol) =>
        checker.getNonNullableType(checker.getTypeOfSymbolAtLocation(symbol, source)),
      )
      .flatMap((member) => (member.isUnion() ? member.types : [member]));
    if (types.every((member) => member.isStringLiteral())) {
      const values = new Set(types.map(({ value }) => value));
      assert.deepEqual([...values].sort(), [...new Set(literals)].sort(), `${path}.${name} 的取值`);
    } else if (found.length === 1) {
      const type = checker.getNonNullableType(checker.getTypeOfSymbolAtLocation(found[0], source));
      for (const place of places) compare(type, place, `${path}.${name}`, seen);
    }
  }
}
