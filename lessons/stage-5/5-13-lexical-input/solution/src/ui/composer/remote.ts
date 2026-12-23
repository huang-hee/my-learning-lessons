import type { Choice, LoadChoices, Menu } from './types.ts';

const SEARCH_DELAY = 200;

export type RemoteResult = { status: Menu['status']; choices: Choice[] };

// #region remote
/** 从服务端取建议：停下来才请求，换了查询词就中止上一次 */
export function createRemote(show: (result: RemoteResult) => void) {
  let controller: AbortController | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;

  function cancel() {
    clearTimeout(timer);
    controller?.abort();
    controller = null;
  }

  return {
    cancel,
    search(load: LoadChoices) {
      cancel();
      const { signal } = (controller = new AbortController());
      timer = setTimeout(() => {
        load(signal).then(
          (choices) => {
            if (!signal.aborted) show({ status: 'ready', choices });
          },
          () => {
            if (!signal.aborted) show({ status: 'failed', choices: [] });
          },
        );
      }, SEARCH_DELAY);
    },
  };
}
// #endregion remote
