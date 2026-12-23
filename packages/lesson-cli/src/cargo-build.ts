import { JudgeEnvironmentError, type CaseResult } from './reporters/types.ts';

type Failure = Pick<CaseResult, 'message' | 'expected' | 'actual' | 'stack'>;

const NETWORK =
  /failed to (?:connect|download)|download of .+ failed|[Cc]ouldn't (?:connect|resolve)|Could not resolve host|unable to update registry|spurious network error|[Tt]imed? ?out/;

/**
 * Cargo 还没开始编译就结束了：下载不了依赖是环境问题；Cargo.toml、Cargo.lock 的问题要学习者改。
 * 都不是时返回 undefined。
 */
export function describeCargoFailure(
  stderr: string,
  showPath: (text: string) => string,
  practice: string,
): Failure | undefined {
  // 重试的警告会把同一件事说很多遍
  const text = showPath(stderr)
    .split('\n')
    .filter(
      (line) =>
        !/^\s*(?:Updating|Blocking|Downloading|Downloaded|Locking|Compiling|warning: spurious)/.test(
          line,
        ),
    )
    .join('\n')
    .trim();
  const error = /^error: [\s\S]*/m.exec(text)?.[0];
  if (error === undefined) return undefined;
  if (/lock file .+ needs to be updated|cannot update the lock file/.test(error)) {
    return {
      message: 'Cargo.toml 改过，Cargo.lock 没有跟上',
      expected: '两个文件对得上，依赖的版本是固定的',
      actual: `在 ${practice} 里运行一次 cargo check，让它更新 Cargo.lock，再判题`,
      stack: error,
    };
  }
  if (NETWORK.test(error)) {
    throw new JudgeEnvironmentError(
      [
        `判题需要的 crate 没有下载完整。连上网，在 ${practice} 里运行 cargo fetch --locked，再判一次。`,
        ...error
          .split('\n')
          .filter((line) => line.trim() !== '')
          .slice(0, 6),
      ].join('\n'),
    );
  }
  if (
    /no matching package|failed to select a version|does not have (?:the|that) feature/.test(error)
  ) {
    return {
      message: 'Cargo.toml 里的依赖解析不了：crate 的名字、版本或特性写错了',
      expected: '依赖写成 crates.io 上有的名字、版本和特性',
      actual: error,
      stack: stderr.trim(),
    };
  }
  if (
    /failed to (?:parse|load|read) manifest|invalid TOML|Cargo\.toml|TOML parse error|manifest/.test(
      error,
    )
  ) {
    return {
      message: 'Cargo.toml 写错了，Cargo 读不懂它',
      expected: 'cargo check 能开始编译',
      actual: error,
      stack: stderr.trim(),
    };
  }
  return undefined;
}
