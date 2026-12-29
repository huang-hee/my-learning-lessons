import type { ReleaseFile, ReleaseManifest } from './manifest.ts';
import { decideUpdate, type InstalledApp, type Release } from './update.ts';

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

// TODO 第三步：每一步只在轮到它时才做，失败时记下原因和该从哪里重来
export function createUpdater(parts: UpdaterParts) {
  let state: UpdateState = { step: 'idle' };
  let release: Release | undefined;
  let packagePath = '';

  function move(next: UpdateState) {
    state = next;
    parts.onChange(next);
  }

  return {
    state: () => state,

    async check() {
      move({ step: 'checking' });
      const decision = decideUpdate(parts.installed, await parts.loadManifest());
      if (decision.status === 'available') {
        release = decision.release;
        move({ step: 'available', release });
      } else {
        move({ step: 'none', reason: decision.status });
      }
    },

    async download() {
      if (!release) return;
      const target = release;
      move({ step: 'downloading', release: target, received: 0 });
      packagePath = await parts.download(target.file, (received) => {
        move({ step: 'downloading', release: target, received });
      });
      move({ step: 'ready', release: target });
    },

    async install() {
      if (!release) return;
      move({ step: 'installing', release });
      await parts.install(packagePath, release);
    },
  };
}
