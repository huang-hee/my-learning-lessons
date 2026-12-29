import type { ReleaseFile, ReleaseManifest } from './manifest.ts';
import { decideUpdate, type InstalledApp, type Release } from './update.ts';
import { UpdateError } from './update-error.ts';

type Action = 'check' | 'download' | 'install';

export type UpdateState =
  | { step: 'idle' | 'checking' }
  | { step: 'none'; reason: 'incompatible' | 'up-to-date' | 'not-in-rollout' }
  | { step: 'available' | 'ready' | 'installing'; release: Release }
  | { step: 'downloading'; release: Release; received: number }
  | { step: 'failed'; code: string; retry: Action };

export interface UpdaterParts {
  installed: InstalledApp;
  loadManifest: () => Promise<ReleaseManifest>;
  download: (file: ReleaseFile, onProgress: (received: number) => void) => Promise<string>;
  install: (packagePath: string, release: Release) => Promise<void>;
  onChange: (state: UpdateState) => void;
}

/** 写成类：每一步要用的东西放在一个对象里，做完一步换一个对象 */
class Updater {
  #state: UpdateState = { step: 'idle' };
  #next: Partial<Record<Action, () => Promise<void>>>;
  readonly #parts: UpdaterParts;

  constructor(parts: UpdaterParts) {
    this.#parts = parts;
    this.#next = { check: () => this.#check() };
  }

  state = () => this.#state;
  check = () => this.#take('check');
  download = () => this.#take('download');
  install = () => this.#take('install');

  /** 取出这一步，做完之前谁也取不到第二次 */
  async #take(action: Action) {
    const run = this.#next[action];
    if (!run) return;
    this.#next = {};
    try {
      await run();
    } catch (error) {
      const code = error instanceof UpdateError ? error.code : 'unexpected';
      const retry = action === 'install' && code === 'corrupt' ? 'download' : action;
      this.#next = { [retry]: retry === action ? run : this.#redownload };
      this.#move({ step: 'failed', code, retry });
    }
  }

  #redownload: (() => Promise<void>) | undefined;

  #move(state: UpdateState) {
    this.#state = state;
    this.#parts.onChange(state);
  }

  async #check() {
    this.#move({ step: 'checking' });
    const decision = decideUpdate(this.#parts.installed, await this.#parts.loadManifest());
    if (decision.status !== 'available') {
      this.#next = { check: () => this.#check() };
      this.#move({ step: 'none', reason: decision.status });
      return;
    }
    const { release } = decision;
    this.#redownload = () => this.#download(release);
    this.#next = { check: () => this.#check(), download: this.#redownload };
    this.#move({ step: 'available', release });
  }

  async #download(release: Release) {
    this.#move({ step: 'downloading', release, received: 0 });
    const path = await this.#parts.download(release.file, (received) =>
      this.#move({ step: 'downloading', release, received }),
    );
    this.#next = {
      install: async () => {
        this.#move({ step: 'installing', release });
        await this.#parts.install(path, release);
      },
    };
    this.#move({ step: 'ready', release });
  }
}

export const createUpdater = (parts: UpdaterParts) => new Updater(parts);
