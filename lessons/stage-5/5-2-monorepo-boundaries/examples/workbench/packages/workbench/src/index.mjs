export function draftNotice(policy) {
  return `住宿上限：每晚 ${policy.nightlyLimit} 元（${policy.kbId}/${policy.docId} 第 ${policy.version} 版）`;
}
