// #region imports
import type { ReleaseFile, ReleaseManifest } from './manifest.ts';
import { decideUpdate, type InstalledApp, type Release } from './update.ts';
import { UpdateError } from './update-error.ts';
// #endregion imports

// #region types
export type UpdateState =
  | { step: 'idle' | 'checking' }
  | { step: 'none'; reason: 'incompatible' | 'up-to-date' | 'not-in-rollout' }
  | { step: 'available' | 'ready' | 'installing'; release: Release }
  | { step: 'downloading'; release: Release; received: number }
  /** retry 是接下来该调用哪个方法 */
  | { step: 'failed'; code: string; retry: 'check' | 'download' | 'install' };

export interface UpdaterParts {
  installed: InstalledApp;
  loadManifest: () => Promise<ReleaseManifest>;
  /** 返回核对过的包的路径 */
  download: (file: ReleaseFile, onProgress: (received: number) => void) => Promise<string>;
  /** 再核对一遍，然后换掉程序 */
  install: (packagePath: string, release: Release) => Promise<void>;
  onChange: (state: UpdateState) => void;
}
// #endregion types

// #region moves
export function createUpdater(parts: UpdaterParts) {
  let state: UpdateState = { step: 'idle' };
  let release: Release | undefined;
  let packagePath: string | undefined;

  function move(next: UpdateState) {
    state = next;
    parts.onChange(next);
  }

  function fail(error: unknown, retry: 'check' | 'download' | 'install') {
    move({ step: 'failed', code: error instanceof UpdateError ? error.code : 'unexpected', retry });
  }

  /** 现在能不能做这一步：正常走到了这里，或者上次就是在这一步失败的 */
  function allows(action: 'download' | 'install') {
    if (state.step === 'failed') return state.retry === action;
    return state.step === (action === 'download' ? 'available' : 'ready');
  }
  // #endregion moves

  // #region check
  return {
    state: () => state,

    async check() {
      if (['checking', 'downloading', 'ready', 'installing'].includes(state.step)) return;
      move({ step: 'checking' });
      try {
        const decision = decideUpdate(parts.installed, await parts.loadManifest());
        if (decision.status === 'available') {
          release = decision.release;
          move({ step: 'available', release });
        } else {
          move({ step: 'none', reason: decision.status });
        }
      } catch (error) {
        fail(error, 'check');
      }
    },
    // #endregion check

    // #region steps
    async download() {
      if (!allows('download') || !release) return;
      const target = release;
      move({ step: 'downloading', release: target, received: 0 });
      try {
        packagePath = await parts.download(target.file, (received) => {
          move({ step: 'downloading', release: target, received });
        });
        move({ step: 'ready', release: target });
      } catch (error) {
        fail(error, 'download');
      }
    },

    async install() {
      if (!allows('install') || !release || !packagePath) return;
      move({ step: 'installing', release });
      try {
        await parts.install(packagePath, release);
      } catch (error) {
        // 包已经坏了，再装一次也没用，要重新下载
        const corrupt = error instanceof UpdateError && error.code === 'corrupt';
        fail(error, corrupt ? 'download' : 'install');
      }
    },
  };
}
// #endregion steps
