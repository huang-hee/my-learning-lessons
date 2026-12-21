import { spawnSync } from 'node:child_process';
import { delimiter } from 'node:path';

const build = spawnSync('mvn -q -pl app -am -DskipTests package', {
  shell: true,
  stdio: 'inherit',
});
if (build.error) throw build.error;
if (build.status !== 0) process.exit(build.status ?? 1);

const classpath = ['app/target/classes', 'core/target/classes'].join(delimiter);
const demo = spawnSync('java', ['-cp', classpath, 'lesson.Main', 'demo'], { stdio: 'inherit' });
if (demo.error) throw demo.error;
process.exitCode = demo.status ?? 1;
