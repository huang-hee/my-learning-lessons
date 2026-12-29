import type { Scope } from './case.ts';

export const scope: Scope = {
  goal: '',
  includes: [],
  excludes: [],
  assumptions: [],
  needs: [],
  acceptance: [],
  changes: [],
  owners: { client: '', delivery: '' },
};
