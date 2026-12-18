export interface PolicyRoute {
  kbId: 'travel';
  docId: 'expense-policy';
  version: 2 | 3;
}

export function parsePolicyLink(raw: unknown): PolicyRoute | null {
  if (typeof raw !== 'string') return null;
  const match = /^mll-workbench:\/\/policy\/travel\/expense-policy\?version=([23])$/.exec(raw);
  // 只接受本课定义的规范形式，不让 URL 解析器替外部输入改写路由。
  if (!match || match[0] !== raw) return null;
  return { kbId: 'travel', docId: 'expense-policy', version: match[1] === '2' ? 2 : 3 };
}

export function createPolicyInbox() {
  let current: PolicyRoute | null = null;
  return {
    accept(raw: unknown): boolean {
      const next = parsePolicyLink(raw);
      if (!next) return false;
      current = next;
      return true;
    },
    current(): PolicyRoute | null {
      return current;
    },
  };
}
