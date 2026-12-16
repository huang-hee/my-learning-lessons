// 第 14 题：映射类型改键时，K 不一定是字符串。

// region question
type Run = { status: string; steps: number };

type Setters<T> = {
  [K in keyof T as `set${Capitalize<K>}`]: (value: T[K]) => void; // ①
};

export type RunSetters = Setters<Run>;
// endregion question

// 选项的四种改法，逐个核对
type Fix1<T> = {
  [K in keyof T & string as `set${Capitalize<K>}`]: (value: T[K]) => void; // ②
};
type Fix2<T> = {
  [K in keyof T as `set${Capitalize<K & string>}`]: (value: T[K]) => void; // ③
};
type Fix3<T> = {
  [K in keyof T as `set${K}`]: (value: T[K]) => void; // ④
};
type Fix4<T> = {
  [K in string as `set${Capitalize<K>}`]: (value: T[K]) => void; // ⑤
};
export type R1 = Fix1<Run>;
export type R2 = Fix2<Run>;
export type R3 = Fix3<Run>;
export type R4 = Fix4<Run>;
