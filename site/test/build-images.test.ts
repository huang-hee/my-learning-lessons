import {
  existsSync,
  writeFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  utimesSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  availableWidths,
  buildImages,
  ensureManifest,
  planImages,
  type ImageManifest,
  imageHash,
  DISPLAY_WEBP,
  DISPLAY_WIDTHS,
  ENCODER_SIGNATURE,
  ZOOM_WEBP,
} from '../scripts/build-images.ts';

let root: string;
let docsDir: string;
let outDir: string;
let manifestPath: string;

beforeEach(() => {
  root = mkdtempSync(path.join(tmpdir(), 'build-images-'));
  docsDir = path.join(root, 'docs');
  outDir = path.join(docsDir, 'public', 'images');
  manifestPath = path.join(root, 'theme', 'Figure', 'image-manifest.json');
  mkdirSync(docsDir, { recursive: true });
});

afterEach(() => rmSync(root, { recursive: true, force: true }));

async function writePng(relative: string, width: number, height: number): Promise<string> {
  const file = path.join(docsDir, relative);
  mkdirSync(path.dirname(file), { recursive: true });
  await sharp({ create: { width, height, channels: 3, background: '#3b6fc2' } })
    .png()
    .toFile(file);
  return file;
}

async function widthOf(file: string): Promise<number> {
  return (await sharp(file).metadata()).width;
}

function readManifest(): ImageManifest {
  return JSON.parse(readFileSync(manifestPath, 'utf8')) as ImageManifest;
}

const run = () => buildImages({ docsDir, outDir, manifestPath });
// 分档只看宽度。宽图保持正文配图的 4000 像素宽，高度取小，转换才不会慢到超时
const WIDE = 'stage-1/1-7-minimal-chat/assets/stream-flow.png';
const NARROW = 'stage-3/3-9-asyncio/assets/loop.png';
const wideOut = (suffix: string) =>
  path.join(outDir, 'stage-1', '1-7-minimal-chat', `stream-flow${suffix}`);
const narrowOut = (suffix: string) => path.join(outDir, 'stage-3', '3-9-asyncio', `loop${suffix}`);

describe('availableWidths', () => {
  it('宽图三档，窄图按原宽去重', () => {
    expect(availableWidths(4000)).toEqual([800, 1600, 4000]);
    expect(availableWidths(1000)).toEqual([800, 1000]);
    expect(availableWidths(600)).toEqual([600]);
    expect(availableWidths(1600)).toEqual([800, 1600]);
  });
});

describe('planImages', () => {
  it('只收 assets 下的 PNG，跳过 public，键去掉 assets 与扩展名', async () => {
    await writePng(WIDE, 40, 20);
    await writePng('stage-1/1-7-minimal-chat/cover.png', 40, 20);
    await writePng('public/assets/ignored.png', 40, 20);
    const plans = planImages(docsDir, outDir);
    expect(plans.map((plan) => plan.key)).toEqual(['stage-1/1-7-minimal-chat/stream-flow']);
    expect(plans[0]?.outputs.map((output) => output.file)).toEqual([
      wideOut('.800.webp'),
      wideOut('.1600.webp'),
      wideOut('.webp'),
    ]);
  });

  it('docs 目录不存在时返回空列表', () => {
    expect(planImages(path.join(root, 'missing'))).toEqual([]);
  });
});

