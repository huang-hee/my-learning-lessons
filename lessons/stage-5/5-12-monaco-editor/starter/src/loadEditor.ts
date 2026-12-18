import type { Monaco } from './editorModel.ts';

export function loadMonaco(): Promise<{ monaco: Monaco }> {
  return Promise.reject(new Error('请先接入 Monaco。'));
}
