// region imports
import type { Source } from './report.ts';
// endregion imports

// region capture
/** 没有人接住的错误，浏览器会在 window 上派发事件。返回取消监听的函数 */
export function attachCapture(report: (error: unknown, source: Source) => void): () => void {
  const onError = (event: Event) => {
    if (event instanceof ErrorEvent) {
      // 别的域名的脚本出错，浏览器只给一句「Script error.」，没有错误对象
      report(event.error ?? event.message, 'script');
    } else if (event.target instanceof Element) {
      // 图片、脚本、样式加载失败。这种事件不冒泡，要在捕获阶段听
      report(resourceError(event.target), 'resource');
    }
  };
  const onRejection = (event: PromiseRejectionEvent) => report(event.reason, 'promise');
  window.addEventListener('error', onError, true);
  window.addEventListener('unhandledrejection', onRejection);
  return () => {
    window.removeEventListener('error', onError, true);
    window.removeEventListener('unhandledrejection', onRejection);
  };
}

/** 把没加载到的文件当成出错的位置，和脚本的位置用同一套办法清洗 */
function resourceError(element: Element): Error {
  const { src, href } = element as Partial<HTMLImageElement & HTMLLinkElement>;
  const error = new Error(`${element.localName} load failed`);
  error.name = 'ResourceError';
  error.stack = `@${src ?? href}:0:0`;
  return error;
}
// endregion capture
