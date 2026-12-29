// 节点路径：段 *( "/" 段 )，段 = 节点id [ "[" 下标 "]" ]，如 read、batch[17]/check。

export interface NodePathSegment {
  id: string;
  /** 容器的第几轮，从 0 起 */
  index?: number;
}

const SEGMENT = /^([a-z][a-z0-9_]{0,31})(?:\[(0|[1-9][0-9]*)\])?$/;

/** 不是合规的节点路径时返回 undefined */
export function parseNodePath(path: string): NodePathSegment[] | undefined {
  const segments: NodePathSegment[] = [];
  for (const part of path.split('/')) {
    const [, id, index] = SEGMENT.exec(part) ?? [];
    if (id === undefined) return undefined;
    segments.push(index === undefined ? { id } : { id, index: Number(index) });
  }
  return segments;
}

export function formatNodePath(segments: readonly NodePathSegment[]): string {
  return segments.map(({ id, index }) => (index === undefined ? id : `${id}[${index}]`)).join('/');
}

/** 容器第 index 轮里的节点：iterationPath('batch', 17, 'check') 是 batch[17]/check */
export function iterationPath(container: string, index: number, id: string): string {
  return `${container}[${index}]/${id}`;
}

/** 节点在哪个容器的哪一轮里；最外层的节点返回 undefined */
export function containerOf(path: string): { container: string; index: number } | undefined {
  const segments = parseNodePath(path)?.slice(0, -1);
  const last = segments?.at(-1);
  if (segments === undefined || last?.index === undefined) return undefined;
  return {
    container: formatNodePath([...segments.slice(0, -1), { id: last.id }]),
    index: last.index,
  };
}
