const MESSAGES: Record<string, string> = {
  CANCELED: '没有选择文件夹。',
  UNKNOWN_DOCUMENT: '没有登记这份制度。',
  FOLDER_NOT_GRANTED: '这个文件夹的授权已经失效，请重新选择。',
  PATH_REJECTED: '已拒绝：文件不在授权的文件夹里。',
  WRITE_DENIED: '你没有同意写入，文件没有改动。',
  READ_ONLY: '这个文件是只读的，没有改动。',
  NOT_FOUND: '文件夹里没有这份制度，确认选的是差旅资料文件夹。',
  NOT_A_FILE: '读取失败：这个位置不是普通文件。',
  NOT_TEXT: '读取失败：文件不是 UTF-8 文本。',
  TOO_LARGE: '内容超过 1 MB，这里不处理。',
  FORBIDDEN: '已拒绝：请求没有来自工作台主页面。',
  IPC_FAILED: '桌面通信中断，请重试。',
};

export function messageOf(code: string): string {
  return MESSAGES[code] ?? '操作没有完成，请重试。';
}
