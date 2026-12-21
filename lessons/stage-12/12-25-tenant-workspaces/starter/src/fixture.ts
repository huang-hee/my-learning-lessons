import type { Scope, State } from './types.ts';

export const qingchuan: Scope = { subjectId: 'reviewer', tenantId: 'g2-demo' };
export const haijia: Scope = { subjectId: 'reviewer', tenantId: 'g7-demo' };
export const colleague: Scope = { subjectId: 'colleague', tenantId: 'g2-demo' };
export const observer: Scope = { subjectId: 'observer', tenantId: 'g2-demo' };

export function createSample(): State {
  return {
    tenants: [
      { id: 'g2-demo', name: '晴川商旅' },
      { id: 'g7-demo', name: '海岬商贸' },
    ],
    grants: [
      { ...qingchuan, canWrite: true },
      { ...haijia, canWrite: true },
      { ...colleague, canWrite: true },
      { ...observer, canWrite: false },
    ],
    workspaces: [
      { ...qingchuan, id: 'qingchuan-ops', name: '运营中心' },
      { ...qingchuan, id: 'qingchuan-review', name: '差旅复核' },
      { ...haijia, id: 'haijia-ops', name: '运营中心' },
      { ...colleague, id: 'colleague-ops', name: '运营中心' },
      { ...observer, id: 'observer-ops', name: '运营中心' },
    ],
    runs: [
      { id: 'qingchuan-run', workspaceId: 'qingchuan-ops', title: '运营日报' },
      { id: 'review-run', workspaceId: 'qingchuan-review', title: '差旅审批复核' },
      { id: 'haijia-run', workspaceId: 'haijia-ops', title: '海岬日报' },
      { id: 'colleague-run', workspaceId: 'colleague-ops', title: '差旅月报' },
    ],
  };
}
