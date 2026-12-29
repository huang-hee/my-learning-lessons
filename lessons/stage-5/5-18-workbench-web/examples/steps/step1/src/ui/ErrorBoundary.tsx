// 只管显示出错的样子和重试，不知道有监控。练习里不用改。
import { Component, type ReactNode } from 'react';

type Props = { label: string; children: ReactNode };

export class ErrorBoundary extends Component<Props, { failed: boolean }> {
  override state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  override render() {
    if (!this.state.failed) return this.props.children;
    return (
      <p role="alert">
        {this.props.label}显示失败
        <button type="button" onClick={() => this.setState({ failed: false })}>
          重试
        </button>
      </p>
    );
  }
}
