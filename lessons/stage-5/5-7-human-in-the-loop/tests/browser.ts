/** jsdom 没有实现、浏览器里有的行为：模态对话框，以及按钮禁用后焦点丢失 */
const openers = new WeakMap<HTMLDialogElement, Element | null>();
const modals = new Set<HTMLDialogElement>();

export function installDialog(): void {
  Object.assign(HTMLDialogElement.prototype, {
    show(this: HTMLDialogElement) {
      this.setAttribute('open', '');
    },
    showModal(this: HTMLDialogElement) {
      openers.set(this, document.activeElement);
      modals.add(this);
      this.setAttribute('open', '');
      this.querySelector<HTMLElement>('button, input, textarea, [tabindex]')?.focus();
    },
    close(this: HTMLDialogElement) {
      if (!this.hasAttribute('open')) return;
      this.removeAttribute('open');
      modals.delete(this);
      const opener = openers.get(this);
      // 已经移出页面的对话框，浏览器不会再归还焦点
      if (this.isConnected && opener instanceof HTMLElement) opener.focus();
      setTimeout(() => this.dispatchEvent(new Event('close')));
    },
  });
  document.addEventListener('keydown', (event) => {
    const dialog = document.querySelector<HTMLDialogElement>('dialog[open]');
    if (event.key !== 'Escape' || event.defaultPrevented || !dialog || !openers.has(dialog)) return;
    if (dialog.dispatchEvent(new Event('cancel', { cancelable: true }))) dialog.close();
  });
}

/** 对话框开着时，外面的元素还能不能点到、聚焦到。showModal() 和 inert 都会让它不可操作 */
export function reachable(element: Element): boolean {
  if (element.closest('[inert]')) return false;
  const modal = [...modals].findLast((dialog) => dialog.isConnected);
  return !modal || modal.contains(element);
}

/** aria-describedby 指向的文字 */
export function descriptionOf(element: Element): string {
  const ids = element.getAttribute('aria-describedby')?.split(/\s+/) ?? [];
  return ids.map((id) => document.getElementById(id)?.textContent ?? '').join(' ');
}

/** 正拿着焦点的按钮变成 disabled 之后，浏览器会把焦点放回 body，jsdom 不会 */
export function dropDisabledFocus(): void {
  const active = document.activeElement;
  if (active instanceof HTMLElement && active.matches(':disabled')) active.blur();
}

export function focused(): string {
  const active = document.activeElement;
  if (!active || active === document.body) return '焦点不在任何元素上';
  return `焦点在「${active.textContent.trim() || active.tagName.toLowerCase()}」上`;
}
