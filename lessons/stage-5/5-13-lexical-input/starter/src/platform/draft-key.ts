// 平台层：本机存储里的键怎么写。只管隔开账号、模块和对象，不知道存的是什么。

// #region draft-key
const PREFIX = 'workbench:draft:';

/** 整个工作台的草稿共用一种键：workbench:draft:<账号>/<模块>/<对象> */
export function draftKey(account: string, module: string, ...object: string[]): string {
  // 每一段都编码，账号或编号里带 / 或 : 时，不会和别的键撞上
  return PREFIX + [account, module, ...object].map(encodeURIComponent).join('/');
}

function decode(segment: string): string | null {
  try {
    return decodeURIComponent(segment);
  } catch {
    return null;
  }
}

/** 把键拆回来，例如退出登录时找出这个账号的全部草稿。不是 draftKey 写的就返回 null */
export function parseDraftKey(key: string) {
  if (!key.startsWith(PREFIX)) return null;
  const segments = key.slice(PREFIX.length).split('/').map(decode);
  const [account, module, ...object] = segments.filter((segment) => segment !== null);
  if (!account || !module || object.length === 0) return null;
  // 重新写一遍要和原来一样。早先的键也用这个前缀，里面的冒号没有编码
  return draftKey(account, module, ...object) === key ? { account, module, object } : null;
}
// #endregion draft-key
