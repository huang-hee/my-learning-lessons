// #region route
/** 链接能表达的只有一件事：打开某个知识库里某份制度的某一版 */
export interface PolicyRoute {
  kbId: string;
  docId: string;
  version: number;
}
// #endregion route

// #region parse
const NAME = '[a-z0-9]{1,40}(?:-[a-z0-9]{1,40}){0,5}';
const POLICY_LINK = new RegExp(
  `^mll-workbench://policy/(${NAME})/(${NAME})\\?version=([1-9]\\d{0,5})$`,
);

export function parsePolicyLink(raw: unknown): PolicyRoute | null {
  if (typeof raw !== 'string') return null;
  const [, kbId, docId, version] = POLICY_LINK.exec(raw) ?? [];
  if (!kbId || !docId) return null;
  return { kbId, docId, version: Number(version) };
}
// #endregion parse

// #region inbox
/** 链接随时会到，窗口加载好、用户登录之后才能打开。只记最新的一条 */
export function createLinkInbox(open: (route: PolicyRoute) => void) {
  let pending: PolicyRoute | null = null;
  const ready = { window: false, account: false };

  function deliver() {
    if (!pending || !ready.window || !ready.account) return;
    const route = pending;
    pending = null;
    open(route);
  }

  return {
    /** 认得出来就收下，返回 true */
    accept(raw: unknown): boolean {
      const route = parsePolicyLink(raw);
      if (!route) return false;
      pending = route;
      deliver();
      return true;
    },
    setReady(part: 'window' | 'account', value: boolean) {
      ready[part] = value;
      deliver();
    },
  };
}
// #endregion inbox
