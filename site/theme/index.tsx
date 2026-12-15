import { Layout as BaseLayout } from '@rspress/core/theme-original';
import { Head, usePage } from '@rspress/core/runtime';
import HomePage from './pages/HomePage.tsx';
import NotFoundPage from './pages/NotFoundPage.tsx';
import { LessonLayout } from './layout/LessonLayout.tsx';
import { TopBar } from './layout/TopBar.tsx';
import { SITE_TITLE } from './lib/data.ts';
import { resolveLessonContext } from './lib/lesson-frontmatter.ts';
import './styles/fonts.css';
import './styles/tokens.css';
import './styles/global.css';

/**
 * 主题入口：沿用框架的 Layout（负责 head、深浅色初始化等），
 * 用同名导出替换顶栏、文档页、首页和 404 的渲染。
 */
export function Nav() {
  const { page } = usePage();
  return <TopBar showMenu={page.pageType === 'doc' || page.pageType === 'doc-wide'} />;
}

export function DocLayout() {
  return <LessonLayout />;
}

export function HomeLayout() {
  return <HomePage />;
}

export function NotFoundLayout() {
  return <NotFoundPage />;
}

/**
 * 浏览器标题：框架给 custom 页面统一用站点名；课文只写课程编号、标题要从总表取。
 * 这两类页面在这里补上标题，其余页面沿用框架的结果。
 */
function PageTitle() {
  const { page } = usePage();
  const lesson = resolveLessonContext(page.frontmatter ?? {})?.lesson;
  const description = lesson
    ? `${lesson.title}：${lesson.summary}`
    : page.pageType === 'custom'
      ? page.frontmatter?.description
      : undefined;
  const title = lesson
    ? `${lesson.id} ${lesson.title}`
    : page.pageType === 'custom'
      ? (page.frontmatter?.title ?? page.title)
      : undefined;
  if (!title) return null;
  return (
    <Head>
      <title>{`${title} - ${SITE_TITLE}`}</title>
      {description && <meta name="description" content={description} />}
    </Head>
  );
}

export function Layout() {
  return (
    <>
      <BaseLayout />
      <PageTitle />
    </>
  );
}

export * from '@rspress/core/theme-original';
