import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createPreviewServer } from '../scripts/preview.ts';

let root: string;
let origin: string;
let close: () => Promise<void>;

beforeAll(async () => {
  root = mkdtempSync(path.join(tmpdir(), 'preview-'));
  mkdirSync(path.join(root, 'roadmap'));
  writeFileSync(path.join(root, 'roadmap/index.html'), 'roadmap');
  writeFileSync(path.join(root, 'about.html'), 'about');
  writeFileSync(path.join(root, '404.html'), 'not found');
  const server = createPreviewServer({ root });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}/my-learning-lessons`;
  close = () =>
    new Promise((resolve) => {
      server.closeAllConnections();
      server.close(() => resolve());
    });
});

afterAll(async () => {
  await close();
  rmSync(root, { recursive: true, force: true });
});

const status = async (pathname: string) =>
  (await fetch(`${origin}${pathname}`, { redirect: 'manual' })).status;

describe('预览服务的文件名大小写', () => {
  it('大小写正确时正常返回', async () => {
    expect(await status('/roadmap/')).toBe(200);
    expect(await status('/roadmap')).toBe(301);
    expect(await status('/about')).toBe(200);
  });

  it('大小写不对时返回 404，与 GitHub Pages 一致', async () => {
    expect(await status('/Roadmap/')).toBe(404);
    expect(await status('/Roadmap')).toBe(404);
    expect(await status('/roadmap/INDEX.html')).toBe(404);
    expect(await status('/About')).toBe(404);
  });
});
