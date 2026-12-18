import { readCompose, roles, runHealthProbe, startLocal } from './local.ts';

const target = process.cwd();
const { services } = readCompose(target);

/**
 * @param {Awaited<ReturnType<typeof startLocal>>} stack
 * @param {string} path
 */
async function show(stack, path) {
  const { status, body } = await stack.get(path);
  console.log(`${path} HTTP ${status} ${JSON.stringify(body)}`);
}

/** @type {Awaited<ReturnType<typeof startLocal>> | undefined} */
let stack;
try {
  console.log('第一幕 · 进程已监听，目录仍在初始化');
  stack = await startLocal(target, 60_000);
  await show(stack, '/livez');
  await show(stack, '/readyz');
  const probe = await runHealthProbe(target, services.catalog, stack.port.catalog);
  console.log(`catalog 探针退出码 ${probe}`);

  console.log('\n第二幕 · 目录就绪，回读差旅制度');
  await stack.restoreCatalog();
  for (const role of [...roles].reverse()) {
    const exitCode = await runHealthProbe(target, services[role], stack.port[role]);
    console.log(`${role} 探针退出码 ${exitCode}`);
  }
  await show(stack, '/policy');

  console.log('\n第三幕 · 停止目录，再恢复目录');
  await stack.stopCatalog();
  await show(stack, '/livez');
  await show(stack, '/policy');
  await stack.restoreCatalog();
  await show(stack, '/policy');
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
} finally {
  await stack?.close();
}
