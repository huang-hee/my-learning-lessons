import { promises as fs } from 'node:fs';
import path from 'node:path';
import { isUtf8 } from 'node:buffer';
import { PlatformError } from './platform-error.mjs';

export const MAX_BYTES = 1024 * 1024;

/**
 * 只省略中间的目录，文件名放在最后
 * @param {string} file
 */
export function displayPath(file) {
  if (file.length <= 200) return file;
  return `${file.slice(0, 80)}\n（中间太长，已省略）\n${file.slice(-100)}`;
}

/**
 * @param {{ locate(folderId: unknown, path: unknown): Promise<string> }} policy
 * @param {(file: string) => Promise<boolean>} ask
 */
export function createFiles(policy, ask) {
  return {
    /**
     * @param {string} folderId
     * @param {string} name
     */
    async readText(folderId, name) {
      const file = await policy.locate(folderId, name);
      if (!(await fs.lstat(file)).isFile()) throw new PlatformError('NOT_A_FILE');
      const handle = await fs.open(file, 'r');
      const opened = await handle.stat();
      const entry = await fs.lstat(await policy.locate(folderId, name));
      if (entry.ino !== opened.ino || entry.nlink !== 1) {
        await handle.close();
        throw new PlatformError('PATH_REJECTED');
      }
      const chunks = [];
      let size = 0;
      // 读完或中途退出时，流会把文件关掉
      for await (const chunk of handle.createReadStream()) {
        size += chunk.length;
        if (size > MAX_BYTES) throw new PlatformError('TOO_LARGE');
        chunks.push(chunk);
      }
      const bytes = Buffer.concat(chunks);
      if (!isUtf8(bytes)) throw new PlatformError('NOT_TEXT');
      return bytes.toString('utf8');
    },
    /**
     * @param {string} folderId
     * @param {string} name
     * @param {string} text
     */
    async writeText(folderId, name, text) {
      const bytes = Buffer.from(text);
      if (bytes.length > MAX_BYTES) throw new PlatformError('TOO_LARGE');
      const asked = await policy.locate(folderId, name);
      if (!(await ask(asked))) throw new PlatformError('WRITE_DENIED');
      const file = await policy.locate(folderId, name);
      if (file !== asked) throw new PlatformError('PATH_REJECTED');
      const old = await fs.stat(file).catch(() => undefined);
      if (old && !(old.mode & fs.constants.S_IWUSR)) throw new PlatformError('READ_ONLY');
      await fs.mkdir(path.dirname(file), { recursive: true });
      const workspace = await fs.mkdtemp(path.join(path.dirname(file), '.save-'));
      try {
        const draft = path.join(workspace, 'draft');
        await fs.writeFile(draft, bytes, { flush: true });
        if (old) await fs.chmod(draft, old.mode);
        await fs.rename(draft, file);
      } finally {
        await fs.rm(workspace, { recursive: true, force: true });
      }
    },
  };
}
