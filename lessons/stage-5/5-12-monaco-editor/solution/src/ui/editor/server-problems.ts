import type { Problem } from '../editor-types.ts';
import type { Model, Placed } from './json-tree.ts';
import { placeProblems } from './locate.ts';
import { monaco } from './monaco.ts';

// #region server
/** 服务端返回的问题说的是提交时那份内容：位置跟着文字走，那几个字被改过就不再成立 */
export function trackServerProblems(model: Model) {
  let shown: (Placed & { decoration: string; text: string })[] = [];

  return {
    list: (): readonly Placed[] => shown,

    /** 内容变化之后调用：更新位置，去掉已经改过的 */
    follow() {
      const kept: typeof shown = [];
      const gone: string[] = [];
      for (const problem of shown) {
        const range = model.getDecorationRange(problem.decoration);
        if (range && model.getValueInRange(range) === problem.text)
          kept.push({ ...problem, range });
        else gone.push(problem.decoration);
      }
      model.deltaDecorations(gone, []);
      shown = kept;
    },

    /** 换成新返回的一批 */
    async report(problems: readonly Problem[]) {
      const version = model.getVersionId();
      const placed = await placeProblems(model, problems);
      if (model.isDisposed() || model.getVersionId() !== version) return;
      // 紧挨着这段文字输入也算改了它，所以范围要跟着两头长
      const stickiness = monaco.editor.TrackedRangeStickiness.AlwaysGrowsWhenTypingAtEdges;
      const decorations = model.deltaDecorations(
        shown.map(({ decoration }) => decoration),
        placed.map(({ range }) => ({ range, options: { stickiness } })),
      );
      shown = placed.map((problem, index) => ({
        ...problem,
        decoration: decorations[index]!,
        text: model.getValueInRange(problem.range),
      }));
    },
  };
}
// #endregion server
