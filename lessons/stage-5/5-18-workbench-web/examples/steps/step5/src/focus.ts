import { useEffect, useRef, type RefObject } from 'react';

// #region focus-after
/**
 * 审批表单消失后，把键盘焦点放到第一个还在页面上的目标。
 * paused 时只是暂时不显示表单，不算结束。
 */
export function useFocusAfter(
  approvalId: string | null,
  paused: boolean,
  targets: readonly RefObject<HTMLElement | null>[],
) {
  const previous = useRef(approvalId);
  useEffect(() => {
    if (paused) return;
    const finished = previous.current !== null && previous.current !== approvalId;
    previous.current = approvalId;
    // 焦点还在别的控件上，说明用户已经去做别的事了，不抢
    if (!finished || document.activeElement !== document.body) return;
    targets.find((target) => target.current)?.current?.focus();
  });
}
// #endregion focus-after
