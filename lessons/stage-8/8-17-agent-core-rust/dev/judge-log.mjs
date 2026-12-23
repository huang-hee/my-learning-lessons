import { appendFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

/**
 * 一次判题的几个进程（测试文件、报告器、服务的启动脚本）都往同一个文件追加一行 JSON，
 * 判完由 explain.mjs 合起来看。at 是写入时间。
 */
const runDir = process.env.MLL_JUDGE_DIR ?? '.';
const log = join(runDir, 'judge-log.jsonl');
const stopped = join(runDir, 'stopped');

export function record(...entries) {
  const at = Date.now();
  appendFileSync(log, entries.map((entry) => `${JSON.stringify({ at, ...entry })}\n`).join(''));
}

export function readRecords(dir) {
  const path = join(dir, 'judge-log.jsonl');
  if (!existsSync(path)) return [];
  return readFileSync(path, 'utf8')
    .split('\n')
    .filter((line) => line !== '')
    .map((line) => JSON.parse(line));
}

export function stopJudging() {
  writeFileSync(stopped, '');
}

export function isStopped(dir) {
  return existsSync(join(dir, 'stopped'));
}
