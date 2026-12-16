// 使用方的脚本：由 package-probe.ts 复制到使用方目录，用真实的 Node 子进程运行，结果以一行 JSON 打印出来。
// 同一个包分别用 import 和 require 加载，记下解析到哪个文件、能不能用、是不是同一份。
import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const PACKAGE = '@mll/retry';
const INTERNALS = [
  `${PACKAGE}/dist/internal/sleep.js`,
  `${PACKAGE}/internal/sleep`,
  `${PACKAGE}/dist/index.js`,
];
const require = createRequire(import.meta.url);
const installed = join(
  dirname(fileURLToPath(import.meta.url)),
  'node_modules',
  ...PACKAGE.split('/'),
);

function describe(error) {
  return { code: error?.code, message: String(error?.message ?? error).split('\n')[0] };
}

async function attempt(action) {
  try {
    return { ok: true, value: await action() };
  } catch (error) {
    return { ok: false, error: describe(error) };
  }
}

/** 按 Node 的规则判断一个文件是哪种模块：看扩展名，.js 再看最近的 package.json 的 type */
function formatOf(file) {
  if (file.endsWith('.mjs')) return 'ESM';
  if (file.endsWith('.cjs')) return 'CommonJS';
  for (let dir = dirname(file); dir !== dirname(dir); dir = dirname(dir)) {
    const manifest = join(dir, 'package.json');
    if (existsSync(manifest)) {
      return JSON.parse(readFileSync(manifest, 'utf8')).type === 'module' ? 'ESM' : 'CommonJS';
    }
  }
  return 'CommonJS';
}

function entry(file) {
  return { path: relative(installed, file).split(sep).join('/'), format: formatOf(file) };
}

// 第一次失败、第二次成功；不等待，检查快
const flaky = async (attempt) => {
  if (attempt < 2) throw new Error('第一次失败');
  return 'ok';
};
const noWait = { backoff: () => 0 };

async function use(load) {
  const lib = await load();
  return { exports: Object.keys(lib).sort(), value: await lib.retry(flaky, noWait) };
}

const report = { requireModule: process.features.require_module === true };
report.esmResolve = await attempt(() => entry(fileURLToPath(import.meta.resolve(PACKAGE))));
report.cjsResolve = await attempt(() => entry(require.resolve(PACKAGE)));
report.esm = await attempt(() => use(() => import(PACKAGE)));
report.cjs = await attempt(() => use(() => require(PACKAGE)));

if (report.esm.ok && report.cjs.ok) {
  const imported = await import(PACKAGE);
  const required = require(PACKAGE);
  let thrown;
  try {
    await required.retry(async () => Promise.reject(new Error('总是失败')), {
      ...noWait,
      retries: 0,
    });
  } catch (error) {
    thrown = error;
  }
  report.shared = {
    sameClass: imported.RetryError === required.RetryError,
    instanceOfImported: thrown instanceof imported.RetryError,
    importStats: imported.getStats(),
    requireStats: required.getStats(),
  };
}

report.subpathImport = await attempt(
  async () => typeof (await import(`${PACKAGE}/backoff`)).exponential,
);
report.subpathRequire = await attempt(() => typeof require(`${PACKAGE}/backoff`).exponential);

report.internals = [];
for (const specifier of INTERNALS) {
  report.internals.push({
    specifier,
    how: 'import',
    result: await attempt(async () => typeof (await import(specifier))),
  });
  report.internals.push({
    specifier,
    how: 'require',
    result: await attempt(() => typeof require(specifier)),
  });
}

console.log(JSON.stringify(report));
