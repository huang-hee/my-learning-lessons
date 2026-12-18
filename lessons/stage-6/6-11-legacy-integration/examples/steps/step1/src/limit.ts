export function createLimiter(_now?: () => number): () => number {
  void _now;
  return () => 0;
}
