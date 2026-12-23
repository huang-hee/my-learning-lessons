import { describe, expect, it } from 'vitest';
import { stubSource } from '../src/trivial/index.ts';

/** 起始代码和参考答案里相同的函数是现成给的，不能动；只改 target */
describe('stubSource', () => {
  it('TypeScript：函数、箭头函数、类方法改成返回空值，现成的函数不动', () => {
    const starter = `export function given(): number { return 1; }
export function target(items: string[]): string[] { return items; }
export const arrow = (x: number) => x + 1;
export class Box { constructor(private n: number) {} read(): number { return this.n; } }
`;
    const solution = `export function given(): number { return 1; }
export function target(items: string[]): string[] { return [...items]; }
export const arrow = (x: number) => x + 2;
export class Box { constructor(private n: number) {} read(): number { return this.n * 2; } }
`;
    const result = stubSource(starter, solution, '.ts');
    expect(result?.functions).toEqual(['target', 'arrow', 'read']);
    expect(result?.source).toContain('given(): number { return 1; }');
  });

  it('Go：多返回值声明零值再返回，单行函数、命名返回值也合法', () => {
    const starter = `package a
func New() *Store { return &Store{items: map[string]int{}} }
func (s *Store) Get(id string) (Item, error) {
	return Item{}, nil
}
func Named() (n int, err error) { return 1, nil }
func Table() map[string]int { return nil }
`;
    const result = stubSource(starter, undefined, '.go');
    expect(result?.functions).toEqual(['New', 'Store.Get', 'Named', 'Table']);
    expect(result?.source).toContain('var stub0 *Store; return stub0 };');
    expect(result?.source).toContain('var stub0 Item; var stub1 error; return stub0, stub1 };');
    expect(result?.source).toContain('var stub0 map[string]int; return stub0 };');
    expect(result?.source).toContain('if true { return };');
  });

  it('Java：按返回类型给空值，构造函数不动', () => {
    const starter = `class A {
  A(int n) { this.n = n; }
  int count() { return n; }
  String name() { return "x"; }
  void run() { go(); }
}
`;
    const result = stubSource(starter, undefined, '.java');
    expect(result?.functions).toEqual(['count', 'name', 'run']);
    expect(result?.source).toContain('A(int n) { this.n = n; }');
  });

  it('Rust：字符串里的花括号不算函数体', () => {
    const starter = `pub fn parse(s: &str) -> Option<u8> {
    let _ = "}{ fn fake() {";
    s.parse().ok()
}
`;
    expect(stubSource(starter, undefined, '.rs')?.functions).toEqual(['parse']);
  });

  it('没有要改的函数时返回 undefined', () => {
    const same = 'export function given(): number { return 1; }\n';
    expect(stubSource(same, same, '.ts')).toBeUndefined();
    expect(stubSource('export const PORT = 1;\n', 'export const PORT = 2;\n', '.ts')).toBe(
      undefined,
    );
  });
});
