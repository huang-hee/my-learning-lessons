export interface PolicyRoute {
  kbId: 'travel';
  docId: 'expense-policy';
  version: 2 | 3;
}

export function parsePolicyLink(raw: unknown): PolicyRoute | null {
  void raw;
  return null;
}

export function createPolicyInbox() {
  return {
    accept(raw: unknown): boolean {
      void raw;
      return false;
    },
    current(): PolicyRoute | null {
      return null;
    },
  };
}
