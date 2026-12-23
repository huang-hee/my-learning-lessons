import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  ALLOWLIST_FILE,
  allowlistEntry,
  GitError,
  isAllowed,
  listRepositoryFiles,
  MAX_FILE_BYTES,
  readAllowlist,
  scanFiles,
  scanHistory,
} from '../src/sources.ts';

const fakeKey = ['AKIA', 'Q3XJ7P2LM9RT5WZB'].join(''); // secrets-scan: allow
const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

/** 在临时目录建一个独立的 git 仓库，提交记录只存在于这个临时仓库里。 */
function gitRepo(): { root: string; git: (...args: string[]) => void } {
  const root = mkdtempSync(join(tmpdir(), 'secrets-scan-'));
  roots.push(root);
  const git = (...args: string[]) => {
    const result = spawnSync(
      'git',
      [
        '-c',
        'user.name=test',
        '-c',
        'user.email=test@example.invalid',
        // 本机全局配置了提交签名时，临时仓库里没有密钥会提交失败
        '-c',
        'commit.gpgsign=false',
        ...args,
      ],
      {
        cwd: root,
        encoding: 'utf8',
      },
    );
    if (result.status !== 0) throw new Error(result.stderr);
  };
  git('init', '-q');
  return { root, git };
}

describe('仓库文件', () => {
  it('扫描会被提交的文件，跳过 .gitignore 忽略的文件和二进制文件', () => {
    const { root } = gitRepo();
    writeFileSync(join(root, '.gitignore'), '.env\n');
    writeFileSync(join(root, '.env'), `KEY=${fakeKey}\n`);
    writeFileSync(join(root, 'config.ts'), `const id = '${fakeKey}';\n`);
    writeFileSync(join(root, 'image.bin'), Buffer.from([0, 1, 2, ...Buffer.from(fakeKey)]));
    const files = listRepositoryFiles(root);
    expect(files).toEqual(['.gitignore', 'config.ts', 'image.bin']);
    const { scanned, findings } = scanFiles(root, files);
    expect(scanned).toBe(2);
    expect(findings.map((finding) => `${finding.location}:${finding.line}`)).toEqual([
      'config.ts:1',
    ]);
  });
});

