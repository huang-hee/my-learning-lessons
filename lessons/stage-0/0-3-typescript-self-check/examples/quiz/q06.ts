// 第 6 题：K extends keyof T 时，K 推断成什么，T[K] 是什么。

// region question
function getField<T, K extends keyof T>(obj: T, key: K): T[K] {
  return obj[key];
}

const call = { call_id: 'call_1', name: 'calculator', attempts: 2 };
declare const useName: boolean;

export const value = getField(call, useName ? 'name' : 'attempts');
// endregion question
