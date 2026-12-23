import { spawn } from 'node:child_process';
import path from 'node:path';

const project = path.resolve(process.argv[2]);
const child = spawn('cargo', ['run', '--locked', '--quiet', '--features', 'desktop'], {
  cwd: project,
  stdio: 'inherit',
});
child.on('exit', (code) => process.exit(code ?? 1));
