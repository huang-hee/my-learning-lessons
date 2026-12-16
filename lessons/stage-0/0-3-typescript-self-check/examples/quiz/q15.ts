/* eslint-disable @typescript-eslint/no-unsafe-assignment -- ② 故意写错，看它报不报类型错误 */
// 第 15 题：类型注解与 satisfies 的差别。

// region question
type Handler = (data: unknown) => void;

const annotated: Record<string, Handler> = {
  'run.started': () => {},
};
const checked = {
  'run.started': () => {},
} satisfies Record<string, Handler>;

export const a = annotated['run.strated']; // ①
export const b = checked['run.strated']; // ②
annotated['run.started'](); // ③
checked['run.started'](); // ④
// endregion question
