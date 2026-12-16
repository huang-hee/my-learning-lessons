/**
 * jsdom 不做布局：元素的高度都是 0，滚动也不会派发事件。这里给判题补上一个假的布局（做法同 1.12 的判题）：
 * - 滚动容器（不带 data-index 的元素）的 clientHeight 是 viewport；
 * - 虚拟列表的每一项（带 data-index 的元素）高 80 像素，里面有工具卡片的高 200 像素，
 *   getBoundingClientRect 和 clientHeight 都按这个算；
 * - 内容高度 scrollHeight 按内联样式算：写了 height 的取 height，绝对定位的不占位置，其余把子元素加起来；
 * - scrollTop 和浏览器一样被限制在 0 到 scrollHeight - clientHeight 之间；
 * - 滚动位置变了，在 flushScroll() 时派发 scroll 事件，和浏览器一样不管是用户滚的还是代码设置的。
 */

export const MESSAGE_HEIGHT = 80;
export const CARD_HEIGHT = 200;

function itemHeight(element: Element): number {
  return element.querySelector('[aria-label^="工具调用"]') === null ? MESSAGE_HEIGHT : CARD_HEIGHT;
}

export interface FakeLayout {
  /** 滚动容器的可见高度；要在渲染之前设好 */
  viewport: number;
  /** 派发一轮 scroll 事件；返回有没有派发 */
  flushScroll(): boolean;
  uninstall(): void;
}

export function installLayout(): FakeLayout {
  const layout = { viewport: 4000 };
  const sizeOf = (element: Element): number =>
    element.hasAttribute('data-index') ? itemHeight(element) : layout.viewport;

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

  function blockHeight(element: HTMLElement): number {
    if (element.hasAttribute('data-index')) return sizeOf(element);
    const own = Number.parseFloat(element.style.height);
    return Number.isNaN(own) ? contentHeight(element) : own;
  }

  const scrollHeightOf = (element: HTMLElement) =>
    Math.max(layout.viewport, contentHeight(element));
  const positions = new WeakMap<HTMLElement, number>();
  const scrolled = new Set<HTMLElement>();
  const rectDescriptor = Object.getOwnPropertyDescriptor(
    Element.prototype,
    'getBoundingClientRect',
  )!;
  const originalRect = rectDescriptor.value as (this: Element) => DOMRect;
  Object.defineProperties(HTMLElement.prototype, {
    clientHeight: {
      configurable: true,
      get(this: HTMLElement) {
        return sizeOf(this);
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
        const max = Math.max(0, scrollHeightOf(this) - layout.viewport);
        const next = Math.min(max, Math.max(0, value));
        if (next !== (positions.get(this) ?? 0)) scrolled.add(this);
        positions.set(this, next);
      },
    },
  });
  Element.prototype.getBoundingClientRect = function (this: Element) {
    if (!this.hasAttribute('data-index')) return originalRect.call(this);
    return new DOMRect(0, 0, 0, itemHeight(this));
  };

  return Object.assign(layout, {
    flushScroll(): boolean {
      const elements = [...scrolled];
      scrolled.clear();
      for (const element of elements) element.dispatchEvent(new Event('scroll'));
      return elements.length > 0;
    },
    uninstall() {
      Object.defineProperty(Element.prototype, 'getBoundingClientRect', rectDescriptor);
      for (const name of ['clientHeight', 'scrollHeight', 'scrollTop']) {
        Reflect.deleteProperty(HTMLElement.prototype, name);
      }
    },
  });
}
