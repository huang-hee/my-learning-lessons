import type { Report } from './events';

// #region project-event
export function toReport(_name: string, _details?: unknown): Report | undefined {
  void _name;
  void _details;
  return undefined;
}
// #endregion project-event

// #region attach-listeners
export function attachCapture(_record: (name: string, details?: unknown) => void): () => void {
  void _record;
  return () => {};
}
// #endregion attach-listeners
