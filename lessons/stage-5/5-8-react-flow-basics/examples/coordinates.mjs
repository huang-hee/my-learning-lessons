import { getViewportForBounds } from '@xyflow/react';

// #region coordinate-math
const client = { x: 340, y: 200 };
const canvasOrigin = { x: 180, y: 120 };
const viewport = { x: 40, y: -20, zoom: 2 };

const inCanvas = {
  x: client.x - canvasOrigin.x,
  y: client.y - canvasOrigin.y,
};
const inFlow = {
  x: (inCanvas.x - viewport.x) / viewport.zoom,
  y: (inCanvas.y - viewport.y) / viewport.zoom,
};

console.log(`浏览器坐标 (${client.x}, ${client.y})`);
console.log(`画布内像素 (${inCanvas.x}, ${inCanvas.y})`);
console.log(`流程坐标 (${inFlow.x}, ${inFlow.y})`);
// #endregion coordinate-math

// #region back-to-screen
// 反过来：流程坐标 → 窗口坐标。flowToScreenPosition 做的就是这三步
const back = {
  x: inFlow.x * viewport.zoom + viewport.x + canvasOrigin.x,
  y: inFlow.y * viewport.zoom + viewport.y + canvasOrigin.y,
};
console.log(`换回浏览器坐标 (${back.x}, ${back.y})`);
// #endregion back-to-screen

// #region fit-limits
// 一张 4000 × 600 的图，放进 800 × 600 的画布，四周不留边
const graph = { x: 0, y: 0, width: 4000, height: 600 };
for (const minZoom of [0.5, 0.1]) {
  const { zoom } = getViewportForBounds(graph, 800, 600, minZoom, 2, 0);
  const seen = Math.min(graph.width, 800 / zoom);
  console.log(`minZoom ${minZoom}：缩到 ${zoom}，看得见 ${seen} / ${graph.width}`);
}
// #endregion fit-limits
