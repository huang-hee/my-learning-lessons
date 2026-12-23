import type {
  CheckResult,
  CheckState,
  EditorFile,
  PlacedProblem,
  Problem,
} from '../editor-types.ts';
import type { Model, Placed } from './json-tree.ts';
import { monaco } from './monaco.ts';
import { trackServerProblems } from './server-problems.ts';

const CHECK_DELAY = 250;

/** 正在显示的本地问题，快速修复要用到里面的 fix */
export const shownProblems = new WeakMap<Model, readonly Placed[]>();

const toMarker = ({ message, range }: Placed): monaco.editor.IMarkerData => ({
  ...range,
  message,
  severity: monaco.MarkerSeverity.Error,
});

export function watchProblems(
  file: EditorFile,
  model: Model,
  publish: (result: CheckResult) => void,
) {
  const server = trackServerProblems(model);
  const local: readonly Placed[] = [];
  const state: CheckState = 'unchecked';
  let timer: ReturnType<typeof setTimeout> | undefined;

  // #region show
  function show() {
    // 两种来源用两个 owner，更新一种不会冲掉另一种
    monaco.editor.setModelMarkers(model, 'local', local.map(toMarker));
    monaco.editor.setModelMarkers(model, 'server', server.list().map(toMarker));
    shownProblems.set(model, local);
    const item = (from: PlacedProblem['from']) => (problem: Placed) => ({
      line: problem.range.startLineNumber,
      message: problem.message,
      from,
    });
    const problems = [...local.map(item('local')), ...server.list().map(item('server'))];
    publish({ state, problems: problems.toSorted((left, right) => left.line - right.line) });
  }
  // #endregion show

  // #region check
  function check(): Promise<void> {
    // 第三步：用 file.check 检查全文，给结果找到位置再显示
    show();
    return Promise.resolve();
  }
  // #endregion check

  // #region schedule
  const changes = model.onDidChangeContent(() => {
    server.follow();
    show();
    clearTimeout(timer);
    timer = setTimeout(() => void check(), CHECK_DELAY);
  });
  void check();
  // #endregion schedule

  return {
    async report(problems: readonly Problem[]) {
      await server.report(problems);
      if (!model.isDisposed()) show();
    },
    dispose() {
      clearTimeout(timer);
      changes.dispose();
    },
  };
}
