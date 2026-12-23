import { PlatformError } from './platform-error.mjs';

/** @param {{ onLost?: () => void }} [options] onLost：授权的目录不在原处了，授权已自动撤销 */
export function createFolderPolicy({ onLost = () => {} } = {}) {
  void onLost;
  return {
    /** @param {string} directory 用户在系统选择框里选中的目录 */
    async grant(directory) {
      void directory;
      return await Promise.resolve({ folderId: '', name: '' });
    },
    /** @param {unknown} folderId */
    revoke(folderId) {
      void folderId;
    },
    revokeAll() {},
    /**
     * 编号和相对路径 → 可以交给 fs 的真实路径。不允许时抛出 PlatformError
     * @param {unknown} folderId
     * @param {unknown} path
     * @returns {Promise<string>}
     */
    async locate(folderId, path) {
      void folderId;
      void path;
      return await Promise.reject(new PlatformError('NOT_READY'));
    },
  };
}
