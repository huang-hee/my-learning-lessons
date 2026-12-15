import { withBase } from '@rspress/core/runtime';
import { useCallback, useRef, useState } from 'react';
import type { ImageManifest } from '../../../../scripts/build-images.ts';
import manifestData from '../../../Figure/image-manifest.json';
import { Icon } from '../../../icons/Icon.tsx';
import { FigureLightbox } from '../FigureLightbox.tsx';
import { figureSources } from '../lesson-utils.ts';
import '../figure.css';

const manifest = manifestData as ImageManifest;

/** 正文栏宽：桌面 680，手机为屏宽减去两侧各 20 的边距 */
const SIZES = '(max-width: 767px) calc(100vw - 40px), 680px';

export interface FigureProps {
  /** 图片清单的键：<阶段>/<课程>/<文件名，不带扩展名>，如 stage-1/1-7-minimal-chat/stream-flow */
  name: string;
  /** 图片的文字说明，读屏读它；必填 */
  alt: string;
  /** 图下说明，如「图 1 一次流式请求……」 */
  caption?: string;
}

/**
 * 配图：正文按屏宽从 800、1600 两档里选图；点击图片或图注右侧的按钮打开放大层。课文里直接写：
 * <Figure name="stage-1/1-7-minimal-chat/stream-flow" alt="…" caption="图 1 …" />
 */
export default function Figure({ name, alt, caption }: FigureProps) {
  const [open, setOpen] = useState(false);
  const zoomRef = useRef<HTMLButtonElement>(null);
  const close = useCallback(() => setOpen(false), []);
  const entry = manifest[name];
  // 构建期渲染时抛错让构建失败，比上线一张裂图好
  if (!entry) {
    throw new Error(
      `[Figure] 图片清单里没有「${name}」。PNG 应放在 docs/<阶段>/<课程>/assets/ 下，` +
        '再运行 pnpm run images 生成 WebP 和清单（site/theme/Figure/image-manifest.json）',
    );
  }
  if (!alt?.trim()) throw new Error(`[Figure] 「${name}」缺少 alt：每张图都要有文字说明`);

  const sources = figureSources(name, entry, withBase);
  // 点图片打开时先把焦点放到放大按钮上，关闭后焦点就回到它，而不是丢到页面开头
  const openFromImage = () => {
    zoomRef.current?.focus({ preventScroll: true });
    setOpen(true);
  };

  return (
    <figure className="mll-figure">
      <div className="mll-figure__frame">
        <img
          className="mll-figure__img"
          src={sources.src}
          srcSet={sources.srcSet}
          sizes={SIZES}
          width={sources.width}
          height={sources.height}
          alt={alt}
          loading="lazy"
          decoding="async"
          onClick={openFromImage}
        />
      </div>
      {/* 放大按钮放在图注行右侧，不压住图的内容 */}
      <div className="mll-figure__meta">
        {caption ? (
          <figcaption className="mll-figure__caption">
            {caption}
            {/* 读屏用户通过「放大图片」按钮得知可放大，这句只给看图的人 */}
            <span aria-hidden="true">{/[。.！？]$/.test(caption) ? '' : '。'}点击图片可放大。</span>
          </figcaption>
        ) : (
          <span className="mll-figure__caption" />
        )}
        <button
          type="button"
          className="mll-figure__zoom"
          ref={zoomRef}
          aria-label={`放大图片：${alt}`}
          aria-haspopup="dialog"
          title="放大图片"
          onClick={() => setOpen(true)}
        >
          <Icon name="maximize" />
        </button>
      </div>
      {open && (
        <FigureLightbox
          src={sources.zoomSrc}
          width={sources.width}
          height={sources.height}
          alt={alt}
          caption={caption}
          onClose={close}
        />
      )}
    </figure>
  );
}
