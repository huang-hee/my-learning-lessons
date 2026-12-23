import { fileURLToPath } from 'node:url';
import { ALLOW_MARKER, type Finding } from './scan.ts';
import {
  ALLOWLIST_FILE,
  allowlistEntry,
  GitError,
  gitRepositoryProblem,
  isAllowed,
  listRepositoryFiles,
  MAX_FILE_BYTES,
  readAllowlist,
  scanFiles,
  scanHistory,
} from './sources.ts';

const repoRoot = fileURLToPath(new URL('../../../', import.meta.url));

function report(findings: readonly Finding[]): void {
  for (const finding of findings) {
    console.log(
      `  - ${finding.location}:${finding.line}  ${finding.rule.label}  ${finding.preview}`,
    );
  }
}

function summary(count: number): string {
  return count === 0 ? '没有发现密钥' : `发现 ${count} 处疑似密钥：`;
}

function allowedNote(all: readonly Finding[], left: readonly Finding[]): string {
  const allowed = all.length - left.length;
  return allowed > 0 ? `（另有 ${allowed} 处已在 ${ALLOWLIST_FILE} 里放行）` : '';
}

const problem = gitRepositoryProblem(repoRoot);
if (problem !== undefined) {
  console.error(`无法确定哪些文件会被提交：${problem}`);
  process.exit(2);
}

try {
  const allowlist = readAllowlist(repoRoot);
  for (const line of allowlist.problems) console.log(line);

  const files = scanFiles(repoRoot, listRepositoryFiles(repoRoot));
  const fileFindings = files.findings.filter((finding) => !isAllowed(finding, allowlist));
  console.log(
    `仓库文件：扫描了 ${files.scanned} 个文件，${summary(fileFindings.length)}${allowedNote(files.findings, fileFindings)}`,
  );
  report(fileFindings);
  if (files.tooLarge.length > 0) {
    console.log(
      `有 ${files.tooLarge.length} 个文件超过 ${MAX_FILE_BYTES / 1024 / 1024} MB，没有扫描：`,
    );
    for (const file of files.tooLarge) console.log(`  - ${file}`);
  }

  const history = await scanHistory(repoRoot);
  let historyFindings: Finding[] = [];
  if (history === undefined) {
    console.log('提交记录：还没有提交，没有可扫描的记录');
  } else {
    historyFindings = history.findings.filter((finding) => !isAllowed(finding, allowlist));
    console.log(
      `提交记录：扫描了 ${history.commits} 个提交，${summary(historyFindings.length)}${allowedNote(history.findings, historyFindings)}`,
    );
    report(historyFindings);
  }

  if (fileFindings.length > 0) {
    console.log('');
    console.log(
      '仓库文件里的：把密钥移到环境变量或不进仓库的 .env 文件；确实是故意写的假值（如测试数据）时，',
    );
    console.log(`在同一行加注释「${ALLOW_MARKER}」。加不了注释的文件（如 JSON），在仓库根目录的`);
    console.log(`${ALLOWLIST_FILE} 里逐条放行，每条后面写原因，如：`);
    for (const finding of fileFindings) {
      console.log(`  ${allowlistEntry(finding)} 原因：<为什么可以放行>`);
    }
  }
  if (historyFindings.length > 0) {
    console.log('');
    console.log(
      '提交记录里的：真实密钥要先到对应服务里作废并重新生成。确认作废或是误报后，可以在仓库根目录的',
    );
    console.log(`${ALLOWLIST_FILE} 里逐条放行，每条后面写原因，如：`);
    for (const finding of historyFindings) {
      console.log(`  ${allowlistEntry(finding)} 原因：<为什么可以放行>`);
    }
  }
  if (files.tooLarge.length > 0) {
    console.log('太大的文件不应该进仓库：确认里面没有密钥后加到 .gitignore，或者拆小。');
  }
  const failed =
    fileFindings.length +
    historyFindings.length +
    files.tooLarge.length +
    allowlist.problems.length;
  process.exitCode = failed === 0 ? 0 : 1;
} catch (error) {
  if (!(error instanceof GitError)) throw error;
  // 扫描不完整时不能报「没有发现密钥」
  console.error(`${error.message}\n扫描没有完成，结果不可信。`);
  process.exitCode = 2;
}
