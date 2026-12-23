// TS 的两种方法装饰器：返回替换函数时，名字和参数个数也会丢
// 运行：node examples/decorators_ts.mjs
import { readFileSync } from 'node:fs';
import ts from 'typescript';

async function load(file, options) {
  const source = readFileSync(new URL(file, import.meta.url), 'utf8');
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext, ...options },
  });
  return import(`data:text/javascript,${encodeURIComponent(outputText)}`);
}

const standard = await load('ts/standard.ts', {});
const legacy = await load('ts-legacy/legacy.ts', { experimentalDecorators: true });

const show = (name, method) =>
  console.log(`${name}：name = '${method.name}'，length = ${method.length}`);
const { search, summarize, translate } = standard.Tools.prototype;
show('标准装饰器，返回新函数', search);
show('标准装饰器，返回新函数后设回 name', summarize);
show('标准装饰器，不返回新函数', translate);
show('旧的实验性装饰器，换掉函数', legacy.Tools.prototype.search);
