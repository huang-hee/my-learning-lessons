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
  saveDraftClick: null,
  pinThreeClicks: null,
  avatarRenders: { inline: null, asChildren: null },
  draftBoxMounts: { sameType: null, withKey: null },
  filterOneKey: null,
};
// endregion answers
