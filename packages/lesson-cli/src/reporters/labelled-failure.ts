import type { CaseResult } from './types.ts';

export function describeLabelledFailure(
  reason: string,
): Pick<CaseResult, 'message' | 'expected' | 'actual'> | undefined {
  const parts = /^([\s\S]+?)\n期望[：:] ?([\s\S]*?)\n实际[：:] ?([\s\S]*)$/.exec(reason);
  if (parts === null) return undefined;
  return {
    message: parts[1]!.trim(),
    expected: parts[2]!.trimEnd().replace(/^\n/, ''),
    actual: parts[3]!.trimEnd().replace(/^\n/, ''),
  };
}
