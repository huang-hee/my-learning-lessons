// 课文正文的 MDX 组件映射：传给 DocContent，覆盖框架默认的标题、段落、代码块等
import { DocContent, Link } from '@rspress/core/theme';
import { Children, isValidElement, type ComponentProps, type ReactNode } from 'react';
import { CodeBlock, useInsideCodeBlock, type ShikiPreProps } from './CodeBlock.tsx';
import { isExternalHref } from './lesson-utils.ts';
import './prose.css';

const cx = (...names: (string | false | undefined)[]) => names.filter(Boolean).join(' ');

/** 框架的 rehype 插件给每个标题塞了一个 aria-hidden、tabIndex=-1 的「#」链接，键盘用不了，换成自己的 */
function isFrameworkAnchor(node: ReactNode): boolean {
  if (!isValidElement<{ className?: unknown }>(node)) return false;
  const { className } = node.props;
  return typeof className === 'string' && className.split(' ').includes('rp-header-anchor');
}

function makeHeading(Tag: 'h2' | 'h3' | 'h4') {
  function Heading({ id, className, children, ...rest }: ComponentProps<'h2'>) {
    const content = Children.toArray(children).filter((child) => !isFrameworkAnchor(child));
    return (
      <Tag
        id={id}
        className={cx('mll-heading', `mll-heading--${Tag}`, 'rp-toc-include', className)}
        {...rest}
      >
        {content}
        {id && (
          <a className="mll-heading__anchor" href={`#${id}`} aria-label="本节链接">
            #
          </a>
        )}
      </Tag>
    );
  }
  Heading.displayName = `Lesson${Tag.toUpperCase()}`;
  return Heading;
}

function Paragraph({ className, ...rest }: ComponentProps<'p'>) {
  return <p className={cx('mll-p', className)} {...rest} />;
}

function UnorderedList({ className, ...rest }: ComponentProps<'ul'>) {
  return <ul className={cx('mll-list', 'mll-list--bullet', className)} {...rest} />;
}

function OrderedList({ className, ...rest }: ComponentProps<'ol'>) {
  return <ol className={cx('mll-list', 'mll-list--ordered', className)} {...rest} />;
}

function ListItem({ className, ...rest }: ComponentProps<'li'>) {
  return <li className={cx('mll-list__item', className)} {...rest} />;
}

/** 站内链接交给框架的 Link 补路径前缀并走前端路由；外链新标签页打开并告诉读屏 */
function Anchor({ href, className, children, ...rest }: ComponentProps<'a'>) {
  if (className?.split(' ').includes('rp-header-anchor')) return null;
  if (!href)
    return (
      <a className={cx('mll-link', className)} {...rest}>
        {children}
      </a>
    );
  const external = isExternalHref(href);
  return (
    <Link href={href} className={cx('mll-link', className)} {...rest}>
      {children}
      {external && <span className="mll-visually-hidden">（在新标签页打开）</span>}
    </Link>
  );
}

function Strong({ className, ...rest }: ComponentProps<'strong'>) {
  return <strong className={cx('mll-strong', className)} {...rest} />;
}

/** 行内代码；代码块里的 code 也会走到这里，那时原样输出 */
function InlineCode({ className, ...rest }: ComponentProps<'code'>) {
  const inBlock = useInsideCodeBlock();
  return <code className={inBlock ? className : cx('mll-inline-code', className)} {...rest} />;
}

function Pre(props: ShikiPreProps) {
  return <CodeBlock {...props} />;
}

/** 长表格在自身区域内横向滚动：容器可聚焦，键盘也能滚 */
function Table({ className, ...rest }: ComponentProps<'table'>) {
  return (
    <div className="mll-table" role="region" aria-label="表格，可横向滚动" tabIndex={0}>
      <table className={cx('mll-table__table', className)} {...rest} />
    </div>
  );
}

function Blockquote({ className, ...rest }: ComponentProps<'blockquote'>) {
  return <blockquote className={cx('mll-blockquote', className)} {...rest} />;
}

function Hr({ className, ...rest }: ComponentProps<'hr'>) {
  return <hr className={cx('mll-hr', className)} {...rest} />;
}

/** 与 DocContent 的 components 参数同型，框架升级改了类型时这里会直接报错 */
type MdxComponents = NonNullable<ComponentProps<typeof DocContent>['components']>;

export const lessonMdxComponents: MdxComponents = {
  h2: makeHeading('h2'),
  h3: makeHeading('h3'),
  h4: makeHeading('h4'),
  p: Paragraph,
  ul: UnorderedList,
  ol: OrderedList,
  li: ListItem,
  a: Anchor,
  strong: Strong,
  code: InlineCode,
  pre: Pre,
  table: Table,
  blockquote: Blockquote,
  hr: Hr,
};
