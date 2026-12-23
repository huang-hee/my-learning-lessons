import { PlatformError } from './platform-error.mjs';

/** 一次读写的上限。整份内容要在主进程和页面里各放一份 */
export const MAX_BYTES = 1024 * 1024;

/**
 * @param {{ locate(folderId: unknown, path: unknown): Promise<string> }} policy
 * @param {(file: string) => Promise<boolean>} confirmWrite 拿完整路径去问用户，同意时得到 true
 */
export function createFiles(policy, confirmWrite) {
  void policy;
  void confirmWrite;
  return {
    /**
     * @param {string} folderId
     * @param {string} path
     * @returns {Promise<string>}
     */
    async readText(folderId, path) {
      void folderId;
      void path;
      return await Promise.reject(new PlatformError('NOT_READY'));
    },
    /**
     * @param {string} folderId
     * @param {string} path
     * @param {string} text
     * @returns {Promise<void>}
     */
    async writeText(folderId, path, text) {
      void folderId;
      void path;
      void text;
      await Promise.reject(new PlatformError('NOT_READY'));
    },
  };
}

/**
 * 确认框里显示的路径
 * @param {string} file
 */
export function displayPath(file) {
  return file;
}
