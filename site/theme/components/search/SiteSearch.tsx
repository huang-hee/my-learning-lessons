import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { hasOpenLayer } from '../../layout/useFocusTrap.ts';
import { Icon } from '../../icons/Icon.tsx';
import { IconButton } from '../ui/IconButton.tsx';
import { SearchDialog } from './SearchDialog.tsx';
import { SearchEngineHost } from './search-engine.tsx';
import './search.css';

// 快捷键文案只在浏览器里能判断平台；服务端和首帧用 Ctrl K，避免 hydration 不一致
const subscribeNothing = () => () => {};
const clientShortcut = () => (/Mac|iPhone|iPad/.test(navigator.platform) ? '⌘ K' : 'Ctrl K');

/**
 * 顶栏搜索入口：桌面为搜索框样式的按钮，手机为图标按钮（两者按断点显示其一）。
 * 面板只在打开时挂载：索引在第一次打开时才加载，不拖慢页面首屏。
 */
export function SiteSearch() {
  const [open, setOpen] = useState(false);
  // 第一次打开后一直挂着搜索宿主，索引只加载一次
  const [engineRequested, setEngineRequested] = useState(false);
  if (open && !engineRequested) setEngineRequested(true);
  const shortcut = useSyncExternalStore(subscribeNothing, clientShortcut, () => 'Ctrl K');
  const close = useCallback(() => setOpen(false), []);
  const openRef = useRef(open);
  useEffect(() => {
    openRef.current = open;
  }, [open]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (!(event.metaKey || event.ctrlKey) || event.key.toLowerCase() !== 'k') return;
      // 已有别的弹层（抽屉、放大层）打开时不再叠一层搜索；搜索自己开着时再按一次关闭
      if (!openRef.current && hasOpenLayer()) return;
      event.preventDefault();
      setOpen((value) => !value);
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, []);

  return (
    <>
      <button
        type="button"
        className="mll-search-trigger"
        aria-haspopup="dialog"
        aria-keyshortcuts="Control+K Meta+K"
        onClick={() => setOpen(true)}
      >
        <Icon name="search" />
        <span className="mll-search-trigger__placeholder">搜索课程和正文</span>
        <kbd className="mll-search-trigger__kbd">{shortcut}</kbd>
      </button>
      <IconButton
        className="mll-search-icon"
        icon="search"
        label="搜索"
        aria-haspopup="dialog"
        onClick={() => setOpen(true)}
      />
      {engineRequested && <SearchEngineHost />}
      {open && <SearchDialog onClose={close} />}
    </>
  );
}
