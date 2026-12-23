import { ActionButton } from '../solution/src/ActionButton.tsx';

// #region button-types
export const allowed = [
  <ActionButton key="1" busy>
    生成
  </ActionButton>,
  <ActionButton key="2" disabled variant="danger">
    清空
  </ActionButton>,
];

export const rejected = (
  // @ts-expect-error 忙碌和不可用是两件事，不能同时说
  <ActionButton busy disabled>
    生成
  </ActionButton>
);
// #endregion button-types
