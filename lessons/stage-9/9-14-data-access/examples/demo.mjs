// 把当前目录的工程打成 jar，连上一个临时的数据库，把两种实现各走一遍。
import { run, startPostgres } from './postgres.mjs';

const built = await run('mvn', ['-B', '-q', '-ntp', '-DskipTests', 'clean', 'package']);
if (built !== 0) process.exit(built);

const postgres = await startPostgres();
process.once('SIGINT', () => {});
const code = await run('java', ['-jar', 'target/sessions.jar'], {
  env: {
    ...process.env,
    ...postgres.env,
    SPRING_PROFILES_ACTIVE: 'demo',
    SPRING_MAIN_BANNERMODE: 'off',
    LOGGING_LEVEL_ROOT: 'error',
  },
});
await postgres.stop();
process.exit(code);