describe('提交记录', () => {
  it('还没有提交时返回 undefined', async () => {
    expect(await scanHistory(gitRepo().root)).toBeUndefined();
  });

  it('已经删掉、但曾经提交过的密钥也能找到', async () => {
    const { root, git } = gitRepo();
    writeFileSync(join(root, 'a.ts'), `ok\nconst id = '${fakeKey}';\n`);
    git('add', '.');
    git('commit', '-q', '-m', 'add');
    writeFileSync(join(root, 'a.ts'), 'ok\n');
    git('commit', '-q', '-am', 'remove');
    const history = await scanHistory(root);
    expect(history?.commits).toBe(2);
    expect(history?.findings.map((finding) => finding.line)).toEqual([2]);
    expect(history?.findings[0]?.location).toMatch(/^[0-9a-f]{12}:a\.ts$/);
  });

  it('内容本身以 + 开头的新增行不当作文件头；中文路径原样显示', async () => {
    const { root, git } = gitRepo();
    mkdirSync(join(root, '配置'));
    writeFileSync(join(root, '配置/a.ts'), `ok\n++ const id = '${fakeKey}';\n`);
    git('add', '.');
    git('commit', '-q', '-m', 'add');
    const history = await scanHistory(root);
    expect(history?.findings.map((finding) => finding.location.split(':')[1])).toEqual([
      '配置/a.ts',
    ]);
  });

  it('放行清单按提交号、路径、规则和值的哈希逐条放行，每条必须写原因', async () => {
    const { root, git } = gitRepo();
    writeFileSync(join(root, 'a.ts'), `const id = '${fakeKey}';\n`);
    git('add', '.');
    git('commit', '-q', '-m', 'add');
    const [finding] = (await scanHistory(root))?.findings ?? [];
    expect(finding).toBeDefined();
    const entry = allowlistEntry(finding!);
    expect(entry).not.toContain(fakeKey);
    writeFileSync(join(root, ALLOWLIST_FILE), `# 注释\n${entry} 已在 AWS 作废\nabc:b.ts:jwt:00\n`);
    const allowlist = readAllowlist(root);
    expect(allowlist.entries.has(entry)).toBe(true);
    expect(allowlist.problems).toEqual([`${ALLOWLIST_FILE}:3 没有写放行原因`]);
  });

  it('不带提交号的条目放行这个文件里的这个值，提交记录里的同一处一起放行；换个值、换个文件都不算', async () => {
    const { root, git } = gitRepo();
    const other = fakeKey.replace('Q3', 'Z7');
    writeFileSync(join(root, 'cases.json'), `{ "find": "${fakeKey}" }\n`);
    git('add', '.');
    git('commit', '-q', '-m', 'add');
    const [finding] = scanFiles(root, ['cases.json']).findings;
    writeFileSync(join(root, ALLOWLIST_FILE), `${allowlistEntry(finding!)} 嵌在 JSON 里的假值\n`);
    writeFileSync(join(root, 'cases.json'), `{ "find": "${fakeKey}\\n${other}" }\n`);
    writeFileSync(join(root, 'b.json'), `{ "find": "${fakeKey}" }\n`);

    const allowlist = readAllowlist(root);
    const left = scanFiles(root, ['b.json', 'cases.json']).findings.filter(
      (item) => !isAllowed(item, allowlist),
    );
    expect(left.map(({ location }) => location)).toEqual(['b.json', 'cases.json']);
    expect(left[1]?.fingerprint).not.toBe(finding?.fingerprint);
    const history = await scanHistory(root);
    expect(history?.findings).toHaveLength(1);
    expect(isAllowed(history!.findings[0]!, allowlist)).toBe(true);
  });

  it('合并提交里解决冲突时写进去的内容也能找到，同一处只报一次', async () => {
    const { root, git } = gitRepo();
    writeFileSync(join(root, 'a.ts'), 'base\n');
    git('add', '.');
    git('commit', '-q', '-m', 'base');
    git('checkout', '-q', '-b', 'side');
    writeFileSync(join(root, 'a.ts'), 'side\n');
    git('commit', '-q', '-am', 'side');
    git('checkout', '-q', '-');
    writeFileSync(join(root, 'a.ts'), 'main\n');
    git('commit', '-q', '-am', 'main');
    spawnSync('git', ['merge', '-q', 'side'], { cwd: root });
    // 冲突的解决结果里混进了密钥，只存在于合并提交本身
    writeFileSync(join(root, 'a.ts'), `const id = '${fakeKey}';\n`);
    git('add', '.');
    git('commit', '-q', '-m', 'merge');
    const history = await scanHistory(root);
    expect(history?.findings).toHaveLength(1);
  });

  it('git 命令失败时抛出 GitError，不当作没有发现密钥', async () => {
    const root = mkdtempSync(join(tmpdir(), 'secrets-scan-'));
    roots.push(root);
    await expect(scanHistory(root)).rejects.toBeInstanceOf(GitError);
  });
});

describe('文件类型', () => {
  it('UTF-16 文本照样扫描；指向仓库外的符号链接不跟过去', () => {
    const { root } = gitRepo();
    const outside = mkdtempSync(join(tmpdir(), 'secrets-outside-'));
    roots.push(outside);
    writeFileSync(join(outside, 'secret.ts'), `const id = '${fakeKey}';\n`);
    symlinkSync(join(outside, 'secret.ts'), join(root, 'link.ts'));
    const utf16 = Buffer.concat([
      Buffer.from([0xff, 0xfe]),
      Buffer.from(`const id = '${fakeKey}';\n`, 'utf16le'),
    ]);
    writeFileSync(join(root, 'wide.ts'), utf16);
    const result = scanFiles(root, listRepositoryFiles(root));
    expect(result.findings.map((finding) => finding.location)).toEqual(['wide.ts']);
  });
});

describe('大文件', () => {
  it('超过上限的文件不读，但会列出来', () => {
    const { root } = gitRepo();
    writeFileSync(join(root, 'big.txt'), 'x'.repeat(MAX_FILE_BYTES + 1));
    const result = scanFiles(root, listRepositoryFiles(root));
    expect(result.tooLarge).toEqual(['big.txt']);
    expect(result.scanned).toBe(0);
  });
});
