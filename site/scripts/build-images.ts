import { createHash } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { availableParallelism } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import sharp from 'sharp';

/** 正文显示用的两档宽度；第三档是原尺寸，供点击放大 */
export const DISPLAY_WIDTHS = [800, 1600] as const;
/**
 * WebP 编码参数，按扁平配色、带文字的结构图实测选定（10 张图对比了有损不同质量、无损、near-lossless）：
 * - 无损和 near-lossless 比有损大 2～3 倍，不采用；
 * - 正文两档用 q75 + smartSubsample：q60 以下白字蓝底的文字边缘出现晕边，q75 与 q80 看不出差别；
 * - 原尺寸档只在放大层看，像素密度高，q40 文字边缘仍清楚，q30 小字开始发虚。
 */
export const DISPLAY_WEBP = { quality: 75, smartSubsample: true, effort: 6 } as const;
export const ZOOM_WEBP = { quality: 40, smartSubsample: true, effort: 6 } as const;
const RESIZE_OPTIONS = { withoutEnlargement: true } as const;

/**
 * 决定输出内容的参数也算进内容哈希：分档宽度、缩放与编码参数、sharp 及其自带 libvips、libwebp 等库的版本。
 * 任何一项变了，所有图都会重新转换，图片地址里的 ?v= 也随之变化；从缓存恢复的旧输出不会被当成最新。
 */
export const ENCODER_SIGNATURE = JSON.stringify({
  widths: DISPLAY_WIDTHS,
  resize: RESIZE_OPTIONS,
  display: DISPLAY_WEBP,
  zoom: ZOOM_WEBP,
  versions: sharp.versions,
});

/**
 * 同时转换的图片数。每张图的三档各占 libuv 线程池的一个线程（默认 4 个），
 * 多张图并行时线程池保持满载；再多只会排队，不会更快
 */
const CONVERT_CONCURRENCY = Math.min(4, availableParallelism());

export interface ImageOutput {
  file: string;
  /** 宽度上限；undefined 表示原尺寸 */
  maxWidth: number | undefined;
}

export interface ImagePlan {
  source: string;
  /** 清单键，相对 docs、去掉 assets 与扩展名，用 / 分隔，如 stage-1/1-7-minimal-chat/stream-flow */
  key: string;
  outputs: ImageOutput[];
}

export interface ManifestEntry {
  width: number;
  height: number;
  widths: number[];
  /** 源 PNG 的内容哈希：拼到图片地址的查询参数上，重新出图后浏览器不会继续用旧缓存 */
  hash: string;
}

export type ImageManifest = Record<string, ManifestEntry>;

export interface BuildImagesOptions {
  docsDir: string;
  outDir: string;
  manifestPath: string;
}

export interface BuildImagesResult {
  total: number;
  converted: number;
  skipped: number;
  removed: number;
}

function listPngInAssets(dir: string, skip: ReadonlySet<string>): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return skip.has(full) ? [] : listPngInAssets(full, skip);
    const isAssetPng =
      entry.isFile() && path.basename(dir) === 'assets' && /\.png$/i.test(entry.name);
    return isAssetPng ? [full] : [];
  });
}

/** 列出 docs 下所有 assets/*.png 及其输出位置；public 是生成目录，不扫描 */
export function planImages(
  docsDir: string,
  outDir: string = path.join(docsDir, 'public', 'images'),
): ImagePlan[] {
  if (!existsSync(docsDir)) return [];
  const skip = new Set([path.join(docsDir, 'public'), path.join(docsDir, 'node_modules')]);
  return listPngInAssets(docsDir, skip)
    .map((source) => {
      const lessonDir = path.relative(docsDir, path.dirname(path.dirname(source)));
      const name = path.basename(source, path.extname(source));
      const segments = [...lessonDir.split(path.sep).filter(Boolean), name];
      const base = path.join(outDir, ...segments);
      return {
        source,
        key: segments.join('/'),
        outputs: [
          ...DISPLAY_WIDTHS.map((width) => ({ file: `${base}.${width}.webp`, maxWidth: width })),
          { file: `${base}.webp`, maxWidth: undefined },
        ],
      };
    })
    .sort((a, b) => a.key.localeCompare(b.key));
}

/** 原图比某档窄时该档按原宽输出，所以清单里的宽度要按原宽截断再去重 */
export function availableWidths(originalWidth: number): number[] {
  const widths = [...DISPLAY_WIDTHS.map((width) => Math.min(width, originalWidth)), originalWidth];
  return [...new Set(widths)].sort((a, b) => a - b);
}

/** 源图内容加编码参数的哈希 */
export function imageHash(content: Buffer, signature: string = ENCODER_SIGNATURE): string {
  return createHash('sha256').update(signature).update(content).digest('hex').slice(0, 10);
}

/**
 * 是否最新按内容哈希判断：上次清单里记下的哈希与当前 PNG 一致、且各档输出都在。
 * 不看修改时间，因为复制（cp -p）、解压、从备份恢复都会带着旧时间戳换掉图片内容。
 */
function isUpToDate(plan: ImagePlan, hash: string, previous: ImageManifest): boolean {
  return (
    previous[plan.key]?.hash === hash && plan.outputs.every((output) => existsSync(output.file))
  );
}

function readPreviousManifest(manifestPath: string): ImageManifest {
  try {
    return JSON.parse(readFileSync(manifestPath, 'utf8')) as ImageManifest;
  } catch {
    // 清单不存在或损坏时全部重新转换
    return {};
  }
}

