import { Link } from '@rspress/core/theme';
import { Icon } from '../../../icons/Icon.tsx';
import { isExternalHref, linkDomain } from '../lesson-utils.ts';
import '../authoring.css';

export interface ReadingLink {
  /** 链接文字，如「MDN：ReadableStream」 */
  title: string;
  href: string;
}

export interface ReadingListProps {
  links: ReadingLink[];
}

/**
 * 延伸阅读：每条显示标题和域名，外链在新标签页打开。课文里直接写：
 * <ReadingList links={[{ title: 'MDN：ReadableStream', href: 'https://developer.mozilla.org/…' }]} />
 */
export default function ReadingList({ links }: ReadingListProps) {
  return (
    <ul className="mll-reading-list">
      {links.map(({ title, href }) => {
        const external = isExternalHref(href);
        const domain = linkDomain(href);
        return (
          <li key={href} className="mll-reading-list__item">
            {/* 外链由 Link 加上 target="_blank" 与 rel="noopener noreferrer" */}
            <Link href={href} className="mll-reading-list__link">
              {title}
              {external && (
                <>
                  <Icon name="external-link" size={14} className="mll-reading-list__icon" />
                  <span className="mll-visually-hidden">（在新标签页打开）</span>
                </>
              )}
            </Link>
            {domain && <span className="mll-reading-list__domain">{domain}</span>}
          </li>
        );
      })}
    </ul>
  );
}
