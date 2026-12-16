// 预测 src/scenarios/ 里 5 个场景的渲染次数：把 null 换成数字。
// 判题会不开 StrictMode 真的渲染一遍，数出实际次数再和这里比；次数都不含第一次挂载。

// region types
export interface Predictions {
  /** ① SaveDraft.tsx：点一次「保存」，SaveDraft 渲染几次 */
  saveDraftClick: number | null;
  /** ② PinButton.tsx：连点三次「置顶」，PinButton 一共渲染几次 */
  pinThreeClicks: number | null;
  /** ③ HeaderScenes.tsx：点一次「置顶」，Avatar 渲染几次 */
  avatarRenders: {
    /** InlineHeader：Avatar 写在组件里面 */
    inline: number | null;
    /** ShellHeader：Avatar 作为 children 从外面传进来 */
    asChildren: number | null;
  };
  /** ④ ModeSwitch.tsx：点两次「切换」，DraftBox 新挂载几次 */
  draftBoxMounts: {
    /** ModeSwitch：两个分支都是 DraftBox */
    sameType: number | null;
    /** KeyedModeSwitch：DraftBox 带着 key={mode} */
    withKey: number | null;
  };
  /** ⑤ FilteredList.tsx：在输入框里打一个字，FilteredList 渲染几次 */
  filterOneKey: number | null;
}
// endregion types

// region answers
export const predictions: Predictions = {
  // 点击时的两次更新合成一次渲染；await 之后的两次更新再合成一次
  saveDraftClick: 2,
  // 第 1 次改成 true；第 2 次值相同，但 React 还要先调用一次组件才能确认；第 3 次直接跳过
  pinThreeClicks: 2,
  // 写在里面的随父组件渲染；从外面传进来的 children 是同一个元素，React 跳过它
  avatarRenders: { inline: 1, asChildren: 0 },
  // 同一位置、同一类型就复用；key 变了就卸载旧的、挂载新的
  draftBoxMounts: { sameType: 0, withKey: 2 },
  // 输入触发一次；effect 里 setVisible 又触发一次
  filterOneKey: 2,
};
// endregion answers
