import { useState } from 'react';
import { countRender } from './renderLog.ts';

// region scene
// 场景 ②：连点三次「置顶」，PinButton 一共渲染几次？
export function PinButton() {
  countRender('PinButton');
  const [pinned, setPinned] = useState(false);

  return (
    <button type="button" onClick={() => setPinned(true)}>
      {pinned ? '已置顶' : '置顶'}
    </button>
  );
}
// endregion scene
