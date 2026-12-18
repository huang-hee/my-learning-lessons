export interface MonitorState {
  pending: number;
  dropped: number;
  phase: 'idle' | 'sending' | 'retrying' | 'discarded';
}

interface Options {
  request?: typeof fetch;
  onChange?: (state: MonitorState) => void;
}

// #region monitor-state
export function createMonitor(_options: Options = {}) {
  void _options;

  function record(_name: string, _details?: unknown) {
    void _name;
    void _details;
  }

  // #region send
  async function flush() {}
  // #endregion send

  // #region dispose
  function dispose() {}

  return { record, flush, dispose };
}
// #endregion dispose
// #endregion monitor-state
