// 把当前目录的工程打成 jar，连上一个临时的数据库，逐幕走一遍。
import { run, startPostgres } from './postgres.mjs';

const built = await run('mvn', ['-B', '-q', '-ntp', '-DskipTests', 'clean', 'package']);
if (built !== 0) process.exit(built);

const postgres = await startPostgres();
process.once('SIGINT', () => {});
const code = await run('java', ['-jar', 'target/runs.jar'], {
  env: {
    ...process.env,
    ...postgres.env,
    SPRING_PROFILES_ACTIVE: 'demo',
    LOGGING_LEVEL_ROOT: 'error',
  },
});
await postgres.stop();
process.exit(code);
