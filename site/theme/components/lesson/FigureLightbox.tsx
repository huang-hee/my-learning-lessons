import { useCallback, useEffect, useRef, useState, type MouseEvent } from 'react';
import { createPortal } from 'react-dom';
import { Icon } from '../../icons/Icon.tsx';
import { useFocusTrap } from '../../layout/useFocusTrap.ts';
import './figure.css';

export interface FigureLightboxProps {
  src: string;
  width: number;
  height: number;
  alt: string;
  /** 放大层顶部显示的说明；没有时用 alt */
  caption?: string | undefined;
  onClose: () => void;
}

interface Indicator {
  /** 滑块宽度与位置，占轨道的百分比 */
  size: number;
  offset: number;
  scrollable: boolean;
}

/** 手机上图片比屏幕宽，用自绘的滚动条提示还能左右拖动（系统滚动条在触屏上会自动隐藏） */
function useScrollIndicator() {
  const ref = useRef<HTMLDivElement>(null);
  const [indicator, setIndicator] = useState<Indicator>({
    size: 100,
    offset: 0,
    scrollable: false,
  });

  const update = useCallback(() => {
    const element = ref.current;
    if (!element || element.scrollWidth === 0) return;
    const { scrollLeft, scrollWidth, clientWidth } = element;
    setIndicator({
      size: (clientWidth / scrollWidth) * 100,
      offset: (scrollLeft / scrollWidth) * 100,
      scrollable: scrollWidth > clientWidth + 1,
    });
  }, []);

  useEffect(() => {
    update();
    window.addEventListener('resize', update);
    return () => window.removeEventListener('resize', update);
  }, [update]);

  return { ref, indicator, update };
}

/**
 * 图片放大层：遮罩接近不透明；Esc、「关闭」、点图片外区域都能关闭；
 * 打开时焦点在「关闭」上，Tab 不离开放大层，关闭后焦点回到打开前的元素。
 * 桌面居中显示原尺寸档（按视口缩小）；手机按 680 宽显示，可左右拖动。
 */
export function FigureLightbox({ src, width, height, alt, caption, onClose }: FigureLightboxProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const { ref: stageRef, indicator, update } = useScrollIndicator();
  useFocusTrap(true, containerRef, onClose, closeRef);

  const onBackdropClick = (event: MouseEvent<HTMLDivElement>) => {
    const target = event.target as Element;
    if (!target.closest('.mll-lightbox__img, .mll-lightbox__bar')) onClose();
  };

  if (typeof document === 'undefined') return null;
  return createPortal(
    // 点击遮罩关闭只是鼠标的便捷方式，键盘有 Esc 和「关闭」按钮
    <div
      className="mll-lightbox mll-on-scrim"
      ref={containerRef}
      role="dialog"
      aria-modal="true"
      aria-label={`放大查看：${caption ?? alt}`}
      onClick={onBackdropClick}
    >
      <div className="mll-lightbox__bar">
        <p className="mll-lightbox__caption">{caption ?? alt}</p>
        <button type="button" className="mll-lightbox__close" ref={closeRef} onClick={onClose}>
          <Icon name="x" />
          关闭
        </button>
      </div>
      <div className="mll-lightbox__stage" ref={stageRef} onScroll={update}>
        <img
          className="mll-lightbox__img"
          src={src}
          width={width}
          height={height}
          alt={alt}
          onLoad={update}
        />
      </div>
      {indicator.scrollable && (
        <div className="mll-lightbox__indicator" aria-hidden="true">
          <span
            className="mll-lightbox__thumb"
            style={{ width: `${indicator.size}%`, left: `${indicator.offset}%` }}
          />
        </div>
      )}
      <p className="mll-lightbox__hint mll-lightbox__hint--desktop">按 Esc 关闭</p>
      <p className="mll-lightbox__hint mll-lightbox__hint--mobile">
        <Icon name="arrow-right" size={14} />
        左右拖动查看完整图片，双指可以缩放
      </p>
    </div>,
    document.body,
  );
}
