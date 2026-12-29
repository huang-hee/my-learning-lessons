/** 链接能表达的只有一件事：打开某个知识库里某份制度的某一版 */
export interface PolicyRoute {
  kbId: string;
  docId: string;
  version: number;
}

// TODO 第四步：只认约定的写法，其余返回 null
export function parsePolicyLink(raw: unknown): PolicyRoute | null {
  const url = new URL(String(raw));
  const [, kbId, docId] = url.pathname.split('/');
  if (!kbId || !docId) return null;
  return { kbId, docId, version: Number(url.searchParams.get('version')) };
}

/** 链接随时会到，窗口加载好、用户登录之后才能打开。只记最新的一条 */
// TODO 第四步：没准备好时先存着
export function createLinkInbox(open: (route: PolicyRoute) => void) {
  return {
    /** 认得出来就收下，返回 true */
    accept(raw: unknown): boolean {
      const route = parsePolicyLink(raw);
      if (!route) return false;
      open(route);
      return true;
    },
    setReady(part: 'window' | 'account', value: boolean) {
      void [part, value];
    },
  };
}
