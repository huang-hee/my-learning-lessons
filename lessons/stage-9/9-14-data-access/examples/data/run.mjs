// 用法：node run.mjs <类名>。起一个临时的数据库，再运行这个示例。
import { run, startPostgres } from '../postgres.mjs';

const [main] = process.argv.slice(2);
if (main === undefined) {
  console.error('用法：node run.mjs <类名>，如 node run.mjs demo.pool.LeakedConnections');
  process.exit(2);
}
const postgres = await startPostgres();
process.once('SIGINT', () => {});
const args = ['-B', '-q', '-ntp', 'compile', 'exec:java', `-Dexec.mainClass=${main}`];
const code = await run('mvn', args, {
  cwd: import.meta.dirname,
  env: { ...process.env, ...postgres.env },
});
await postgres.stop();
process.exit(code);
