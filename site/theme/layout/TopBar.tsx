import { ThemeContext, usePage } from '@rspress/core/runtime';
import { Link } from '@rspress/core/theme';
import { useContext, useSyncExternalStore } from 'react';
import { Icon } from '../icons/Icon.tsx';
import { IconButton } from '../components/ui/IconButton.tsx';
import { SiteSearch } from '../components/search/SiteSearch.tsx';
import { REPO_URL, ROADMAP_HREF, SITE_TITLE } from '../lib/data.ts';
import { DARK_CLASS } from '../lib/theme-class.ts';
import { setLessonDrawerOpen } from './ui-state.ts';
import './top-bar.css';

// 当前是否深色以 html 上的深色类为准（框架在首帧前就加好了）。
// 不用公开的 useDark()：实测它在 hydration 时与服务端结果不一致（React #418）。
// 服务端渲染与 hydration 时按浅色画，避免两边不一致，hydration 后再切到真实状态
const subscribeHtmlClass = (onChange: () => void) => {
  const observer = new MutationObserver(onChange);
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });
  return () => observer.disconnect();
};
const isDarkNow = () => document.documentElement.classList.contains(DARK_CLASS);

/** 主题按钮显示「将要切换到的主题」：浅色下为月亮，深色下为太阳 */
function ThemeButton() {
  const { setTheme } = useContext(ThemeContext);
  const dark = useSyncExternalStore(subscribeHtmlClass, isDarkNow, () => false);
  const toDark = !dark;
  return (
    <IconButton
      icon={toDark ? 'moon' : 'sun'}
      label={toDark ? '切换深色主题' : '切换浅色主题'}
      onClick={() => setTheme?.(toDark ? 'dark' : 'light')}
    />
  );
}

export interface TopBarProps {
  /** 课文页在手机上显示打开课程列表的菜单按钮 */
  showMenu?: boolean;
}

export function TopBar({ showMenu = false }: TopBarProps) {
  const { page } = usePage();
  const onRoadmap = /^\/roadmap(?:\.html|\/)?$/.test(page.routePath);
  return (
    <header className="mll-topbar">
      <a className="mll-skip-link" href="#mll-main">
        跳到正文
      </a>
      {showMenu && (
        <IconButton
          className="mll-topbar__menu"
          icon="menu"
          label="打开课程列表"
          onClick={() => setLessonDrawerOpen(true)}
        />
      )}
      <Link className="mll-topbar__title" href="/">
        {SITE_TITLE}
      </Link>
      <nav className="mll-topbar__nav" aria-label="主导航">
        <Link
          className="mll-topbar__nav-item"
          href={ROADMAP_HREF}
          aria-current={onRoadmap ? 'page' : undefined}
        >
          <Icon name="map" />
          学习路线
        </Link>
      </nav>
      <div className="mll-topbar__spacer" />
      <SiteSearch />
      <div className="mll-topbar__actions">
        <ThemeButton />
        <a className="mll-topbar__github" href={REPO_URL} target="_blank" rel="noreferrer">
          GitHub
          <Icon name="external-link" size={14} />
          <span className="mll-visually-hidden">（在新标签页打开）</span>
        </a>
      </div>
    </header>
  );
}
