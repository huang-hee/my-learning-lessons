import { Icon } from '../../icons/Icon.tsx';
import type { HomeAction, SiteProgress } from '../../lib/curriculum.ts';
import { lessonHref, ROADMAP_HREF } from '../../lib/data.ts';
import { ProgressMeter } from '../ui/ProgressMeter.tsx';
import { LinkButton } from './LinkButton.tsx';
import { homeActionNote, siteProgressLabel } from './page-logic.ts';
import './pages.css';

export interface HomeCTAProps {
  action: HomeAction;
  progress: SiteProgress;
  lastVisited: string | undefined;
}

/** 首页「从哪里开始」：开始学习 / 继续学习某一节 / 已完成全部上线课程（REQ-002） */
export function HomeCTA({ action, progress, lastVisited }: HomeCTAProps) {
  const note = homeActionNote(action, lastVisited);
  const meter = (
    <ProgressMeter
      className="mll-home-cta__meter"
      done={progress.done}
      published={progress.published}
      total={progress.total}
      label={siteProgressLabel(progress)}
      ariaLabel="全部课程学习进度"
    />
  );

  if (action.kind === 'start' || action.kind === 'continue') {
    return (
      <div className="mll-home-cta">
        <div className="mll-home-cta__actions">
          <LinkButton href={lessonHref(action.lesson)} icon="arrow-right">
            {action.kind === 'start' ? '开始学习' : '继续学习'}
            <span className="mll-visually-hidden">
              ：{action.lesson.id} {action.lesson.title}
            </span>
          </LinkButton>
          <LinkButton href={ROADMAP_HREF} variant="secondary">
            查看学习路线
          </LinkButton>
        </div>
        <p className="mll-home-cta__note">{note}</p>
        {meter}
      </div>
    );
  }

  return (
    <div className="mll-home-cta">
      {action.kind === 'allDone' && (
        <p className="mll-home-cta__done">
          <span className="mll-home-cta__done-icon" aria-hidden="true">
            <Icon name="check" size={14} />
          </span>
          已完成全部上线课程
        </p>
      )}
      <div className="mll-home-cta__actions">
        <LinkButton href={ROADMAP_HREF} variant="secondary" icon="map">
          查看学习路线
        </LinkButton>
      </div>
      <p className="mll-home-cta__note">{note}</p>
      {meter}
    </div>
  );
}
