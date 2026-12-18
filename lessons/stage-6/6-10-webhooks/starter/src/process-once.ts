import type { PolicyEvent } from './event.ts';

export function processOnce(apply: (event: PolicyEvent) => Promise<void>) {
  return async (event: PolicyEvent): Promise<'applied' | 'duplicate'> => {
    await apply(event);
    return 'applied';
  };
}
