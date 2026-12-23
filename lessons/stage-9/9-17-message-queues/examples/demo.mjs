// 把当前目录的工程打成 jar，连上临时的数据库和 Redis，运行 Tour 里的四幕。
import { run, startServices } from './services.mjs';

const built = await run('mvn', ['-B', '-q', '-ntp', '-DskipTests', 'clean', 'package']);
if (built !== 0) process.exit(built);

const services = await startServices();
process.once('SIGINT', () => {});
const code = await run('java', ['-Xmx256m', '-jar', 'target/notify.jar'], {
  env: {
    ...process.env,
    ...services.env,
    NOTIFY_TOUR: 'true',
    NOTIFY_WORKERS: 'false',
    NOTIFY_CLAIM_AFTER: '2s',
    NOTIFY_RETRY_DELAY: '200ms',
    LOGGING_LEVEL_ROOT: 'error',
  },
});
await services.stop();
process.exit(code);
