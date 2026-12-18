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
