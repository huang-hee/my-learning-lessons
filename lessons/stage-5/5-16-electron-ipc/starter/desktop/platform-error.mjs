/** 只带错误码：路径和系统消息留在主进程，不交给页面 */
export class PlatformError extends Error {
  /** @param {string} code */
  constructor(code) {
    super(code);
    this.code = code;
  }
}
