import { act } from '@testing-library/react';
import type { UserEvent } from '@testing-library/user-event';

// jsdom 认识 <dialog> 标签，但没有 showModal()、close() 和 Esc 关闭。这里按 HTML 标准补上判题用得到的部分：
// 打开时焦点移进对话框，关闭时焦点还给原来的元素，外面的内容不能操作，关闭后派发 close 事件。
const opened: { dialog: HTMLDialogElement; opener: Element | null }[] = [];
const focusable =
  'button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), a[href], [tabindex]:not([tabindex="-1"])';

function topModal(): HTMLDialogElement | undefined {
  for (let last = opened.at(-1); last; last = opened.at(-1)) {
    if (last.dialog.isConnected && last.dialog.open) return last.dialog;
    opened.pop();
  }
  return undefined;
}

export function installDialog() {
  const prototype = HTMLDialogElement.prototype;
  // 打开时聚焦：先找 autofocus，再找第一个能聚焦的，都没有就聚焦对话框本身
  const focusInside = (dialog: HTMLDialogElement) => {
    const target =
      dialog.querySelector<HTMLElement>('[autofocus]') ??
      dialog.querySelector<HTMLElement>(focusable);
    if (target) return target.focus();
    dialog.setAttribute('tabindex', '-1');
    dialog.focus();
    dialog.removeAttribute('tabindex');
  };
  // 不是模态：后面的页面照样能操作，按 Esc 也不会关
  prototype.show = function show(this: HTMLDialogElement) {
    this.setAttribute('open', '');
    focusInside(this);
  };
  prototype.showModal = function showModal(this: HTMLDialogElement) {
    if (this.open) throw new DOMException('对话框已经打开', 'InvalidStateError');
    if (!this.isConnected) throw new DOMException('对话框不在页面里', 'InvalidStateError');
    opened.push({ dialog: this, opener: document.activeElement });
    this.setAttribute('open', '');
    focusInside(this);
  };
  prototype.close = function close(this: HTMLDialogElement) {
    if (!this.open) return;
    this.removeAttribute('open');
    const index = opened.findIndex((entry) => entry.dialog === this);
    const [entry] = index >= 0 ? opened.splice(index, 1) : [];
    if (entry?.opener instanceof HTMLElement) entry.opener.focus();
    // close 事件不是马上派发的
    setTimeout(() => act(() => void this.dispatchEvent(new Event('close'))), 0);
  };
  const closeOnEscape = (event: KeyboardEvent) => {
    const dialog = topModal();
    if (event.key !== 'Escape' || event.defaultPrevented || !dialog) return;
    const cancel = new Event('cancel', { cancelable: true });
    act(() => void dialog.dispatchEvent(cancel));
    if (!cancel.defaultPrevented) dialog.close();
  };
  window.addEventListener('keydown', closeOnEscape);
  return () => window.removeEventListener('keydown', closeOnEscape);
}

/** 按一次 Tab。浏览器会跳过不能操作的部分（打开着的对话框以外、inert 里面），user-event 不会，所以在这里跳 */
export async function pressTab(user: UserEvent, options?: { shift: boolean }) {
  for (let times = 0; times < 30; times++) {
    await user.tab(options);
    const modal = topModal();
    const active = document.activeElement;
    if (active?.closest('[inert]')) continue;
    // 走到头时焦点先交给浏览器自己的控件，页面上看到的就是 body
    if (!modal || modal.contains(active) || active === document.body) return;
  }
}

/** 对话框打开时，这个元素还能不能点到 */
export function isBlocked(element: Element): boolean {
  const modal = topModal();
  return (modal !== undefined && !modal.contains(element)) || element.closest('[inert]') !== null;
}

/** 等派发完 close 事件、React 更新完 */
export function settle(): Promise<void> {
  return act(() => new Promise<void>((resolve) => setTimeout(resolve, 20)));
}
