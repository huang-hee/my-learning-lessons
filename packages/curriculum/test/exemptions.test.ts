import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { parseExemptions, readExemptions, triage } from '../src/exemptions.ts';

const known = { rules: ['长度', '配图'], lessonIds: new Set(['1.1', '1.2', '1.3']) };

function file(lessons: Record<string, string[]>): string {
  return JSON.stringify({ groups: [{ reason: '旧课', until: '重写合入时', lessons }] });
}

describe('parseExemptions', () => {
  it('必须写原因和期限', () => {
    const text = JSON.stringify({ groups: [{ reason: ' ', until: '', lessons: {} }] });
    expect(parseExemptions(text, known).problems).toHaveLength(2);
  });

  it('编号、规则不存在时报出', () => {
    const { problems } = parseExemptions(file({ '9.9': ['长度'], '1.1': ['没有'] }), known);
    expect(problems).toEqual(['课程总表里没有 9.9', '1.1 的规则「没有」不存在，可用：长度、配图']);
  });
});

describe('triage', () => {
  it('登记过的只警告，没登记的报错，登记过却已达标的要删', () => {
    const { exemptions } = parseExemptions(file({ '1.1': ['长度', '配图'] }), known);
    const short = { rule: '长度', message: '太短' };
    expect(triage(exemptions, '1.1', [short], known.rules)).toEqual({
      errors: [],
      warnings: [short],
      stale: ['配图'],
    });
    expect(triage(exemptions, '1.2', [short], known.rules).errors).toEqual([short]);
  });

  it('这次没检查到的规则不算达标', () => {
    const { exemptions } = parseExemptions(file({ '1.1': ['配图'] }), known);
    expect(triage(exemptions, '1.1', [], ['长度']).stale).toEqual([]);
  });
});

describe('readExemptions：只减不增', () => {
  const roots: string[] = [];
  afterEach(() => {
    for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
  });

  function repoWith(committed: Record<string, string[]>, current: Record<string, string[]>) {
    const root = mkdtempSync(join(tmpdir(), 'exemptions-'));
    roots.push(root);
    const git = (...args: string[]) => {
      const result = spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], {
        cwd: root,
        encoding: 'utf8',
      });
      expect(result.stderr + result.stdout, args.join(' ')).toSatisfy(() => result.status === 0);
    };
    git('init', '-q');
    writeFileSync(join(root, 'list.json'), file(committed));
    git('add', '.');
    git('commit', '-q', '--no-verify', '-m', 'base');
    writeFileSync(join(root, 'list.json'), file(current));
    return readExemptions(root, 'list.json', known).problems;
  }

  it('删掉条目可以，加新课或新规则名不行', () => {
    expect(repoWith({ '1.1': ['长度'], '1.2': ['长度', '配图'] }, { '1.2': ['配图'] })).toEqual([]);
    const problems = repoWith(
      { '1.1': ['长度'], '1.2': ['配图'] },
      { '1.1': ['长度', '配图'], '1.2': ['配图'], '1.3': ['长度'] },
    );
    expect(problems).toHaveLength(2);
    expect(problems[0]).toContain('不能新增豁免「1.1 配图」');
    expect(problems[1]).toContain('不能新增豁免「1.3 长度」');
  });

  it('新上线的规则可以带初始名单', () => {
    expect(repoWith({ '1.1': ['长度'] }, { '1.1': ['长度'], '1.2': ['配图'] })).toEqual([]);
  });
});
