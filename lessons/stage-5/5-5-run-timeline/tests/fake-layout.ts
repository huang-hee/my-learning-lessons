/**
 * jsdom 不做布局，元素的高度都是 0。这里给判题补上一个假的：
 * - 名为「执行记录」的区域是滚动容器，视口高 400；里面每个看得见的列表项高 40；
 * - scrollTop 和浏览器一样，限制在 0 到 scrollHeight - clientHeight 之间；
 * - 滚动位置变了，在 settle() 时派发 scroll 事件，不管是用户滚的还是代码设置的；
 * - 内容变矮时滚动位置跟着收回，和浏览器一样；
 * - ResizeObserver 在开始观察之后通知一次，之后内容高度变了才通知。
 */
const VIEWPORT = 400;
const ROW = 40;

export function installLayout() {
  const isBox = (element: Element) => element.getAttribute('aria-label') === '执行记录';
  const contentHeight = (element: Element) =>
    [...element.querySelectorAll('li')].filter((row) => row.closest('[hidden]') === null).length *
    ROW;
  const tops = new Map<Element, number>();
  const moved = new Set<Element>();

  function scrollTo(element: Element, value: number) {
    const max = Math.max(0, contentHeight(element) - VIEWPORT);
    const next = Math.min(max, Math.max(0, value));
    if (next !== (tops.get(element) ?? 0)) moved.add(element);
    tops.set(element, next);
  }
  const box = (element: Element) =>
    isBox(element) ? element : element.closest('[aria-label=执行记录]');

  Object.defineProperties(HTMLElement.prototype, {
    clientHeight: { configurable: true, get: () => VIEWPORT },
    offsetHeight: { configurable: true, get: () => VIEWPORT },
    scrollHeight: {
      configurable: true,
      get(this: HTMLElement) {
        return isBox(this) ? Math.max(VIEWPORT, contentHeight(this)) : 0;
      },
    },
    scrollTop: {
      configurable: true,
      get(this: HTMLElement) {
        return tops.get(this) ?? 0;
      },
      set(this: HTMLElement, value: number) {
        if (isBox(this)) scrollTo(this, value);
      },
    },
    scrollTo: {
      configurable: true,
      value(this: HTMLElement, first?: ScrollToOptions | number, second?: number) {
        const top = typeof first === 'object' ? first.top : second;
        if (isBox(this) && top !== undefined) scrollTo(this, top);
      },
    },
    scrollIntoView: {
      configurable: true,
      value(this: HTMLElement) {
        const container = box(this);
        if (!container) return;
        const rows = [...container.querySelectorAll('li')];
        const above = rows.filter(
          (row) => (row.compareDocumentPosition(this) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0,
        ).length;
        scrollTo(container, (above + 1) * ROW - VIEWPORT);
      },
    },
  });

  const observers = new Map<() => void, number | null>();
  const totalHeight = () =>
    contentHeight(document.querySelector('[aria-label=执行记录]') ?? document.body);
  const original = globalThis.ResizeObserver;
  globalThis.ResizeObserver = class {
    private readonly notify: () => void;
    constructor(callback: ResizeObserverCallback) {
      this.notify = () => callback([], this);
    }
    observe() {
      observers.set(this.notify, null);
    }
    unobserve() {}
    disconnect() {
      observers.delete(this.notify);
    }
  };

  return {
    /** 派发攒下的 scroll；返回有没有派发 */
    flush(): boolean {
      const elements = [...moved];
      moved.clear();
      for (const element of elements) element.dispatchEvent(new Event('scroll'));
      return elements.length > 0;
    },
    /** 通知尺寸变化；返回有没有攒下新的 scroll */
    notifyResize(): boolean {
      for (const [element, top] of tops) if (element.isConnected) scrollTo(element, top);
      const height = totalHeight();
      for (const [notify, last] of observers) {
        if (last === height) continue;
        observers.set(notify, height);
        notify();
      }
      return moved.size > 0;
    },
    uninstall() {
      globalThis.ResizeObserver = original;
      for (const name of [
        'clientHeight',
        'offsetHeight',
        'scrollHeight',
        'scrollTop',
        'scrollTo',
        'scrollIntoView',
      ]) {
        Reflect.deleteProperty(HTMLElement.prototype, name);
      }
    },
  };
}
