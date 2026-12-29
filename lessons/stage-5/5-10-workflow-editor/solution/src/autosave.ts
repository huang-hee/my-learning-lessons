import { flowStore } from './flowStore.ts';
import { sameContent } from './history.ts';
import { isDirty } from './saving.ts';

/** 停下来多久以后写草稿，毫秒 */
const QUIET = 500;

// #region autosave
/** 改了就写进草稿。返回停止用的函数 */
export function startAutosave(): () => void {
  let seen = flowStore.getState();
  let timer: number | undefined;

  /** 马上写。上次没写成的也再试一次，占着草稿的标签页可能已经保存了 */
  function flush() {
    if (timer === undefined && !isDirty(flowStore.getState())) return;
    clearTimeout(timer);
    timer = undefined;
    flowStore.getState().syncDraft();
  }

  const stop = flowStore.subscribe(() => {
    const state = flowStore.getState();
    if (sameContent(seen, state)) return;
    seen = state;
    clearTimeout(timer);
    timer = window.setTimeout(flush, QUIET);
  });

  // 切到别的标签页、关掉页面，都先写下来，等不到计时器了
  const onHide = () => {
    if (document.visibilityState === 'hidden') flush();
  };
  // 草稿写成功了就不用拦：再打开还在。写不下来才提醒
  const onLeave = (event: BeforeUnloadEvent) => {
    flush();
    const state = flowStore.getState();
    if (isDirty(state) && !state.draftSaved) event.preventDefault();
  };
  document.addEventListener('visibilitychange', onHide);
  window.addEventListener('beforeunload', onLeave);
  return () => {
    flush();
    stop();
    document.removeEventListener('visibilitychange', onHide);
    window.removeEventListener('beforeunload', onLeave);
  };
}
// #endregion autosave
