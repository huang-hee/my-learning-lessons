import { Link } from '@rspress/core/theme';
import { Icon } from '../../icons/Icon.tsx';
import './pages.css';

export interface BreadcrumbItem {
  label: string;
  /** 没有 href 的是当前页 */
  href?: string;
}

export function Breadcrumb({ items }: { items: readonly BreadcrumbItem[] }) {
  return (
    <nav className="mll-breadcrumb" aria-label="面包屑">
      <ol>
        {items.map((item, index) => (
          <li key={item.label}>
            {index > 0 && <Icon name="chevron-right" size={12} />}
            {item.href ? (
              <Link href={item.href}>{item.label}</Link>
            ) : (
              <span aria-current="page">{item.label}</span>
            )}
          </li>
        ))}
      </ol>
    </nav>
  );
}
