import path from 'node:path';
import { defineConfig } from '@rspress/core';
import { loadCurriculum } from '@mll/curriculum/node';
import { curriculumPages } from './plugins/curriculum-pages.ts';
import remarkLessonCode from './plugins/remark-lesson-code.ts';
import { remarkSelfCheck } from './plugins/remark-self-check.ts';
import { shikiSourceLines } from './plugins/shiki-source-lines.ts';
import { guardThemeScript } from './plugins/theme-script-guard.ts';

const siteDir = import.meta.dirname;
const repoRoot = path.resolve(siteDir, '..');
const docDirectory = path.join(siteDir, 'docs');
// 课文作者组件：登记为全局组件，课文里不用 import
const authorComponents = [
  'Callout',
  'Quiz',
  'SelfCheck',
  'Command',
  'Figure',
  'ReadingList',
  'Note',
].map((name) => path.join(siteDir, 'theme/components/lesson/global', `${name}.tsx`));

// 构建时校验课程总表，不通过直接让构建失败
const curriculum = loadCurriculum();
// 深浅色开关：主题初始化脚本的改写要按同一个取值比对框架原文
const DARK_MODE = true;

export default defineConfig({
  root: docDirectory,
  base: '/my-learning-lessons/',
  // 站点地图协议要求完整地址：框架用它和 base 拼出 sitemap.xml 里的 <loc>
  siteOrigin: 'https://huang-hee.github.io',
  lang: 'zh',
  title: '全栈 Agent 工程师教程',
  description: '由浅入深的中文图文课程：流式 Agent 界面、Node.js、Python、Agent 与 RAG、部署交付',
  icon: '/favicon.svg',
  llms: false,
  // 路线图、阶段页等由主题按总表渲染，不用框架的自动侧边栏和导航
  themeConfig: {
    darkMode: DARK_MODE,
    enableContentAnimation: false,
    enableAppearanceAnimation: false,
    enableScrollToTop: false,
  },
  // 界面文案：站点只有中文，en 一栏只为满足类型
  i18nSource: {
    searchPlaceholderText: { zh: '搜索课程和正文', en: '搜索课程和正文' },
    searchNoResultsText: { zh: '没有找到相关内容', en: '没有找到相关内容' },
    searchSuggestedQueryText: { zh: '换个关键词试试', en: '换个关键词试试' },
    searchPanelCancelText: { zh: '关闭', en: '关闭' },
    outlineTitle: { zh: '本页目录', en: '本页目录' },
  },
  search: {
    codeBlocks: true,
  },
  route: {
    // 配图源文件、草稿、以下划线开头的文件不生成页面
    exclude: ['**/assets/**', '**/_*'],
  },
  markdown: {
    remarkPlugins: [
      [remarkLessonCode, { repoRoot, docDirectory }],
      // 自测组的补课编号必须在总表里，写错时构建失败
      [remarkSelfCheck, { curriculum }],
    ],
    image: { checkDeadImages: true },
    globalComponents: authorComponents,
    shiki: { transformers: [shikiSourceLines()] },
  },
  // 配图放大由 Figure 组件自己实现
  mediumZoom: false,
  plugins: [
    curriculumPages({
      curriculum,
      pagesDir: path.join(siteDir, 'theme/pages'),
      docDirectory,
    }),
  ],
  builderConfig: {
    html: {
      // 禁用本地存储时框架的主题初始化脚本会抛错：构建时改写为容错版本，框架升级后对不上就报错
      tags: [guardThemeScript(DARK_MODE)],
    },
    source: {
      // 工作区包以 .ts 源码对外，需要和站点代码一起编译
      include: [path.join(repoRoot, 'packages')],
    },
  },
});
