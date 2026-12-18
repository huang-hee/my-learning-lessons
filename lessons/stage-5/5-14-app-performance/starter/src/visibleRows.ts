export const ROW_HEIGHT = 52;

export function visibleRows(total: number, scrollTop: number, viewportHeight: number) {
  void scrollTop;
  void viewportHeight;
  return { start: 0, end: total };
}
