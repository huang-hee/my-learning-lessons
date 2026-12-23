import type {
  CheckResult,
  CheckState,
  EditorFile,
  PlacedProblem,
  Problem,
} from '../editor-types.ts';
import type { Model, Placed } from './json-tree.ts';
import { placeProblems } from './locate.ts';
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
  let local: readonly Placed[] = [];
  let state: CheckState = 'unchecked';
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
  async function check() {
    const version = model.getVersionId();
    const found = file.check(model.getValue());
    // 先说有没有问题，再去找位置。worker 下载不下来时，位置会一直等不到，也不报错
    state = found.length > 0 ? 'locating' : 'done';
    show();
    const placed = await placeProblems(model, found).catch(() => null);
    // 等 worker 的时候用户又改了字，这份结果对不上现在的文本，丢掉
    if (!placed || model.isDisposed() || model.getVersionId() !== version) return;
    local = placed;
    state = 'done';
    show();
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
