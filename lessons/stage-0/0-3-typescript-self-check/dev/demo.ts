// pnpm lesson demo 0.3 运行这个脚本：逐个练习看运行结果，再请编译器说出关键位置的类型。
// --mine 时用的是 workspace/0.3 里自己的代码。
import { join } from 'node:path';
import type * as ErrorMessage from '../solution/exercises/error-message.ts';
import type * as Pluck from '../solution/exercises/pluck.ts';
import { previewTypes } from './preview-types.ts';

const target = process.env['LESSON_TARGET'] ?? join(import.meta.dirname, '..', 'solution');
const fileOf = (name: string) => join(target, 'exercises', `${name}.ts`);
const { errorMessage } = (await import(fileOf('error-message'))) as typeof ErrorMessage;
const { pluck } = (await import(fileOf('pluck'))) as typeof Pluck;

/** 打印 code 里几个变量的类型；文件写得不对时类型会变宽，或者出现类型错误 */
function showTypes(file: string, code: string, names: string[]): void {
  const { types, errors } = previewTypes(fileOf(file), code);
  for (const name of names) console.log(`  ${name}: ${types.get(name) ?? '（取不到）'}`);
  for (const error of errors) console.log(`  类型错误：${error}`);
}

console.log('第 1 幕：errorMessage 处理 catch 到的各种值');
const samples: [string, unknown][] = [
  ["new Error('模型超时')", new Error('模型超时')],
  ["'连接断开'", '连接断开'],
  ["{ message: '服务端返回 500' }", { message: '服务端返回 500' }],
  ['null', null],
];
for (const [shown, value] of samples) console.log(`  ${shown} → ${errorMessage(value)}`);

console.log('\n第 2 幕：pluck 取出字段，返回值的类型');
const calls = [
  { call_id: 'call_1', name: 'calculator', attempts: 2 },
  { call_id: 'call_2', name: 'save_note', attempts: 1 },
];
console.log(`  pluck(calls, 'name') → ${JSON.stringify(pluck(calls, 'name'))}`);
showTypes(
  'pluck',
  `import { pluck } from 'learner';
const calls = [{ call_id: 'call_1', name: 'calculator', attempts: 2 }];
const names = pluck(calls, 'name');
const attempts = pluck(calls, 'attempts');`,
  ['names', 'attempts'],
);

console.log('\n第 3 幕：ArgsOf 算出来的类型');
showTypes(
  'args-of',
  `import type { ArgsOf } from 'learner';
declare function getWeather(args: { city: string }): Promise<string>;
declare const a: ArgsOf<typeof getWeather>;
declare const b: ArgsOf<string>;
const fromGetWeather = a;
const fromString = b;`,
  ['fromGetWeather', 'fromString'],
);

console.log('\n第 4 幕：HandlerMap 里回调参数的类型');
showTypes(
  'handler-map',
  `import type { HandlerMap } from 'learner';
type Ev =
  | { type: 'message.delta'; data: { delta: string } }
  | { type: 'tool.requested'; data: { name: string } };
declare const handlers: HandlerMap<Ev>;
const onDelta = handlers['message.delta']!;`,
  ['onDelta'],
);
