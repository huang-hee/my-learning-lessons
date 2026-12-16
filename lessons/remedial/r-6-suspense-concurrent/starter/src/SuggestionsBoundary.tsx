import { Component, type ErrorInfo, type ReactNode } from 'react';

export interface SuggestionsBoundaryProps {
  /** 值变了就清掉错误、重新渲染子树，通常传关键词 */
  resetKey: string;
  /** 点「重试」时先调用它（比如把失败的请求移出缓存），再重新渲染子树 */
  onRetry: () => void;
  children: ReactNode;
}

interface State {
  error: Error | null;
  resetKey: string;
}

/**
 * 错误边界：use 读到被拒绝的 Promise 时会把拒绝的原因抛出来，由最近的错误边界接住。
 * React 只有类组件能做错误边界。已经写好，不用改。
 */
export class SuggestionsBoundary extends Component<SuggestionsBoundaryProps, State> {
  override state: State = { error: null, resetKey: this.props.resetKey };

  static getDerivedStateFromError(error: unknown): Partial<State> {
    return { error: error instanceof Error ? error : new Error(String(error)) };
  }

  static getDerivedStateFromProps(
    props: SuggestionsBoundaryProps,
    state: State,
  ): Partial<State> | null {
    // 换了关键词就给子树一次重新加载的机会
    return props.resetKey === state.resetKey ? null : { error: null, resetKey: props.resetKey };
  }

  override componentDidCatch(error: Error, info: ErrorInfo): void {
    console.warn('建议加载失败', error, info.componentStack);
  }

  override render(): ReactNode {
    if (this.state.error) {
      return (
        <p className="suggestions-error" role="alert">
          {this.state.error.message}
          <button
            type="button"
            onClick={() => {
              this.props.onRetry();
              this.setState({ error: null });
            }}
          >
            重试
          </button>
        </p>
      );
    }
    return this.props.children;
  }
}
