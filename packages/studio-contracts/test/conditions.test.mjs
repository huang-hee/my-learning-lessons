import assert from 'node:assert/strict';
import test from 'node:test';
import { listJson, readJson, readText } from './support.mjs';
import { schemaValidator } from './schemas.mjs';

const files = listJson('fixtures/conditions/').filter((name) => name !== 'fixture.schema');
const checkShape = schemaValidator('fixtures/conditions/fixture.schema.json');
const cases = files.flatMap((name) => readJson(`fixtures/conditions/${name}.json`).cases);

for (const name of files) {
  test(`${name}：写法合规`, () => {
    assert.deepEqual(checkShape(readJson(`fixtures/conditions/${name}.json`)), []);
  });
}

test('不少于 40 例，名字不重复', () => {
  assert.ok(cases.length >= 40);
  assert.equal(new Set(cases.map(({ name }) => name)).size, cases.length);
});

test('求值表的每一格都有样例', () => {
  const found = new Set(cases.flatMap(cellsOf));
  const missing = expectedCells().filter((cell) => !found.has(cell));
  assert.deepEqual(missing, []);
});

test('只在两种语言实现得不一样时才露得出来的三例保留着原文', () => {
  const text = readText('fixtures/conditions/language-traps.json');
  assert.match(text, /"left": 9007199254740993, "right": 9007199254740992/);
  assert.match(text, /"left": 1, "right": 1\.0/);
  assert.match(text, /"left": "\\uFF5E", "right": "😀"/);
});

const TYPES = ['number', 'string', 'boolean', 'null', 'array', 'object'];

/** 一例落在求值表的哪几格：运算符、两边的类型、结果 */
function cellsOf({ condition, scope, expect }) {
  const [combinator] = ['all', 'any', 'not'].filter((key) => key in condition);
  if (combinator !== undefined) return [`${combinator} ${expect}`];
  const { left, op, right } = condition;
  const a = valueOf(left, scope);
  const b = right === undefined ? undefined : valueOf(right, scope);
  if (right === undefined) return [`${op} ${a.missing ? '取不到' : describe(a.value)} ${expect}`];
  const cells = [];
  for (const side of [a, b]) {
    if (side.missing) cells.push(`取不到${side.defaulted ? '用 default' : ''}`);
  }
  if (a.missing || b.missing) return cells;
  return [`${op} ${typeOf(a.value)}/${typeOf(b.value)}`, `${op} ${expect}`];
}

function expectedCells() {
  const cells = ['取不到', '取不到用 default'];
  for (const op of ['eq', 'ne']) {
    cells.push(`${op} true`, `${op} false`);
    for (const type of TYPES) cells.push(`${op} ${type}/${type}`);
  }
  // 类型不同就是不相等，两两各一例
  TYPES.forEach((a, i) => TYPES.slice(i + 1).forEach((b) => cells.push(`eq ${a}/${b}`)));
  cells.push('ne number/string');
  for (const op of ['gt', 'ge', 'lt', 'le']) {
    cells.push(`${op} true`, `${op} false`, `${op} error`);
    for (const type of TYPES) cells.push(`${op} ${type}/${type}`);
    cells.push(`${op} number/string`, `${op} string/number`);
  }
  for (const op of ['contains', 'startsWith', 'in']) {
    cells.push(`${op} true`, `${op} false`, `${op} error`);
  }
  for (const type of TYPES) {
    cells.push(`contains string/${type}`, `contains ${type}/string`);
    cells.push(`startsWith string/${type}`, `startsWith ${type}/string`);
    cells.push(`in string/${type}`);
  }
  for (const value of ['number', 'string', 'boolean', 'array', 'object']) {
    cells.push(`exists ${value} true`, `empty ${value} false`);
  }
  for (const value of ['空string', '空array', '空object']) {
    cells.push(`exists ${value} true`, `empty ${value} true`);
  }
  cells.push('exists null false', 'empty null true', 'exists 取不到 false', 'empty 取不到 true');
  for (const op of ['all', 'any', 'not']) {
    cells.push(`${op} true`, `${op} false`, `${op} error`);
  }
  return cells;
}

/** 只够判断类型用：模板当作字符串 */
function valueOf(binding, scope) {
  if ('value' in binding) return { value: binding.value };
  if ('template' in binding) return { value: 'x' };
  let value = scope;
  for (const key of binding.ref.split('.')) {
    if (value === null || typeof value !== 'object' || !Object.hasOwn(value, key)) {
      return { missing: true, defaulted: 'default' in binding };
    }
    value = value[key];
  }
  return { value };
}

function typeOf(value) {
  if (value === null) return 'null';
  return Array.isArray(value) ? 'array' : typeof value;
}

function describe(value) {
  const type = typeOf(value);
  const empty = value === '' || (value !== null && Object.keys(Object(value)).length === 0);
  return empty && ['string', 'array', 'object'].includes(type) ? `空${type}` : type;
}
