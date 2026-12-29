import { appendFileSync, existsSync, readFileSync, truncateSync } from 'node:fs';

interface Entry {
  op: 'add' | 'done';
  id: string;
}

/** 任务只追加写进一个文件，重启后把文件重放一遍 */
export class LocalQueue {
  readonly #path: string;
  readonly #known = new Set<string>();
  readonly #waiting = new Set<string>();

  constructor(path: string) {
    this.#path = path;
    const text = existsSync(path) ? readFileSync(path, 'utf8') : '';
    const complete = text.slice(0, text.lastIndexOf('\n') + 1);
    // 写到一半断电，最后一行不完整：截掉它，前面的照常使用
    if (complete.length < text.length) truncateSync(path, Buffer.byteLength(complete));
    for (const line of complete.split('\n').filter(Boolean)) {
      this.#apply(JSON.parse(line) as Entry);
    }
  }

  #apply({ op, id }: Entry): void {
    if (op === 'add') {
      this.#known.add(id);
      this.#waiting.add(id);
    } else {
      this.#waiting.delete(id);
    }
  }

  #write(entry: Entry): void {
    appendFileSync(this.#path, `${JSON.stringify(entry)}\n`);
    this.#apply(entry);
  }

  /** 同一个编号只收一次，返回这次有没有收下 */
  add(id: string): boolean {
    if (this.#known.has(id)) return false;
    this.#write({ op: 'add', id });
    return true;
  }

  done(id: string): void {
    this.#write({ op: 'done', id });
  }

  get waiting(): string[] {
    return [...this.#waiting];
  }
}
