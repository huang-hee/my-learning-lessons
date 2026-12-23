import type { Choice, LoadChoices, Menu } from './types.ts';

export type RemoteResult = { status: Menu['status']; choices: Choice[] };

// #region remote
/** 从服务端取建议 */
export function createRemote(show: (result: RemoteResult) => void) {
  return {
    cancel() {},
    search(load: LoadChoices) {
      // 第四步：现在每按一个键都请求，也不管结果是不是过期
      void load(new AbortController().signal).then((choices) => show({ status: 'ready', choices }));
    },
  };
}
// #endregion remote