/** 不同源图生成同名输出（如 a.png 的 800 档与 a.800.png 的原尺寸档）时直接报错，避免互相覆盖 */
function assertNoOutputConflict(plans: readonly ImagePlan[]): void {
  const owner = new Map<string, string>();
  for (const plan of plans) {
    for (const output of plan.outputs) {
      const existing = owner.get(output.file);
      if (existing && existing !== plan.source) {
        throw new Error(
          `[build-images] ${path.basename(existing)} 与 ${path.basename(plan.source)} 会生成同名文件 ` +
            `${path.basename(output.file)}，请给其中一张图改名（文件名不要以 .800、.1600 结尾）`,
        );
      }
      owner.set(output.file, plan.source);
    }
  }
}

async function convert(plan: ImagePlan): Promise<void> {
  await Promise.all(
    plan.outputs.map(async (output) => {
      mkdirSync(path.dirname(output.file), { recursive: true });
      const image = sharp(plan.source);
      const resized =
        output.maxWidth === undefined
          ? image
          : image.resize({ width: output.maxWidth, ...RESIZE_OPTIONS });
      const options = output.maxWidth === undefined ? ZOOM_WEBP : DISPLAY_WEBP;
      await resized.webp(options).toFile(output.file);
    }),
  );
}

function listWebp(dir: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return listWebp(full);
    return entry.isFile() && entry.name.endsWith('.webp') ? [full] : [];
  });
}

/** 删掉空目录，避免 PNG 删除后在发布产物里留下空的课程目录 */
function removeEmptyDirs(dir: string, keepRoot: boolean): void {
  if (!existsSync(dir)) return;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) removeEmptyDirs(path.join(dir, entry.name), false);
  }
  if (!keepRoot && readdirSync(dir).length === 0) rmdirSync(dir);
}

function removeStale(outDir: string, plans: readonly ImagePlan[]): number {
  const expected = new Set(plans.flatMap((plan) => plan.outputs.map((output) => output.file)));
  const stale = listWebp(outDir).filter((file) => !expected.has(file));
  for (const file of stale) rmSync(file);
  removeEmptyDirs(outDir, true);
  return stale.length;
}

function writeManifest(manifestPath: string, manifest: ImageManifest): void {
  mkdirSync(path.dirname(manifestPath), { recursive: true });
  writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
}

/** 最多 limit 个任务同时进行；各个 worker 共用同一个迭代器取下一项 */
async function forEachLimited<T>(
  items: readonly T[],
  limit: number,
  task: (item: T) => Promise<void>,
): Promise<void> {
  const iterator = items.values();
  const worker = async () => {
    for (const item of iterator) await task(item);
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
}

/**
 * 只保证尺寸清单存在：不存在时写空清单，不转换图片。
 * 类型检查只需要清单文件能被导入；空清单不认领任何输出，下次完整运行时会全部转换。
 */
export function ensureManifest(manifestPath: string): boolean {
  if (existsSync(manifestPath)) return false;
  writeManifest(manifestPath, {});
  return true;
}

/**
 * 把 docs 下的 PNG 转成三档 WebP 并重写尺寸清单。
 * 内容哈希与上次清单一致且三档输出都在时跳过转换（见 isUpToDate），但清单每次都完整重写，保证与当前 PNG 一一对应。
 * 清单里的条目只在对应输出转换完成后才写入：转换前先写一份去掉待转换条目的清单，
 * 中途失败或被中断时，转了一半的输出下次一定会重新转换。
 */
export async function buildImages(options: BuildImagesOptions): Promise<BuildImagesResult> {
  const { docsDir, outDir, manifestPath } = options;
  const plans = planImages(docsDir, outDir);
  assertNoOutputConflict(plans);
  const previous = readPreviousManifest(manifestPath);
  const removed = removeStale(outDir, plans);

  const manifest: ImageManifest = {};
  const pending: ImagePlan[] = [];
  for (const plan of plans) {
    const { width, height } = await sharp(plan.source).metadata();
    const hash = imageHash(readFileSync(plan.source));
    manifest[plan.key] = { width, height, widths: availableWidths(width), hash };
    if (!isUpToDate(plan, hash, previous)) pending.push(plan);
  }

  if (pending.length > 0) {
    const pendingKeys = new Set(pending.map((plan) => plan.key));
    writeManifest(
      manifestPath,
      Object.fromEntries(Object.entries(manifest).filter(([key]) => !pendingKeys.has(key))),
    );
    await forEachLimited(pending, CONVERT_CONCURRENCY, convert);
  }

  writeManifest(manifestPath, manifest);
  return {
    total: plans.length,
    converted: pending.length,
    skipped: plans.length - pending.length,
    removed,
  };
}

/**
 * node scripts/build-images.ts [--ensure-manifest]
 * 不带参数：转换图片并重写清单（dev、build 之前运行）；
 * --ensure-manifest：只保证清单存在（类型检查之前运行），见 ensureManifest
 */
if (import.meta.main) {
  const { values } = parseArgs({ options: { 'ensure-manifest': { type: 'boolean' } } });
  const siteDir = fileURLToPath(new URL('..', import.meta.url));
  const docsDir = path.join(siteDir, 'docs');
  const manifestPath = path.join(siteDir, 'theme', 'Figure', 'image-manifest.json');
  if (values['ensure-manifest'] === true) {
    if (ensureManifest(manifestPath))
      console.log('图片：尺寸清单不存在，已写入空清单（未转换图片）');
  } else {
    const started = Date.now();
    const result = await buildImages({
      docsDir,
      outDir: path.join(docsDir, 'public', 'images'),
      manifestPath,
    });
    const seconds = ((Date.now() - started) / 1000).toFixed(1);
    console.log(
      `图片：共 ${result.total} 张，转换 ${result.converted} 张，跳过 ${result.skipped} 张，删除旧输出 ${result.removed} 个，用时 ${seconds} 秒`,
    );
  }
}
