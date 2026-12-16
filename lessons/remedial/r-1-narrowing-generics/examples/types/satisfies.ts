/* eslint-disable @typescript-eslint/no-unused-vars, @typescript-eslint/no-unsafe-assignment -- 这里的变量只为用 inspect.ts 查看类型，有的故意写错 */
// 类型注解与 satisfies：都会检查，但变量最后是什么类型不一样。
// 运行：node examples/inspect.ts examples/types/satisfies.ts

// region satisfies
type Handler = (data: unknown) => void;

const annotated: Record<string, Handler> = {
  'run.started': () => {},
};
const checked = {
  'run.started': () => {},
} satisfies Record<string, Handler>;

const fromAnnotated = annotated['run.strated']; // 看类型
const fromChecked = checked['run.strated'];
annotated['run.started']();
checked['run.started']();
// endregion satisfies

// region satisfies-check
const wrong = {
  'run.started': (data: string) => data.length,
} satisfies Record<string, Handler>;
// endregion satisfies-check
