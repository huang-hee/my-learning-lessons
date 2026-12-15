import RoadmapPage from '../../theme/pages/RoadmapPage.tsx';

export const frontmatter = {
  title: '学习路线',
  description: '12 个阶段与按需补课的先后关系、里程碑和完成进度',
  pageType: 'custom',
  search: false,
};

export default function Roadmap() {
  return <RoadmapPage />;
}
