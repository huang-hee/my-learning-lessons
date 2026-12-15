// 只用很老的 Node 也能解析的写法：这个文件在确认 Node 版本之前就会被加载
export const DOWNLOAD_URL = 'https://nodejs.org/en/download';

function parse(version) {
  const match = /(\d+)(?:\.(\d+))?(?:\.(\d+))?/.exec(version || '');
  return match === null ? null : [Number(match[1]), Number(match[2] || 0), Number(match[3] || 0)];
}

/**
 * 当前 Node 低于 engines 的要求时返回给学习者看的说明，否则返回 null。
 * requiredText 取根 package.json 的 engines.node，如 ">=24.15"。
 */
export function nodeVersionProblem(actualText, requiredText) {
  const actual = parse(actualText);
  const required = parse(requiredText);
  if (actual === null || required === null) return null;
  for (let index = 0; index < 3; index += 1) {
    if (actual[index] === required[index]) continue;
    if (actual[index] > required[index]) return null;
    return (
      '当前 Node.js 版本是 ' +
      actualText +
      '，课程命令需要 ' +
      requiredText +
      '。\n' +
      '安装方法：' +
      DOWNLOAD_URL +
      '\n' +
      '用 nvm 等版本管理工具的，在仓库根目录运行 nvm use（版本写在 .nvmrc 里）。'
    );
  }
  return null;
}