describe('buildImages', () => {
  it('生成三档 WebP，窄图不放大，并写出清单', async () => {
    await writePng(WIDE, 4000, 240);
    await writePng(NARROW, 600, 400);

    expect(await run()).toEqual({ total: 2, converted: 2, skipped: 0, removed: 0 });

    expect(await widthOf(wideOut('.800.webp'))).toBe(800);
    expect(await widthOf(wideOut('.1600.webp'))).toBe(1600);
    expect(await widthOf(wideOut('.webp'))).toBe(4000);
    expect((await sharp(wideOut('.800.webp')).metadata()).format).toBe('webp');

    expect(await widthOf(narrowOut('.800.webp'))).toBe(600);
    expect(await widthOf(narrowOut('.1600.webp'))).toBe(600);
    expect(await widthOf(narrowOut('.webp'))).toBe(600);

    expect(readManifest()).toEqual({
      'stage-1/1-7-minimal-chat/stream-flow': {
        width: 4000,
        height: 240,
        widths: [800, 1600, 4000],
        hash: expect.stringMatching(/^[0-9a-f]{10}$/) as unknown,
      },
      'stage-3/3-9-asyncio/loop': {
        width: 600,
        height: 400,
        widths: [600],
        hash: expect.stringMatching(/^[0-9a-f]{10}$/) as unknown,
      },
    });
  });

  it('清单里的哈希随 PNG 内容变化，内容不变时保持不变', async () => {
    await writePng(WIDE, 4000, 240);
    await run();
    const first = readManifest()['stage-1/1-7-minimal-chat/stream-flow']?.hash;
    await run();
    expect(readManifest()['stage-1/1-7-minimal-chat/stream-flow']?.hash).toBe(first);
    await writePng(WIDE, 3000, 200);
    await run();
    expect(readManifest()['stage-1/1-7-minimal-chat/stream-flow']?.hash).not.toBe(first);
  });

  it('内容没变时跳过转换；内容变了即使修改时间更旧也重新转换', async () => {
    const wide = await writePng(WIDE, 4000, 240);
    await writePng(NARROW, 600, 400);
    await run();
    const before = statSync(narrowOut('.webp')).mtimeMs;

    expect(await run()).toEqual({ total: 2, converted: 0, skipped: 2, removed: 0 });
    expect(statSync(narrowOut('.webp')).mtimeMs).toBe(before);
    expect(Object.keys(readManifest())).toHaveLength(2);

    // 换成另一张图，但带着更旧的修改时间（cp -p、解压、从备份恢复都会这样）
    await writePng(WIDE, 3000, 180);
    const past = new Date(Date.now() - 86_400_000);
    utimesSync(wide, past, past);
    expect(await run()).toEqual({ total: 2, converted: 1, skipped: 1, removed: 0 });
    expect(await widthOf(wideOut('.webp'))).toBe(3000);
  });

  it('编码参数参与哈希：参数变了哈希就变，缓存随之失效', async () => {
    const png = await sharp({ create: { width: 10, height: 10, channels: 3, background: '#fff' } })
      .png()
      .toBuffer();
    expect(imageHash(png, 'a')).not.toBe(imageHash(png, 'b'));
    await writePng(NARROW, 600, 400);
    await run();
    const source = readFileSync(path.join(docsDir, NARROW));
    expect(readManifest()['stage-3/3-9-asyncio/loop']?.hash).toBe(imageHash(source));
    // 上次清单里的哈希与当前参数算出的不同（相当于改了参数）时重新转换
    const manifest = readManifest();
    manifest['stage-3/3-9-asyncio/loop']!.hash = imageHash(source, 'old-params');
    writeFileSync(manifestPath, JSON.stringify(manifest));
    expect(await run()).toMatchObject({ converted: 1 });
  });

  it('分档宽度和 sharp 及其图像库的版本也参与哈希：升级 sharp 后从缓存恢复的旧输出会重新转换', () => {
    const signature = JSON.parse(ENCODER_SIGNATURE) as Record<string, unknown>;
    expect(signature.widths).toEqual(DISPLAY_WIDTHS);
    expect(signature.versions).toEqual(sharp.versions);
  });

  it('正文两档与原尺寸档用不同参数，原尺寸档压得更狠', () => {
    expect(ZOOM_WEBP.quality).toBeLessThan(DISPLAY_WEBP.quality);
  });

  it('清单丢失时全部重新转换', async () => {
    await writePng(NARROW, 600, 400);
    await run();
    rmSync(manifestPath);
    expect(await run()).toMatchObject({ converted: 1, skipped: 0 });
  });

  it('不同源图会生成同名输出时报错', async () => {
    await writePng(WIDE, 4000, 240);
    await writePng('stage-1/1-7-minimal-chat/assets/stream-flow.800.png', 900, 400);
    await expect(run()).rejects.toThrow(/同名文件 stream-flow\.800\.webp/);
  });

  it('缺少某一档输出时重新转换', async () => {
    await writePng(NARROW, 600, 400);
    await run();
    rmSync(narrowOut('.1600.webp'));
    expect(await run()).toMatchObject({ converted: 1 });
    expect(existsSync(narrowOut('.1600.webp'))).toBe(true);
  });

  it('删除已不存在的 PNG 对应的输出和空目录', async () => {
    await writePng(WIDE, 4000, 240);
    const narrow = await writePng(NARROW, 600, 400);
    await run();

    rmSync(narrow);
    expect(await run()).toEqual({ total: 1, converted: 0, skipped: 1, removed: 3 });
    expect(existsSync(narrowOut('.webp'))).toBe(false);
    expect(existsSync(path.join(outDir, 'stage-3'))).toBe(false);
    expect(existsSync(wideOut('.webp'))).toBe(true);
    expect(Object.keys(readManifest())).toEqual(['stage-1/1-7-minimal-chat/stream-flow']);
  });

  it('转换中途失败时，清单里没有待转换的条目，下次一定重新转换', async () => {
    await writePng(WIDE, 4000, 240);
    await writePng(NARROW, 600, 400);
    await run();
    const wideEntry = readManifest()['stage-1/1-7-minimal-chat/stream-flow'];

    // 换成只剩文件头的 PNG：读得出尺寸，解码时失败
    const narrow = await writePng(NARROW, 500, 300);
    const complete = readFileSync(narrow);
    writeFileSync(narrow, complete.subarray(0, 120));
    await expect(run()).rejects.toThrow();
    expect(readManifest()).toEqual({ 'stage-1/1-7-minimal-chat/stream-flow': wideEntry });

    writeFileSync(narrow, complete);
    expect(await run()).toEqual({ total: 2, converted: 1, skipped: 1, removed: 0 });
    expect(await widthOf(narrowOut('.webp'))).toBe(500);
  });

  it('没有任何 PNG 时写出空清单', async () => {
    expect(await run()).toEqual({ total: 0, converted: 0, skipped: 0, removed: 0 });
    expect(readFileSync(manifestPath, 'utf8')).toBe('{}\n');
  });
});

describe('ensureManifest', () => {
  it('清单不存在时写空清单，不转换图片', async () => {
    await writePng(NARROW, 600, 400);
    expect(ensureManifest(manifestPath)).toBe(true);
    expect(readFileSync(manifestPath, 'utf8')).toBe('{}\n');
    expect(existsSync(outDir)).toBe(false);
    // 空清单不认领任何输出：下次完整运行时全部转换
    expect(await run()).toMatchObject({ converted: 1 });
  });

  it('清单已存在时不改动', async () => {
    await writePng(NARROW, 600, 400);
    await run();
    const before = readFileSync(manifestPath, 'utf8');
    expect(ensureManifest(manifestPath)).toBe(false);
    expect(readFileSync(manifestPath, 'utf8')).toBe(before);
  });
});
