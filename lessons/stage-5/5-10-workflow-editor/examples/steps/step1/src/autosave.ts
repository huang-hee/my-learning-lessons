/**
 * 第 4 步：改动停下来 500 毫秒以后，调用 flowStore 的 syncDraft 写草稿。
 * 页面要关掉时马上写；草稿写不下来，就让浏览器问一句再离开。
 * 返回停止用的函数
 */
export function startAutosave(): () => void {
  return () => {};
}
