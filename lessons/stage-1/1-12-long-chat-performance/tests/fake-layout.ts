/**
 * jsdom 不做布局：元素的高度都是 0，也没有 ResizeObserver。这里给判题补上一个假的布局：
 * - 滚动容器的 clientHeight 开始是 VIEWPORT，resizeViewport() 可以改它，模拟窗口变大、上方提示条消失；
 * - 每一项（带 data-index 的元素）的高度由测试决定，通过 measureItem 交给被测组件；
 * - 内容高度 scrollHeight 按内联样式算：写了 height 的取 height，绝对定位的不占位置，其余把子元素加起来；
 * - scrollTop 和浏览器一样被限制在 0 到 scrollHeight - clientHeight 之间；
 * - 滚动位置变了，在 flush() 时派发 scroll 事件，和浏览器一样不管是用户滚的还是代码设置的；
 * - 假的 ResizeObserver 在 flush() 时，把尺寸变了的元素通知给回调，和浏览器一样第一次 observe 时也通知一次。
 */

export const VIEWPORT = 600;

/** 一项的外层元素（带 data-index）里，调用方渲染的消息带 data-message 属性 */
export function messageIndexOf(element: Element): number {
  const message = element.querySelector('[data-message]') ?? element.closest('[data-message]');
  return Number(message?.getAttribute('data-message'));
}

interface Size {
  height: number;
}

export function installLayout(heightOf: (index: number) => number) {
  let viewport = VIEWPORT;
  const sizeOf = (element: Element): number =>
    element.hasAttribute('data-index') ? heightOf(messageIndexOf(element)) : viewport;

  /** 内容的高度：上下内边距，加上不是绝对定位的子元素各自占的高度 */
  function contentHeight(element: HTMLElement): number {
    let height =
      (Number.parseFloat(element.style.paddingTop) || 0) +
      (Number.parseFloat(element.style.paddingBottom) || 0);
    for (const child of element.children) {
      if (child instanceof HTMLElement && child.style.position !== 'absolute') {
        height += blockHeight(child);
      }
    }
    return height;
  }

  /** 元素自己占的高度：项取测试给的高度，写了 height 的取 height，否则由内容撑开 */
  function blockHeight(element: HTMLElement): number {
    if (element.hasAttribute('data-index')) return sizeOf(element);
    const own = Number.parseFloat(element.style.height);
    return Number.isNaN(own) ? contentHeight(element) : own;
  }

  const scrollHeightOf = (element: HTMLElement) => Math.max(viewport, contentHeight(element));
  const positions = new WeakMap<HTMLElement, number>();
  const scrolled = new Set<HTMLElement>();
  /** 设置过 scrollTop 的元素，视口变高时要把它们的滚动位置收回到新的最大值以内 */
  const scrollers = new Set<HTMLElement>();
  Object.defineProperties(HTMLElement.prototype, {
    clientHeight: {
      configurable: true,
      get(this: HTMLElement) {
        return this.hasAttribute('data-index') ? sizeOf(this) : viewport;
      },
    },
    scrollHeight: {
      configurable: true,
      get(this: HTMLElement) {
        return scrollHeightOf(this);
      },
    },
    scrollTop: {
      configurable: true,
      get(this: HTMLElement) {
        return positions.get(this) ?? 0;
      },
      set(this: HTMLElement, value: number) {
        // 和浏览器一样，不能滚过内容的底部
        const max = Math.max(0, scrollHeightOf(this) - viewport);
        const next = Math.min(max, Math.max(0, value));
        scrollers.add(this);
        if (next !== (positions.get(this) ?? 0)) scrolled.add(this);
        positions.set(this, next);
      },
    },
  });

  const observers = new Set<FakeResizeObserver>();
  class FakeResizeObserver {
    readonly reported = new Map<Element, Size | null>();
    private readonly callback: ResizeObserverCallback;
    constructor(callback: ResizeObserverCallback) {
      this.callback = callback;
      observers.add(this);
    }
    observe(element: Element) {
      if (!this.reported.has(element)) this.reported.set(element, null);
    }
    unobserve(element: Element) {
      this.reported.delete(element);
    }
    disconnect() {
      this.reported.clear();
    }
    /** 通知尺寸变了的元素；返回通知了几个 */
    flush(): number {
      const entries: ResizeObserverEntry[] = [];
      for (const [element, last] of this.reported) {
        if (!element.isConnected) continue;
        const height = sizeOf(element);
        if (last?.height === height) continue;
        this.reported.set(element, { height });
        const box = [{ blockSize: height, inlineSize: 0 }];
        entries.push({
          target: element,
          contentRect: { height, width: 0, x: 0, y: 0, top: 0, left: 0, right: 0, bottom: height },
          borderBoxSize: box,
          contentBoxSize: box,
          devicePixelContentBoxSize: box,
        } as unknown as ResizeObserverEntry);
      }
      if (entries.length > 0) this.callback(entries, this);
      return entries.length;
    }
  }
  const original = globalThis.ResizeObserver;
  globalThis.ResizeObserver = FakeResizeObserver;

  return {
    /**
     * 派发一轮：先派发 scroll 事件，再通知尺寸变化，和浏览器每一帧里的顺序一样。
     * 返回这一轮有没有派发任何东西；回调里的状态更新要在 act 里渲染完，再派发下一轮。
     */
    flushOnce(): boolean {
      const elements = [...scrolled];
      scrolled.clear();
      for (const element of elements) element.dispatchEvent(new Event('scroll'));
      let notified = 0;
      for (const observer of observers) notified += observer.flush();
      return elements.length > 0 || notified > 0;
    },
    /** 只通知尺寸变化，不派发 scroll 事件：用来制造「高度已经变了、还没滚到底」的那一刻 */
    notifyResize(): number {
      let notified = 0;
      for (const observer of observers) notified += observer.flush();
      return notified;
    },
    /**
     * 滚动容器变成 height 高。顺序和 Chrome 一样：先重新布局，滚动位置被收回到新的最大值以内；
     * 再通知 ResizeObserver；最后派发 scroll 事件。三件事在同一次调用里做完，
     * 派发 scroll 时 React 还没来得及用新的视口高度重新渲染。要在 act 里调用。
     */
    resizeViewport(height: number) {
      viewport = height;
      const clamped: HTMLElement[] = [];
      for (const element of scrollers) {
        const max = Math.max(0, scrollHeightOf(element) - viewport);
        if ((positions.get(element) ?? 0) > max) {
          positions.set(element, max);
          clamped.push(element);
        }
      }
      for (const observer of observers) observer.flush();
      for (const element of clamped) element.dispatchEvent(new Event('scroll'));
    },
    uninstall() {
      globalThis.ResizeObserver = original;
      for (const name of ['clientHeight', 'scrollHeight', 'scrollTop']) {
        Reflect.deleteProperty(HTMLElement.prototype, name);
      }
      observers.clear();
    },
  };
}
