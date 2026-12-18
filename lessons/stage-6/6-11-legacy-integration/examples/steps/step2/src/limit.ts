// #region limit
export function createLimiter(now: () => number = () => performance.now()): () => number {
  const attempts: number[] = [];
  const windowMs = 1000;
  const capacity = 2;

  return () => {
    const current = now();
    while (attempts[0] !== undefined && attempts[0] + windowMs <= current) {
      attempts.shift();
    }
    const oldest = attempts[0];
    if (attempts.length >= capacity && oldest !== undefined) {
      return Math.ceil(oldest + windowMs - current);
    }

    attempts.push(current);
    return 0;
  };
}
// #endregion limit
