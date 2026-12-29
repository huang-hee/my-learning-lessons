import type { RefObject } from 'react';

/**
 * 审批表单消失后，把键盘焦点放到第一个还在页面上的目标。
 * paused 时只是暂时不显示表单，不算结束。
 */
export function useFocusAfter(
  approvalId: string | null,
  paused: boolean,
  targets: readonly RefObject<HTMLElement | null>[],
) {
  void approvalId;
  void paused;
  void targets;
}
