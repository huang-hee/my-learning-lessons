export const ROW_HEIGHT = 52;
const OVERSCAN = 3;

export function visibleRows(total: number, scrollTop: number, viewportHeight: number) {
  const maxScroll = Math.max(0, total * ROW_HEIGHT - viewportHeight);
  const top = Math.max(0, Math.min(scrollTop, maxScroll));
  const firstVisible = Math.floor(top / ROW_HEIGHT);
  const afterLastVisible = Math.ceil((top + viewportHeight) / ROW_HEIGHT);
  return {
    start: Math.max(0, firstVisible - OVERSCAN),
    end: Math.min(total, afterLastVisible + OVERSCAN),
  };
}
