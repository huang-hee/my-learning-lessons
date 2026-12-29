export type UpdateErrorCode =
  | 'network' // 连不上、断线、服务器返回错误
  | 'stalled' // 连着，但一直没有新数据
  | 'untrusted' // 清单的签名不对
  | 'bad_manifest' // 签名对，内容不合约定
  | 'too_large' // 发来的比清单写的多
  | 'corrupt' // 摘要对不上
  | 'install_failed'; // 换程序时出错，旧程序还在

export class UpdateError extends Error {
  readonly code: UpdateErrorCode;

  constructor(code: UpdateErrorCode, options?: ErrorOptions) {
    super(code, options);
    this.name = 'UpdateError';
    this.code = code;
  }
}
