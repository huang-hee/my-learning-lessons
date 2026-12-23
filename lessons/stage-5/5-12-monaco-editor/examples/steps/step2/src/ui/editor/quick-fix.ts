import { monaco } from './monaco.ts';
import { shownProblems } from './problems.ts';

// #region quick-fix
/** 光标落在能自动改的问题上时，给出「快速修复」 */
export function registerQuickFix(language: string): monaco.IDisposable {
  return monaco.languages.registerCodeActionProvider(language, {
    provideCodeActions(model, range) {
      const actions = (shownProblems.get(model) ?? []).flatMap((problem) => {
        if (!problem.fix || !monaco.Range.areIntersectingOrTouching(problem.range, range))
          return [];
        const { title, text } = problem.fix;
        return [
          {
            title,
            kind: 'quickfix',
            isPreferred: true,
            edit: {
              edits: [
                {
                  resource: model.uri,
                  versionId: model.getVersionId(),
                  textEdit: { range: problem.range, text },
                },
              ],
            },
          },
        ];
      });
      return { actions, dispose() {} };
    },
  });
}
// #endregion quick-fix
