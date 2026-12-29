import { useEffect, useRef, type RefObject } from 'react';

export function useFocusAfter(
  approvalId: string | null,
  paused: boolean,
  targets: readonly RefObject<HTMLElement | null>[],
) {
  const latest = useRef(targets);
  useEffect(() => {
    latest.current = targets;
  });
  // 换了一次审批或者审批没了，上一次的清理函数就会执行
  useEffect(() => {
    if (approvalId === null || paused) return;
    return () => {
      queueMicrotask(() => {
        const stillThere = document.querySelector('form[aria-labelledby="approval-title"]');
        const lost = document.activeElement === null || document.activeElement === document.body;
        if (!stillThere && lost) latest.current.find(({ current }) => current)?.current?.focus();
      });
    };
  }, [approvalId, paused]);
}
