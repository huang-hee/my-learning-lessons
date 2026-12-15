import { Icon } from '../../icons/Icon.tsx';
import { REPO_URL, SITE_TITLE } from '../../lib/data.ts';
import './pages.css';

const REPO_NAME = REPO_URL.replace(/^https:\/\/github\.com\//, '');

export function SiteFooter() {
  return (
    <footer className="mll-site-footer">
      <p className="mll-site-footer__note">{SITE_TITLE} · 内容按阶段陆续上线</p>
      <a className="mll-site-footer__repo" href={REPO_URL} target="_blank" rel="noreferrer">
        GitHub：{REPO_NAME}
        <Icon name="external-link" size={12} />
        <span className="mll-visually-hidden">（在新标签页打开）</span>
      </a>
    </footer>
  );
}
