import { LinkButton } from '../components/pages/LinkButton.tsx';
import { SiteFooter } from '../components/pages/SiteFooter.tsx';
import { ROADMAP_HREF } from '../lib/data.ts';
import './not-found.css';

export default function NotFoundPage() {
  return (
    <div className="mll-page mll-not-found">
      <main id="mll-main" className="mll-page__main mll-not-found__body" tabIndex={-1}>
        <div className="mll-not-found__content">
          <span className="mll-not-found__trace" aria-hidden="true">
            <span className="mll-not-found__dot" />
            <span className="mll-not-found__line" />
            <span className="mll-not-found__dot" />
            <span className="mll-not-found__line mll-not-found__line--broken" />
            <span className="mll-not-found__dot mll-not-found__dot--draft" />
          </span>
          <p className="mll-not-found__code">404</p>
          <h1 className="mll-page-title">这个页面不存在</h1>
          <p className="mll-page-lead">
            地址可能输错了，或者页面已经调整。可以回到首页，或者在学习路线里找要学的课程。
          </p>
          <div className="mll-page-actions mll-not-found__actions">
            <LinkButton href="/">回到首页</LinkButton>
            <LinkButton href={ROADMAP_HREF} variant="secondary" icon="map">
              查看学习路线
            </LinkButton>
          </div>
        </div>
      </main>
      <SiteFooter />
    </div>
  );
}
