// 用法：node run.mjs <类名>。起临时的数据库和 Redis，再运行这个示例。
import { run, startServices } from '../services.mjs';

const [main] = process.argv.slice(2);
if (main === undefined) {
  console.error('用法：node run.mjs <类名>，如 node run.mjs demo.FirstStream');
  process.exit(2);
}
const services = await startServices();
process.once('SIGINT', () => {});
const code = await run('mvn', ['-B', '-q', '-ntp', 'compile', 'exec:exec', `-Dmain=${main}`], {
  cwd: import.meta.dirname,
  env: { ...process.env, ...services.env },
});
await services.stop();
process.exit(code);
