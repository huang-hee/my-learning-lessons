import { readFileSync } from 'node:fs';
import { DOCS_DIR, listTexts } from '../lesson-files.ts';
import { measureLesson, type CodeReference } from '../lesson-metrics.ts';
import type { CheckIssue, ContentCheck } from '../types.ts';

/**
 * 课文的代码块用 file 引用源文件，再用 region 或 lines 取其中一段。文件、区域不存在或行号越界时，
 * 整站构建才会失败，而且只报第一处；这里提前全部列出来。
 */
export const codeReferencesCheck: ContentCheck = {
  name: '课文引用的源文件、区域和行号都存在',
  run({ repoRoot }) {
    const texts = listTexts(repoRoot) ?? [];
    if (texts.length === 0) return { nothingToCheck: `${DOCS_DIR} 下还没有课文` };
    return texts.flatMap((text): CheckIssue[] => {
      let references: CodeReference[];
      try {
        references = measureLesson(readFileSync(text.fileAbsolute, 'utf8'), text.fileAbsolute).code;
      } catch {
        // 课文语法有错由「课文内容达到下限」报出
        return [];
      }
      return references.flatMap(({ line, problem }) =>
        problem === undefined ? [] : [{ location: `${text.file}:${line}`, message: problem }],
      );
    });
  },
};
