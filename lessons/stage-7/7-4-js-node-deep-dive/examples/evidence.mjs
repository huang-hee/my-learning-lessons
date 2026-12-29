// 用法：node examples/evidence.mjs <1 到 20 的题号 | all>
import { inspect } from 'node:util';
import * as asyncCases from './async.mjs';
import * as memory from './memory.mjs';
import * as runtime from './runtime.mjs';

const cases = { ...runtime, ...asyncCases, ...memory };
const argument = process.argv[2];
if (argument === undefined || (argument !== 'all' && !/^([1-9]|1[0-9]|20)$/.test(argument))) {
  console.error('用法：node examples/evidence.mjs <1 到 20 的题号 | all>');
  process.exitCode = 2;
} else {
  const ids = argument === 'all' ? Object.keys(cases).sort() : [`q${argument.padStart(2, '0')}`];
  for (const id of ids) {
    console.log(`第 ${Number(id.slice(1))} 题`);
    const result = await cases[id]();
    for (const [name, value] of Object.entries(result)) {
      const text =
        Array.isArray(value) && value.every((item) => typeof item === 'string')
          ? value.join(' → ')
          : typeof value === 'string'
            ? value
            : inspect(value, { breakLength: 100, depth: 5 });
      console.log(`  ${name}：${text}`);
    }
  }
}
