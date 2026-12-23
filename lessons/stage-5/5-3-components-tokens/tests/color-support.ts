type Rgba = [red: number, green: number, blue: number, alpha: number];

/** 读 getComputedStyle 给出的颜色。认不出的写法返回 null */
export function parseColor(text: string): Rgba | null {
  if (text === 'transparent') return [0, 0, 0, 0];
  const hex = /^#([\da-f]{3}|[\da-f]{6})$/i.exec(text)?.[1];
  if (hex) {
    const full = hex.length === 3 ? [...hex].map((digit) => digit + digit).join('') : hex;
    const [red = 0, green = 0, blue = 0] = [0, 2, 4].map((at) =>
      Number.parseInt(full.slice(at, at + 2), 16),
    );
    return [red, green, blue, 1];
  }
  const numbers = /^rgba?\(([^)]*)\)$/i
    .exec(text)?.[1]
    ?.split(/[\s,/]+/)
    .filter(Boolean);
  if (!numbers || numbers.length < 3) return null;
  const [red = 0, green = 0, blue = 0, alpha = 1] = numbers.map((part) =>
    part.endsWith('%') ? Number.parseFloat(part) / 100 : Number(part),
  );
  return [red, green, blue, alpha];
}

function mix(front: Rgba, back: Rgba): Rgba {
  const alpha = front[3];
  const blend = (index: 0 | 1 | 2) => front[index] * alpha + back[index] * (1 - alpha);
  return [blend(0), blend(1), blend(2), 1];
}

/** 元素背后实际看到的颜色：半透明的底色和外层叠加，最外面按白色算 */
export function backdropOf(element: Element | null): Rgba {
  if (!element) return [255, 255, 255, 1];
  const own = readColor(getComputedStyle(element).backgroundColor || 'transparent');
  return own[3] >= 1 ? own : mix(own, backdropOf(element.parentElement));
}

export function readColor(text: string): Rgba {
  const color = parseColor(text);
  if (!color) {
    throw new Error(
      `判题算不出「${text}」是什么颜色\n期望：颜色写成十六进制或 rgb()\n实际：${text}`,
    );
  }
  return color;
}

export function luminance([red, green, blue]: Rgba): number {
  const [r = 0, g = 0, b = 0] = [red, green, blue].map((value) => {
    const channel = value / 255;
    return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function contrast(front: Rgba, back: Rgba): number {
  const values = [luminance(mix(front, back)), luminance(back)];
  return (Math.max(...values) + 0.05) / (Math.min(...values) + 0.05);
}

const sizes: Record<string, number> = { thin: 1, medium: 3, thick: 5 };
const toPixels = (text: string | undefined) =>
  sizes[text ?? ''] ?? (Number.parseFloat(text ?? '') || 0);

export interface Ring {
  width: number;
  color: string;
  ratio: number;
}

/** 控件外面（或里面）能看成一圈环的东西：outline，或者没有位移和模糊、靠扩展半径画出来的阴影 */
export function readRings(control: Element): { rings: Map<string, Ring>; detail: string } {
  const style = getComputedStyle(control);
  const { boxShadow, outlineColor, outlineOffset, outlineStyle, outlineWidth } = style;
  const outside = backdropOf(control.parentElement);
  const inside = backdropOf(control);
  const rings = new Map<string, Ring>();
  const add = (kind: string, width: number, color: string, back: Rgba) => {
    if (width <= 0 || !parseColor(color)) return;
    const ratio = contrast(readColor(color), back);
    rings.set(`${kind} ${width} ${color}`, { width, color, ratio });
  };

  const isOutline = !['', 'none', 'hidden', 'auto'].includes(outlineStyle);
  if (isOutline) {
    const back = toPixels(outlineOffset) < 0 ? inside : outside;
    add('outline', toPixels(outlineWidth), outlineColor || style.color, back);
  }
  // 颜色函数里也有逗号，只按括号外的逗号拆成多层
  for (const layer of boxShadow.split(/,(?![^()]*\))/)) {
    const parts: string[] = layer.match(/[\w-]+\([^()]*\)|\S+/g) ?? [];
    const lengths = parts.filter((part) => /^-?[\d.]/.test(part)).map(toPixels);
    const inset = parts.includes('inset');
    const paint = parts.find((part) => part !== 'inset' && !/^-?[\d.]/.test(part));
    const [x = 0, y = 0, blur = 0, spread = 0] = lengths;
    if (x !== 0 || y !== 0 || blur !== 0) continue;
    const color = !paint || paint.toLowerCase() === 'currentcolor' ? style.color : paint;
    add(inset ? 'inset' : 'shadow', spread, color, inset ? inside : outside);
  }
  const outline = isOutline ? `${outlineWidth} ${outlineStyle} ${outlineColor}` : '没有';
  return {
    rings,
    detail: `轮廓 ${outline}，阴影 ${!boxShadow || boxShadow.includes('none') ? '没有' : boxShadow}`,
  };
}

/** 聚焦以后多出来的那圈环里最清楚的一圈。说明写成一句话，放进判题结果 */
export function findRing(control: Element, before: ReadonlyMap<string, Ring>) {
  const { rings, detail } = readRings(control);
  const added = [...rings].filter(([key]) => !before.has(key)).map(([, ring]) => ring);
  const [best] = added
    .filter(({ width }) => width >= 2)
    .sort((left, right) => right.ratio - left.ratio);
  const [thin] = added;
  let found = `没有出现焦点环（${detail}）`;
  if (best) found = `焦点环 ${best.color}，${best.width} 像素，对比度 ${best.ratio.toFixed(2)}:1`;
  else if (thin) found = `焦点环只有 ${thin.width} 像素`;
  return { ok: (best?.ratio ?? 0) >= 3, found };
}
