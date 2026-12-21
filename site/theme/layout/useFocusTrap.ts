import { useEffect, useRef, type RefObject } from 'react';

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

interface Layer {
  container: HTMLElement;
  onClose: () => void;
}

/**
 * 打开中的弹层按打开顺序入栈。只有栈顶处理 Esc 和 Tab；
 * 页面滚动锁定和背景 inert 在第一个弹层打开时设置、栈清空时才恢复，
 * 所以弹层叠加（如抽屉里打开搜索）时，关掉上层不会把下层的保护撤掉。
 */
const layers: Layer[] = [];
let savedOverflow = '';
let inerted: Element[] = [];

function topLayer(): Layer | undefined {
  return layers[layers.length - 1];
}

function focusablesIn(container: HTMLElement): HTMLElement[] {
  return Array.from(container.querySelectorAll<HTMLElement>(FOCUSABLE)).filter(
    (element) =>
      element.tabIndex >= 0 && !element.closest('[inert]') && element.offsetParent !== null,
  );
}

function onKeyDown(event: KeyboardEvent) {
  const layer = topLayer();
  if (!layer) return;
  if (event.key === 'Escape') {
    // 输入法组字中的 Esc 只取消组字，不关闭弹层
    if (event.isComposing) return;
    event.preventDefault();
    layer.onClose();
    return;
  }
  if (event.key !== 'Tab') return;
  const items = focusablesIn(layer.container);
  const first = items[0];
  const last = items[items.length - 1];
  if (!first || !last) {
    event.preventDefault();
    return;
  }
  const active = document.activeElement;
  if (event.shiftKey && (active === first || !layer.container.contains(active))) {
    event.preventDefault();
    last.focus();
  } else if (!event.shiftKey && (active === last || !layer.container.contains(active))) {
    event.preventDefault();
    first.focus();
  }
}

/** 背景设为 inert：只留栈里各弹层所在的 body 直接子元素 */
function applyInert() {
  for (const element of inerted) element.removeAttribute('inert');
  const keep = (element: Element) => layers.some((layer) => element.contains(layer.container));
  inerted = Array.from(document.body.children).filter(
    (element) => !keep(element) && !element.hasAttribute('inert'),
  );
  for (const element of inerted) element.setAttribute('inert', '');
}

function pushLayer(layer: Layer) {
  if (layers.length === 0) {
    savedOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    document.addEventListener('keydown', onKeyDown);
  }
  layers.push(layer);
  applyInert();
}

function removeLayer(layer: Layer) {
  const index = layers.indexOf(layer);
  if (index >= 0) layers.splice(index, 1);
  if (layers.length > 0) {
    applyInert();
    return;
  }
  for (const element of inerted) element.removeAttribute('inert');
  inerted = [];
  document.body.style.overflow = savedOverflow;
  document.removeEventListener('keydown', onKeyDown);
}

/** 当前是否有弹层打开：搜索快捷键据此避免在弹层之上再叠一层 */
export function hasOpenLayer(): boolean {
  return layers.length > 0;
}

/**
 * 弹层打开时：焦点移到 initialFocus（没有就移到容器内第一个可聚焦元素），
 * 由弹层栈负责 Tab 循环、Esc 关闭和背景 inert；关闭后焦点回到打开前的元素。
 */
export function useFocusTrap(
  open: boolean,
  containerRef: RefObject<HTMLElement | null>,
  onClose: () => void,
  initialFocusRef?: RefObject<HTMLElement | null>,
) {
  // onClose 常是每次渲染新建的函数：放进 ref，弹层不必因此出栈再入栈
  const onCloseRef = useRef(onClose);
  useEffect(() => {
    onCloseRef.current = onClose;
  });

  useEffect(() => {
    if (!open) return;
    const container = containerRef.current;
    if (!container) return;
    const previouslyFocused = document.activeElement as HTMLElement | null;
    const layer: Layer = { container, onClose: () => onCloseRef.current() };
    pushLayer(layer);
    (initialFocusRef?.current ?? focusablesIn(container)[0] ?? container).focus();

    return () => {
      removeLayer(layer);
      // 下层弹层或页面里的原焦点元素还在时才还回去
      if (previouslyFocused?.isConnected) previouslyFocused.focus();
    };
  }, [open, containerRef, initialFocusRef]);
}
