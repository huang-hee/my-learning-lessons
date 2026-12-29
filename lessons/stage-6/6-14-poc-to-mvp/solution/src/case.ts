// #region kinds
/** 案例 B 的例外种类：只有照片、一条报了几台设备、涉及人身安全 */
export type ExceptionKind = 'photo-only' | 'multi-device' | 'safety';

/** 生成文档时写给业务方看的说明，和范围说明里的写法一致 */
export const kindText: Record<ExceptionKind, string> = {
  'photo-only': '只发了照片，没有文字',
  'multi-device': '一条消息里报了几台设备',
  safety: '提到漏电、冒烟、有人受伤',
};

/** 立刻停的两件事：手机号或照片送到了外部模型、补问没有经过确认就发出 */
export type CriticalKind = 'data-leak' | 'unconfirmed';
// #endregion kinds
