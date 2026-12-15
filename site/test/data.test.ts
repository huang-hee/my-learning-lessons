import { describe, expect, it } from 'vitest';
import { curriculum, stageProgressName } from '../theme/lib/data.ts';

describe('stageProgressName', () => {
  it('主线阶段带编号，补课组用组名', () => {
    const main = curriculum.stages.find((stage) => stage.id === '2')!;
    const remedial = curriculum.stages.find((stage) => stage.optional)!;
    expect(stageProgressName(main)).toBe('阶段 2 学习进度');
    expect(stageProgressName(remedial)).toBe(`${remedial.title}学习进度`);
  });
});
