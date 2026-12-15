import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { styleText } from 'node:util';
import type { Curriculum } from '@mll/curriculum';

export const REPO_ROOT = fileURLToPath(new URL('../../../', import.meta.url));

export type Tone = 'success' | 'failure' | 'warning' | 'muted' | 'strong';

const TONE_STYLES = {
  success: 'green',
  failure: 'red',
  warning: 'yellow',
  muted: 'gray',
  strong: 'bold',
} as const;

/** 命令的输出口。抽出来是为了让单测能拿到输出文本，而不是写到真实终端。 */
export interface Output {
  log(text?: string): void;
  error(text: string): void;
  /** 终端支持颜色时上色；重定向到文件或设置了 NO_COLOR 时原样返回。写到 stderr 的文字按 stderr 判断 */
  paint(tone: Tone, text: string, stream?: 'stdout' | 'stderr'): string;
}

export const consoleOutput: Output = {
  log(text = '') {
    process.stdout.write(`${text}\n`);
  },
  error(text) {
    process.stderr.write(`${text}\n`);
  },
  paint(tone, text, stream = 'stdout') {
    return styleText(TONE_STYLES[tone], text, {
      stream: stream === 'stderr' ? process.stderr : process.stdout,
    });
  },
};

export interface CliContext {
  repoRoot: string;
  curriculum: Curriculum;
  out: Output;
  env: NodeJS.ProcessEnv;
}

/** 根 package.json 里 engines.node 的最低版本，如 `>=24.15` → `24.15`。 */
export function requiredNodeVersion(repoRoot: string): string | undefined {
  try {
    const manifest = JSON.parse(readFileSync(join(repoRoot, 'package.json'), 'utf8')) as {
      engines?: { node?: string };
    };
    return /(\d+(?:\.\d+){0,2})/.exec(manifest.engines?.node ?? '')?.[1];
  } catch {
    return undefined;
  }
}
