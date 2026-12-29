import { existsSync, readFileSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { ROLES } from './roles.ts';
import type { Catalog } from './types.ts';

/** 从 from 往上找，直到看见课程总表，那里就是仓库根目录 */
export function findRoot(from: string): string {
  let dir = from;
  while (!existsSync(join(dir, 'curriculum', 'curriculum.json'))) {
    const parent = dirname(dir);
    if (parent === dir) throw new Error(`从 ${from} 往上没有找到 curriculum/curriculum.json`);
    dir = parent;
  }
  return dir;
}

// region catalog
/** 读课程总表、仓库里的文件和 roles.ts */
export function openCatalog(root: string): Catalog {
  const { lessons } = JSON.parse(
    readFileSync(join(root, 'curriculum', 'curriculum.json'), 'utf8'),
  ) as { lessons: { id: string }[] };
  const ids = new Set(lessons.map(({ id }) => id));
  const abilities = new Set(ROLES.flatMap((role) => role.abilities.map(({ id }) => id)));
  return {
    hasLesson: (id) => ids.has(id),
    hasFile: (path) => statSync(join(root, path), { throwIfNoEntry: false })?.isFile() ?? false,
    hasRole: (id) => ROLES.some((role) => role.id === id),
    hasAbility: (id) => abilities.has(id),
  };
}
// endregion catalog
