import { Component } from 'react';
import type { ReactNode } from 'react';

interface Props {
  /** 出错的区域名称，显示在提示里。 */
  area: string;
  children: ReactNode;
}

/** 渲染出错时只替换这一块，页面的其余部分照常使用。 */
export class ErrorBoundary extends Component<Props, { failed: boolean }> {
  override state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  override render() {
    if (!this.state.failed) return this.props.children;
    return (
      <section className="panel" role="alert">
        <h2>{this.props.area}显示出错</h2>
        <p className="muted">可以重新显示，或先使用其他功能。</p>
        <button type="button" onClick={() => this.setState({ failed: false })}>
          重新显示
        </button>
      </section>
    );
  }
}
