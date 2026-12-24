import { spawnSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { beforeAll, describe, expect, it, onTestFinished } from 'vitest';
import { describeCompileFailure, describeCopiedLocks, type GoSource } from '../src/go-compile.ts';
import { describeCase, parseGoCases } from '../src/go-output.ts';
import { checkTool } from '../src/toolchain.ts';
import { runJudgeScript } from './judge-fixture.ts';

function source(files: Record<string, string> = {}, untouched: string[] = []): GoSource {
  return {
    module: 'lesson/jobs',
    display: 'workspace/10.1/',
    files: new Map(Object.entries(files)),
    untouched: new Set(untouched),
  };
}

const SOURCE = source();

describe('parseGoCases', () => {
  it('按书写顺序读取测试函数和要求', () => {
    expect([...parseGoCases('{"TestB":"第二条","TestA":"第一条"}')]).toEqual([
      ['TestB', '第二条'],
      ['TestA', '第一条'],
    ]);
  });

  it('不是合法 JSON 时说明是判题代码的问题', () => {
    expect(() => parseGoCases('{')).toThrow('tests/cases.json 有问题');
  });
});

describe('describeCompileFailure', () => {
  it.each([
    ['./jobs.go:5:2: declared and not used: total', '第 5 行', 'total'],
    ['jobs.go:3:8: "os" imported and not used', '第 3 行', 'os'],
    ['./jobs.go:9:1: missing return', '第 9 行', 'return'],
  ])('常见错误附上中文说明和编译器原文：%s', (line, place, word) => {
    const failure = describeCompileFailure(`# lesson/jobs\n${line}\n`, SOURCE);
    expect(failure?.message).toContain('编译没通过');
    expect(failure?.actual).toContain(`workspace/10.1/jobs.go ${place}`);
    expect(failure?.actual).toContain(word);
    expect(failure?.actual).toContain('编译器原文');
  });

  it('只有判题代码报错时，说明名字或类型和判题对不上，同样的错误只写一次', () => {
    const failure = describeCompileFailure(
      './grade_test.go:8:2: undefined: Add\n./grade_test.go:9:2: undefined: Add\n',
      SOURCE,
    );
    expect(failure?.message).toContain('你的代码自己能编译');
    expect(failure?.actual?.match(/编译器原文/g)).toHaveLength(1);
  });

  it('go.mod 写错时单独说明', () => {
    const failure = describeCompileFailure(
      'go: cannot load module . listed in go.work file: errors parsing go.mod:\ngo.mod:3: unknown directive: goo\n',
      SOURCE,
    );
    expect(failure?.message).toContain('go.mod 写错了');
  });
});

describe('编译错误的中文说明', () => {
  const HEAD = 'package jobs\n\n';
  const note = (text: string, line = '') =>
    describeCompileFailure(`./jobs.go:3:2: ${text}\n`, source({ 'jobs.go': HEAD + line }))?.actual;

  it.each([
    [
      'cannot use s (variable of struct type Mem) as Store value in return statement: Mem does not implement Store (method Get has pointer receiver)',
      '返回 *Mem',
    ],
    [
      'cannot use x (variable of type X) as Store value in assignment: X does not implement Store (missing method Put)\n\t\thave put(Note)\n\t\twant Put(Note)',
      '但有 put',
    ],
    [
      'cannot use x (variable of type X) as Store value in assignment: X does not implement Store (wrong type for method Put)\n\t\thave Put(Note)\n\t\twant Put(Note) error',
      '需要 Put(Note) error',
    ],
    ['append(xs, 1) (value of type []int) is not used', 'xs = append(xs, x)'],
    ['a == 1 (untyped bool value) is not used', '要赋值就写一个 ='],
    ['unknown field Titel in struct literal of type Note', '没有字段 Titel'],
    ['unknown field title in struct literal of type Note, but does have Title', '区分大小写'],
    [
      'n.title undefined (type Note has no field or method title, but does have field Title)',
      'Title',
    ],
    ['s.Put undefined (type *Store is pointer to interface, not interface)', '接口不用再取指针'],
    ['undefined: strings.split', '大写开头'],
    ['undefined: strings.split (but have Split)', '但有 Split'],
    ['cannot use nil as string value in return statement', '零值 ""'],
    ['cannot use nil as Note value in return statement', '零值 Note{}'],
    ['non-boolean condition in if statement', 'err != nil'],
    ['cannot use "x" (untyped string constant) as int value in assignment', '需要 int'],
    ['cannot use p (variable of type *Note) as Note value in assignment', '写 *p'],
    ['cannot use n (variable of struct type Note) as *Note value in assignment', '写 &n'],
    ['too many return values\n\thave (int, error)\n\twant (int)', '现在是 (int, error)'],
    ['cannot assign to s[0] (neither addressable nor a map index expression)', '[]byte'],
    ['invalid operation: cannot index p (variable of type *[]int)', '(*p)[i]'],
    ['invalid argument: cannot make Note; type must be slice, map, or channel', 'Note{}'],
    ['invalid argument: cannot make Note: type must be slice, map, or channel', 'Note{}'],
    ['expression in defer must be function call', '别忘了最后的括号'],
    ['invalid recursive type Node', '*Node'],
  ])('%s', (text, expected) => {
    expect(note(text)).toContain(expected);
  });

  it.each([
    ['while x < 3 {', 'syntax error: unexpected name x at end of statement', '没有 while'],
    ['x := a > 1 ? 1 : 2', "invalid character U+003F '?'", '三元'],
    ["s := 'abc'", 'more than one character in rune literal', '双引号'],
    ['x := 1；', "invalid character U+FF1B '；' in identifier", '中文标点'],
    ['else {', 'syntax error: else must be: unexpected else, expected }', '} else {'],
    ['for (i := 0; i < 3; i++) {', 'syntax error: expected for loop condition', '不加圆括号'],
    ['x := 1', 'syntax error: non-declaration statement outside function body', 'var x = 1'],
    ['x == 1 (', 'syntax error: 编译器新增的说法', '语法错误'],
  ])('语法错误按写错的那一行说明：%s', (line, text, expected) => {
    expect(note(text, line)).toContain(expected);
  });

  it.each([
    [
      'range over maps.Keys(m) (value of func type iter.Seq[string]) permits only one iteration variable',
      '每次只给一个值',
    ],
    ['[]int{…} (value of type []int) is not constant', '改用 var'],
    ['select case must be send or receive (possibly with assignment)', 'case out <- x:'],
    ['undefined: throw', '返回 error'],
    ['undefined: null', '写 nil'],
    [
      'unknown field Title in struct literal of type notes.Note, but does have unexported title',
      'notes.Note 没有字段 Title，但有 title：Go 区分大小写',
    ],
  ])('其他语言的写法和常见笔误：%s', (text, expected) => {
    expect(note(text)).toContain(expected);
  });

  it.each([
    ['return a === 1', 'syntax error: unexpected =, expected expression', '没有 ===、!=='],
    ['for r of records {', 'syntax error: unexpected name of, expected {', 'range'],
    [
      'for (const r of rs) {',
      'syntax error: unexpected keyword const, expected expression',
      'range',
    ],
    ['for _, r := rs {', 'syntax error: cannot use _, r := rs as value', '少了 range'],
    ['throw new Error("x")', 'syntax error: unexpected name new at end of statement', '返回 error'],
    ['x := await g()', 'syntax error: unexpected name g at end of statement', '没有 async'],
  ])('前端常见的写法：%s', (line, text, expected) => {
    expect(note(text, line)).toContain(expected);
  });

  it('try 的错误报在它的下一行，也认得出来', () => {
    const text =
      './jobs.go:4:6: syntax error: unexpected newline in composite literal; possibly missing comma or }\n';
    const failure = describeCompileFailure(
      text,
      source({ 'jobs.go': 'package jobs\nfunc f() {\n\ttry {\n\t\tg()\n\t} catch (e) {}\n}' }),
    );
    expect(failure?.actual).toContain('没有 try / catch');
  });

  it.each([
    ['return', 'return g()', 4],
    ['if', 'if g() != nil {', 4],
    ['var', 'var x int', 4],
    ['前面有空行和注释', '// 说明\n\n\n\t\tfor {', 7],
  ])('try 花括号里第一句是关键字时，也说没有 try：%s', (_, first, line) => {
    const failure = describeCompileFailure(
      `./jobs.go:${line + 1}:3: syntax error: unexpected keyword x, expected expression\n./jobs.go:9:4: syntax error: unexpected name catch after top level declaration\n`,
      source({
        'jobs.go': `package jobs\n\nfunc f() error {\n\ttry {\n\t\t${first}\n\t} catch (e) {}\n}`,
      }),
    );
    expect(failure?.actual).toContain('没有 try / catch');
    expect(failure?.actual).not.toContain('有没有少括号');
  });

  it.each([
    ['undefined: try', 'try', '没有 try / catch'],
    ['undefined: catch', 'catch(e)', '没有 try / catch'],
    ['syntax error: unexpected { at end of statement', '} finally {', 'defer'],
  ])('try 单独一行、catch、finally 也认得：%s', (text, line, expected) => {
    expect(note(text, line)).toContain(expected);
  });

  describe('几处错误的先后', () => {
    const code = [
      'package jobs',
      'import "fmt"',
      'func forward(in, out chan int) {',
      '\tfor event := range in {',
      '\t\tselect {',
      '\t\tcase out = event:',
      '\t\t}',
      '\t}',
      '}',
      'func other() {',
      '\tn := 1',
      '}',
    ].join('\n');
    const failure = describeCompileFailure(
      [
        './jobs.go:2:8: "fmt" imported and not used',
        './jobs.go:4:6: declared and not used: event',
        './jobs.go:6:8: select case must be send or receive (possibly with assignment)',
        './jobs.go:11:2: declared and not used: n',
        '',
      ].join('\n'),
      source({ 'jobs.go': code }),
    );
    const items = failure?.actual?.split('\n').filter((line) => !line.startsWith('  ')) ?? [];

    it('没有用到排在其他错误后面', () => {
      expect(failure?.message).toContain('4 处错误，先从第一处改起');
      expect(items.map((item) => /第 (\d+) 行/.exec(item)?.[1])).toEqual(['6', '2', '4', '11']);
    });

    it('同一个函数里有别的错误时，说明是连带的，不叫人删', () => {
      expect(items[2]).toContain('多半是第 6 行的错误引起的');
      expect(items[2]).not.toContain('删掉');
      expect(items[3]).toContain('删掉');
    });

    it('只有没有用到时，照常说明', () => {
      expect(note('declared and not used: event')).toContain('用上它，或者删掉');
    });
  });

  it('没改过的文件里连带出来的错误不逐条列出', () => {
    const failure = describeCompileFailure(
      './main.go:8:6: run redeclared in this block\n\t./jobs.go:3:6: other declaration of run\n./main.go:5:12: run() (no value) used as value\n',
      source({ 'jobs.go': 'package jobs\n\nfunc run() {}', 'main.go': '' }, ['main.go']),
    );
    expect(failure?.message).toContain('1 处错误');
    expect(failure?.actual).toMatch(/^workspace\/10\.1\/jobs\.go 第 3 行：run 重复声明了/);
    expect(failure?.actual).toContain('连带');
    expect(failure?.actual).not.toContain('没有返回值');
  });

  it('同一个文件里语法错误只留第一条', () => {
    const failure = describeCompileFailure(
      './jobs.go:3:2: syntax error: unexpected name x\n./jobs.go:5:1: syntax error: unexpected }\n',
      SOURCE,
    );
    expect(failure?.message).toContain('1 处错误');
  });
});

describe('go vet 没通过', () => {
  const vet = (text: string, line = '') =>
    describeCompileFailure(
      `# lesson/jobs\n# [lesson/jobs]\n./jobs.go:3:2: ${text}\n`,
      source({ 'jobs.go': `package jobs\n\n${line}` }),
    );

  it('不说成编译没通过，让人运行 go vet 而不是 go build', () => {
    const failure = vet(
      'second argument to errors.As must be a non-nil pointer to either a type that implements error, or to any interface type',
      'errors.As(err, field)',
    );
    expect(failure?.message).toContain('能编译');
    expect(failure?.message).not.toContain('编译没通过');
    expect(failure?.expected).toContain('go vet ./...');
    expect(failure?.expected).not.toContain('go build');
    expect(failure?.actual).toMatch(/^workspace\/10\.1\/jobs\.go 第 3 行：.*少了 &/);
  });

  it.each([
    [
      'errorsas',
      'second argument to errors.As must be a non-nil pointer to either a type that implements error, or to any interface type',
      'errors.As(err, &field)',
      '指针类型',
    ],
    ['errorsas', 'second argument to errors.As should not be *error', '', '具体的错误类型'],
    [
      'printf',
      'fmt.Sprintf format %v with arg e causes recursive (lesson/v.V).Error method call',
      '',
      '再次调用 Error',
    ],
    [
      'printf',
      'fmt.Sprint arg e causes recursive call to (*lesson/v.V).String method',
      '',
      '再次调用 String',
    ],
    ['printf', 'fmt.Printf format %d has arg "a" of wrong type string', '', '%d 和参数'],
    ['printf', 'fmt.Errorf format %w has arg "a" of wrong type string', '', '%w 只接受 error'],
    ['printf', 'fmt.Printf format %d reads arg #2, but call has 1 arg', '', '占位符比参数多'],
    ['printf', 'fmt.Printf call needs 1 arg but has 2 args', '', '参数比占位符多'],
    ['printf', 'fmt.Printf call has arguments but no formatting directives', '', '没有占位符'],
    ['printf', 'fmt.Printf format %z has unknown verb z', '', '没有 %z'],
    ['printf', 'fmt.Printf format %\n has unknown verb \n', '', '%%'],
    [
      'printf',
      'fmt.Println call has possible Printf formatting directive %d',
      '',
      '改用 fmt.Printf',
    ],
    ['printf', 'fmt.Println arg list ends with redundant newline', '', '自己会换行'],
    ['printf', 'fmt.Sprintf does not support error-wrapping directive %w', '', 'fmt.Errorf'],
    ['printf', 'fmt.Println arg f is a func value, not called', '', '少了括号'],
    ['printf', 'non-constant format string in call to fmt.Printf', '', '"%s"'],
    ['atomic', 'direct assignment to atomic value', '', '不用再赋值'],
    ['bools', 'suspect or: x != 1 || x != 2', '', '永远成立'],
    ['bools', 'suspect and: x == 1 && x == 2', '', '永远不成立'],
    ['bools', 'redundant or: x == 1 || x == 1', '', '两边一样'],
    [
      'ifaceassert',
      'impossible type assertion: no type can implement both io.Reader and lesson/v.A (conflicting types for Read method)',
      '',
      '不可能成功',
    ],
    ['nilfunc', 'comparison of function f == nil is always false', '', '少了调用的括号'],
    [
      'stringintconv',
      'conversion from int to string yields a string of one rune, not a string of digits',
      '',
      'strconv.Itoa',
    ],
    [
      'tests',
      "Testfoo has malformed name: first letter after 'Test' must not be lowercase",
      '',
      '不会运行',
    ],
    ['tests', 'ExampleBar refers to unknown identifier: Bar', '', '没有 Bar'],
    ['stdversion', 'strings.SplitSeq requires go1.24 or later (module is go1.23)', '', 'go1.24'],
    ['slog', 'call to slog.Info missing a final value', '', '成对'],
  ])('%s 的报告有中文说明：%s', (_, text, line, expected) => {
    const failure = vet(text, line);
    expect(failure?.message).toContain('go vet');
    expect(failure?.actual).toContain(expected);
    expect(failure?.actual).toContain('go vet 原文');
  });

  it('同时有编译错误时先说编译错误', () => {
    const failure = describeCompileFailure(
      '# lesson/jobs\n./jobs.go:9:9: missing return\n# [lesson/jobs]\n./jobs.go:3:2: direct assignment to atomic value\n',
      SOURCE,
    );
    expect(failure?.message).toContain('编译没通过：你的代码有 1 处错误');
  });
});

describe('编译错误指到学习者该改的文件', () => {
  const files = {
    'cmd/demo/main.go': 'package main\n',
    'notes.go': [
      'package notes',
      'type MemoryStore struct{}',
      'func NewMemoryStore() MemoryStore { return MemoryStore{} }',
      'func (s *MemoryStore) Get(id string) {}',
      'func Rename(id string, store Store) {}',
      'func (s *MemoryStore) written() {}',
    ].join('\n'),
  };
  const explain = (text: string) =>
    describeCompileFailure(text, source(files, ['cmd/demo/main.go']));

  it.each([
    [
      '方法在指针上，构造函数返回了值',
      'cannot use notes.NewMemoryStore() (value of struct type notes.MemoryStore) as notes.Store value in argument to run: notes.MemoryStore does not implement notes.Store (method Get has pointer receiver)',
      3,
    ],
    [
      '参数顺序写反',
      'cannot use store (variable of interface type notes.Store) as string value in argument to notes.Rename',
      5,
    ],
    [
      '方法名小写',
      'a.Written undefined (type *notes.MemoryStore has no field or method Written, but does have unexported method written)',
      6,
    ],
  ])('错误报在没改过的文件里：%s', (_, text, line) => {
    const failure = explain(`cmd/demo/main.go:37:11: ${text}\n`);
    expect(failure?.message).toContain('报错的文件你没有改过');
    expect(failure?.actual).toMatch(new RegExp(`^workspace/10\\.1/notes\\.go 第 ${line} 行`));
    expect(failure?.actual).toContain('报错的位置是 workspace/10.1/cmd/demo/main.go 第 37 行');
  });

  it('错误报在判题代码里时，也指到学习者的声明', () => {
    const failure = explain(
      './grade_test.go:9:2: not enough arguments in call to Rename\n\thave (string)\n\twant (string, Store)\n',
    );
    expect(failure?.actual).toMatch(/^workspace\/10\.1\/notes\.go 第 5 行/);
  });

  it.each([
    './grade_test.go:9:6: put redeclared in this block\n\t./notes.go:7:6: other declaration of put\n',
    './notes.go:7:6: put redeclared in this block\n\t./grade_test.go:9:6: other declaration of put\n',
    './notes.go:7:6: put already declared through import of package put ("a/put")\n\t./grade_test.go:9:6: other declaration of put\n',
  ])('名字和判题代码重复时只说这一件事：%s', (text) => {
    const failure = explain(`${text}./grade_test.go:20:2: not enough arguments in call to put\n`);
    expect(failure?.message).toContain('你的写法没有错');
    expect(failure?.actual).toBe('workspace/10.1/notes.go 第 7 行：put 这个名字判题代码也在用');
  });
});

describe('运行时错误的说明', () => {
  const files = {
    'notes.go': [
      'package notes',
      'func NewAudit(inner Store) *Audit {',
      '\treturn &Audit{}',
      '}',
    ].join('\n'),
  };
  const run = (output: string, copied: string[] = []) =>
    describeCase('要求', { output, code: 2 } as never, source(files), [], copied);

  it('fatal error 不说成 panic', () => {
    const result = run('fatal error: concurrent map writes\n');
    expect(result.message).toContain('不是 panic');
    expect(result.expected).toBe('正常运行结束');
  });

  it('栈溢出时说明谁在调用自己', () => {
    const frame = (line: number) =>
      `lesson/jobs.(*Audit).Put(0x1, {0x2, 0x3})\n\tlesson/jobs/notes.go:${line} +0x1 fp=0x1 sp=0x2 pc=0x3\n`;
    const result = run(
      `fatal error: stack overflow\n\nruntime stack:\n\ngoroutine 7 gp=0x1 m=0 mp=0x1 [running]:\n${frame(2)}${frame(3)}${frame(3)}\n`,
    );
    expect(result.message).toContain('Put 一直在调用自己');
    expect(result.actual).toContain('notes.go 第 3 行');
  });

  const nil = (call: string, file: string) =>
    run(
      `panic: runtime error: invalid memory address or nil pointer dereference\n\ngoroutine 5 [running]:\n${call}(0x1)\n\t${file} +0x1\n\n`,
    );

  it('嵌入的字段没有赋值时指到构造函数', () => {
    const result = nil('lesson/jobs.(*Audit).Get', '<autogenerated>:1');
    expect(result.message).toContain('来自嵌入的字段');
    expect(result.actual).toContain('notes.go 第 2 行');
  });

  it('Error 方法里的空指针说明是接口里装着空指针', () => {
    const result = nil('lesson/jobs.(*idError).Error', 'lesson/jobs/notes.go:3');
    expect(result.message).toContain('空的 *idError');
  });

  const access = (kind: string, by: string, ...frames: [string, string][]) =>
    `${kind} at 0x01 by ${by}:\n${frames.map(([call, at]) => `  ${call}()\n      ${at} +0x1\n`).join('')}\n`;
  const created = (by: string, call: string, at: string) =>
    `${by[0]!.toUpperCase()}${by.slice(1)} (running) created at:\n  ${call}()\n      ${at} +0x1\n\n`;
  const race = (...sections: string[]) =>
    `WARNING: DATA RACE\n${sections.join('')}==================\n`;
  const MERGE = 'lesson/jobs.Merge';
  const at = (line: number) => `lesson/jobs/notes.go:${line}`;
  const chanRace = race(
    access(
      'Write',
      'goroutine 9',
      ['runtime.recvDirect', 'runtime/chan.go:405'],
      [`${MERGE}.func1`, at(3)],
    ),
    access(
      'Previous read',
      'goroutine 10',
      ['runtime.chansend1', 'runtime/chan.go:162'],
      [`${MERGE}.func1`, at(2)],
    ),
    created('goroutine 9', MERGE, at(1)),
    created('goroutine 10', MERGE, at(1)),
  );

  it.each([
    ['send on closed channel', '往已经关闭的 channel 里发送'],
    ['close of closed channel', '关闭了两次'],
    ['sync: negative WaitGroup counter', 'Done 比 Add 多'],
    ['sync: WaitGroup is reused before previous Wait has returned', 'WaitGroup'],
    ['assignment to entry in nil map', 'map 还是 nil'],
  ])('同时有竞态报告和 panic 时，按 panic 的原因说：%s', (panic, expected) => {
    const result = run(
      `${chanRace}panic: ${panic}\n\ngoroutine 10 [running]:\n${MERGE}.func1()\n\tlesson/jobs/notes.go:2 +0x1\n\n`,
    );
    expect(result.message).toContain(expected);
    expect(`${result.message}${result.expected}`).not.toContain('加锁');
    expect(result.actual).toContain('notes.go 第 2 行');
  });

  it('越界这类 panic 可能是竞态造成的，先说竞态，也写出 panic', () => {
    const plain = race(
      access('Write', 'goroutine 9', [`${MERGE}.func1`, at(3)]),
      access('Previous read', 'goroutine 10', [`${MERGE}.func1`, at(2)]),
    );
    const result = run(`${plain}panic: runtime error: index out of range [3] with length 3\n\n`);
    expect(result.message).toContain('数据竞争');
    expect(result.expected).toContain('加锁');
    expect(result.actual).toContain('index out of range');
  });

  it('channel 的竞态说明关闭早了，写出关闭和发送的位置', () => {
    const result = run(chanRace);
    expect(result.message).toContain('channel 就被关闭了');
    expect(`${result.message}${result.expected}`).not.toContain('加锁');
    expect(result.actual).toContain('关闭：workspace/10.1/notes.go 第 3 行');
    expect(result.actual).toContain('发送：workspace/10.1/notes.go 第 2 行');
  });

  it('WaitGroup 的竞态指到写在 goroutine 里的 Add', () => {
    const output = race(
      access('Write', 'goroutine 8', ['runtime.racewrite', '<autogenerated>:1']),
      access('Previous read', 'goroutine 10', ['runtime.raceread', '<autogenerated>:1']),
      created('goroutine 10', MERGE, at(4)),
    );
    const code = [
      'func Merge() {',
      '\tvar wg sync.WaitGroup',
      '\tvar running atomic.Int64',
      '\tgo func() {',
      '\t\twg.Add(1)',
      '\t\tdefer wg.Done()',
      '\t}()',
      '\tgo func() {',
      '\t\trunning.Add(1)',
      '\t}()',
    ].join('\n');
    const result = describeCase(
      '要求',
      { output, code: 66 } as never,
      source({ 'notes.go': code }),
      [],
    );
    expect(result.message).toContain('wg.Wait 没有等到');
    expect(result.expected).toContain('go 语句的前面');
    expect(result.actual).toContain('notes.go 第 5 行');
    expect(result.actual).not.toContain('第 9 行');
  });

  it('map 的竞态说明 map 不能同时读写', () => {
    const top: [string, string] = [
      'runtime.mapassign_faststr',
      'internal/runtime/maps/runtime_faststr.go:120',
    ];
    const result = run(
      race(
        access('Write', 'goroutine 9', top, [`${MERGE}.func1`, at(3)]),
        access('Previous write', 'goroutine 10', top, [`${MERGE}.func1`, at(3)]),
      ),
    );
    expect(result.message).toContain('同一个 map');
    expect(result.actual).toBe('两个 goroutine 都在写：workspace/10.1/notes.go 第 3 行');
  });

  it('函数和它启动的 goroutine 竞争时，说明没有等它结束', () => {
    const result = run(
      race(
        access('Write', 'goroutine 9', [`${MERGE}.func1`, at(3)]),
        access(
          'Previous read',
          'goroutine 8',
          [MERGE, at(4)],
          ['lesson/jobs.TestX', 'lesson/jobs/grade_test.go:9'],
        ),
        created('goroutine 9', MERGE, at(2)),
        created('goroutine 8', 'lesson/jobs.TestX', 'lesson/jobs/grade_test.go:8'),
      ),
    );
    expect(result.message).toContain('没有等');
    expect(result.expected).toContain('wg.Wait');
  });

  it('两个 goroutine 本来就同时运行、写同一个对象时，说明要加锁，不说没有等', () => {
    const write = (caller: [string, string]): [string, string][] => [
      ['bufio.(*Writer).Flush', 'bufio/bufio.go:654'],
      ['net/http.(*response).FlushError', 'net/http/server.go:1789'],
      ['lesson/jobs.(*Audit).Put', at(3)],
      caller,
    ];
    const chat = 'lesson/jobs.(*api).chat';
    const result = run(
      race(
        access('Read', 'goroutine 18', ...write([`${chat}.func2`, at(2)])),
        access('Previous write', 'goroutine 13', ...write([chat, at(4)])),
        created('goroutine 18', chat, at(1)),
        created('goroutine 13', 'net/http.(*Server).Serve', 'net/http/server.go:3608'),
      ),
    );
    expect(result.message).toContain('数据竞争');
    expect(result.message).not.toContain('没有等');
    expect(result.expected).toContain('加锁');
    expect(result.expected).not.toContain('wg.Wait');
    expect(result.actual).toContain('notes.go 第 1 行');
  });

  it.each([
    ['启动它的函数也在写', 'Write', 'Previous write'],
    ['goroutine 只是读', 'Read', 'Previous write'],
  ])('%s时，不断定是没有等', (_, inside, outside) => {
    const result = run(
      race(
        access(inside, 'goroutine 9', [`${MERGE}.func1`, at(3)]),
        access(outside, 'goroutine 8', [MERGE, at(4)]),
        created('goroutine 9', MERGE, at(2)),
        created('goroutine 8', 'lesson/jobs.TestX', 'lesson/jobs/grade_test.go:8'),
      ),
    );
    expect(result.expected).toContain('加锁');
    expect(result.message).not.toContain('没有等');
  });

  it('启动它的函数经过标准库去读结果时，两种可能都说', () => {
    const result = run(
      race(
        access('Write', 'goroutine 9', [`${MERGE}.func1`, at(3)]),
        access(
          'Previous read',
          'goroutine 8',
          ['strings.Join', 'strings/strings.go:9'],
          [MERGE, at(4)],
        ),
        created('goroutine 9', MERGE, at(2)),
        created('goroutine 8', 'lesson/jobs.TestX', 'lesson/jobs/grade_test.go:8'),
      ),
    );
    expect(result.expected).toContain('加锁');
    expect(result.expected).toContain('wg.Wait');
  });

  it('两边都在判题代码里时，指到练习里启动 goroutine 的那一行', () => {
    const grade: [string, string] = ['lesson/jobs.TestX', 'lesson/jobs/grade_test.go:9'];
    const result = run(
      race(
        access('Write', 'goroutine 9', grade),
        access('Previous read', 'goroutine 8', grade),
        created('goroutine 9', MERGE, at(2)),
        created('goroutine 8', ...grade),
      ),
    );
    expect(result.message).toContain('没有等');
    expect(result.actual).toContain('notes.go 第 2 行');
    expect(result.actual).not.toContain('判题代码里');
  });

  it('只有一边在判题代码里、又不是练习启动的 goroutine 时，说明内部数据交了出去', () => {
    const result = run(
      race(
        access('Write', 'goroutine 9', ['lesson/jobs.(*Audit).Put', at(3)]),
        access('Previous read', 'main goroutine', [
          'lesson/jobs.TestX',
          'lesson/jobs/grade_test.go:9',
        ]),
        created('goroutine 9', 'lesson/jobs.TestX', 'lesson/jobs/grade_test.go:8'),
      ),
    );
    expect(result.message).toContain('同一份');
    expect(result.expected).toContain('复制一份');
  });

  it.each([
    [
      '隔了一层',
      'lesson/jobs.RunTool',
      '\tlesson/jobs/notes.go:3 +0x1\nlesson/jobs.TestX(0x1)\n\tlesson/jobs/grade_test.go:7 +0x1\n',
    ],
    [
      '在新的 goroutine 里',
      'lesson/jobs.RunTool.func1',
      '\tlesson/jobs/notes.go:3 +0x1\ncreated by lesson/jobs.RunTool in goroutine 7\n\tlesson/jobs/notes.go:2 +0x1\n',
    ],
  ])('判题传进去的函数写了 nil map 而练习没有接住时，不叫人去建 map：%s', (_, call, rest) => {
    const result = run(
      `panic: assignment to entry in nil map\n\ngoroutine 8 [running]:\npanic({0x1?, 0x2?})\n\truntime/panic.go:859 +0x1\ninternal/runtime/maps.mapassign_faststr(0x1)\n\tinternal/runtime/maps/runtime_faststr.go:263 +0x1\nlesson/jobs.TestX.func1()\n\tlesson/jobs/grade_test.go:7 +0x2\n${call}({0x1, 0x2})\n${rest}\n`,
    );
    expect(result.message).toContain('RunTool 没有接住');
    expect(result.actual).toContain('assignment to entry in nil map');
    expect(`${result.message}${result.expected}`).not.toContain('make');
  });

  it('在 goroutine 里调用了有名字的函数时，说的是那个函数，不是启动 goroutine 的', () => {
    const result = run(
      'panic: 坏任务\n\ngoroutine 8 [running]:\nlesson/jobs.TestX.func1()\n\tlesson/jobs/grade_test.go:7 +0x2\nlesson/jobs.attempt(0x1)\n\tlesson/jobs/notes.go:3 +0x1\nlesson/jobs.(*Runner).dispatch.func1()\n\tlesson/jobs/notes.go:4 +0x1\ncreated by lesson/jobs.(*Runner).dispatch in goroutine 7\n\tlesson/jobs/notes.go:2 +0x1\n\n',
    );
    expect(result.message).toContain('，attempt 没有接住');
  });

  it('判题往练习返回的 map 里写、它是 nil 时，说明是返回的 map 没有创建', () => {
    const result = run(
      'panic: assignment to entry in nil map\n\ngoroutine 8 [running]:\ninternal/runtime/maps.mapassign_faststr(0x1)\n\tinternal/runtime/maps/runtime_faststr.go:263 +0x1\nlesson/jobs.TestX(0x1)\n\tlesson/jobs/grade_test.go:7 +0x2\ncreated by testing.(*T).Run in goroutine 1\n\ttesting/testing.go:9 +0x2\n\n',
    );
    expect(result.message).toContain('交给判题代码的 map 是 nil');
  });

  it.each([
    [
      '隔了一层',
      'lesson/jobs.RunTool',
      '\tlesson/jobs/notes.go:3 +0x1\nlesson/jobs.TestX(0x1)\n\tlesson/jobs/grade_test.go:7 +0x1\n',
    ],
    [
      '在新的 goroutine 里',
      'lesson/jobs.RunTool.func1',
      '\tlesson/jobs/notes.go:3 +0x1\ncreated by lesson/jobs.RunTool in goroutine 7\n\tlesson/jobs/notes.go:2 +0x1\n',
    ],
  ])('判题故意 panic 而练习没有接住时，点明是哪个函数：%s', (_, call, rest) => {
    const result = run(
      `panic: 索引没有加载 [recovered, repanicked]\n\ngoroutine 8 [running]:\ntesting.tRunner.func1()\n\ttesting/testing.go:2128 +0x2\npanic({0x1?, 0x2?})\n\truntime/panic.go:859 +0x1\nlesson/jobs.TestX.func1()\n\tlesson/jobs/grade_test.go:7 +0x2\n${call}({0x1, 0x2})\n${rest}\n`,
    );
    expect(result.message).toContain('RunTool 没有接住');
    expect(result.expected).toContain('recover');
    expect(result.actual).toContain('notes.go 第 3 行');
    expect(result.actual).toContain('索引没有加载');
  });

  it('练习自己的代码 panic 时，不说成判题故意的', () => {
    const result = run(
      'panic: 坏了\n\ngoroutine 8 [running]:\nlesson/jobs.RunTool({0x1})\n\tlesson/jobs/notes.go:3 +0x1\nlesson/jobs.TestX(0x1)\n\tlesson/jobs/grade_test.go:7 +0x1\n\n',
    );
    expect(result.message).toBe('代码运行时 panic 了');
  });

  it('锁被复制时说明要改成指针接收者', () => {
    const copied = describeCopiedLocks(
      './notes.go:9:9: Put passes lock by value: lesson/jobs.Store contains sync.Mutex\n./grade_test.go:3:1: f passes lock by value: Store contains sync.Mutex\n',
      source(files),
    );
    expect(copied).toEqual([
      'workspace/10.1/notes.go 第 9 行：Put 收到的是 Store 的副本，里面的锁也是副本，要写成 *Store',
    ]);
    expect(run('fatal error: concurrent map writes\n', copied).message).toContain('锁被复制了');
  });
});

const MODULE = 'module lesson/jobs\n\ngo 1.23\n';
const CASES = JSON.stringify({ TestAdd: 'Add 返回两数之和', TestGreet: 'Greet 返回问候' });
const GRADE = `package jobs

import (
	"testing"

	"mll.local/lessonkit"
)

func TestAdd(t *testing.T) { lessonkit.Equal(t, "Add(1, 2) 的结果不对", 3, Add(1, 2)) }

func TestGreet(t *testing.T) { lessonkit.Equal(t, "Greet 的结果不对", "你好", Greet()) }
`;

function judgeGo(
  add: string,
  options: string[] = [],
  tests = {},
  prefix = '',
  env: NodeJS.ProcessEnv = {},
) {
  return runJudgeScript(
    'go.ts',
    {
      'go.mod': MODULE,
      'jobs.go': `package jobs\n${prefix}\nfunc Add(a, b int) int {\n\t${add}\n}\n\nfunc Greet() string { return "你好" }\n`,
      // 学习者自己的测试不参与判题，编译不过也不影响
      'own_test.go': 'package jobs\n\nfunc broken() { nope }\n',
    },
    { 'cases.json': CASES, 'grade_test.go': GRADE, ...tests },
    options,
    env,
  );
}

describe.runIf(checkTool('go').ok)('Go 判题', { timeout: 120_000 }, () => {
  it('全部通过', () => {
    expect(judgeGo('return a + b')).toMatchObject({
      code: 0,
      report: {
        results: [
          { name: 'Add 返回两数之和', passed: true },
          { name: 'Greet 返回问候', passed: true },
        ],
      },
    });
  });

  it('保留判题代码写的三段说明，其余要求照常判', () => {
    const { report, code } = judgeGo('return a - b');
    expect(code).toBe(1);
    expect(report.results).toMatchObject([
      { passed: false, message: 'Add(1, 2) 的结果不对', expected: '3', actual: '-1' },
      { passed: true },
    ]);
  });

  it('判题自己设的限时到了，说成没有等到，不说成代码返回了错误', () => {
    const grade = GRADE.replace(
      'lessonkit.Equal(t, "Add(1, 2) 的结果不对", 3, Add(1, 2))',
      'ctx, cancel := context.WithTimeout(context.Background(), time.Millisecond); defer cancel(); <-ctx.Done(); lessonkit.NoError(t, "响应头应当马上返回", ctx.Err())',
    )
      .replace(
        'lessonkit.Equal(t, "Greet 的结果不对", "你好", Greet())',
        't.Skip("这个系统上不检查：Windows 没有 SIGTERM")',
      )
      .replace('import (', 'import (\n\t"context"\n\t"time"');
    const { report } = judgeGo('return a + b', [], { 'grade_test.go': grade });
    expect(report.results).toMatchObject([
      {
        message: '响应头应当马上返回',
        expected: '在限时内等到结果',
        actual: '等到超时也没有等到（context deadline exceeded）',
      },
      { passed: true, unsupported: 'Windows 没有 SIGTERM' },
    ]);
  });

  it('Listen 只监听 127.0.0.1；Environment 把说明写给判题命令', () => {
    const file = join(mkdtempSync(join(tmpdir(), 'mll-go-')), 'environment');
    const grade = GRADE.replace(
      'lessonkit.Equal(t, "Add(1, 2) 的结果不对", 3, Add(1, 2))',
      'lessonkit.Equal(t, "地址", "127.0.0.1", lessonkit.Listen(t).Addr().(*net.TCPAddr).IP.String())',
    )
      .replace(
        'lessonkit.Equal(t, "Greet 的结果不对", "你好", Greet())',
        'lessonkit.Environment(t, "端口被占了")',
      )
      .replace('import (', 'import (\n\t"net"');
    try {
      const { results } = judgeGo('return a + b', [], { 'grade_test.go': grade }, '', {
        MLL_JUDGE_ENVIRONMENT: file,
      }).report;
      expect(results).toMatchObject([
        { passed: true },
        { passed: false, message: '端口被占了', actual: '这不是练习代码的问题' },
      ]);
      expect(readFileSync(file, 'utf8')).toBe('端口被占了');
    } finally {
      rmSync(dirname(file), { recursive: true, force: true });
    }
  });

  it('没有返回值算编译没通过，给出文件和行号', () => {
    const [first, ...rest] = judgeGo('a += b').report.results;
    expect(first).toMatchObject({ loadFailed: true });
    expect(first?.message).toContain('编译没通过');
    expect(first?.actual).toMatch(/jobs\.go 第 \d+ 行/);
    expect(rest.map((item) => item.skipped)).toEqual([true, true]);
  });

  it('panic 说明是运行时出错，不说成编译失败', () => {
    const [first, second] = judgeGo('var xs []int; return xs[a]').report.results;
    expect(first?.passed).toBe(false);
    expect(first?.message).toContain('panic');
    expect(first?.message).not.toContain('编译');
    expect(second?.passed).toBe(true);
  });

  it('停在标准库的调用里时，写出是哪个函数，不说成练习里有 select', () => {
    const [first] = judgeGo(
      'r, _ := io.Pipe(); n, _ := r.Read(make([]byte, 1)); return n',
      ['--case-timeout', '1'],
      {},
      'import "io"\n',
    ).report.results;
    expect(first?.actual).toMatch(/jobs\.go 第 5 行：停在 io\.\(\*PipeReader\)\.Read 这次调用里/);
    expect(first?.actual).not.toContain('select');
  });

  it.each([
    [
      '发请求',
      'srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { <-r.Context().Done() })); http.Get(srv.URL); return 0',
      /停在 http\.Get 这次调用里.*在等网络对端/,
    ],
    [
      '读响应',
      'srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { w.(http.Flusher).Flush(); <-r.Context().Done() })); resp, _ := http.Get(srv.URL); io.ReadAll(resp.Body); return 0',
      /停在 io\.ReadAll 这次调用里.*在等网络对端/,
    ],
    ['睡眠', 'time.Sleep(time.Minute); return 0', /在 time\.Sleep 里等/],
    ['WaitGroup', 'var wg sync.WaitGroup; wg.Add(1); wg.Wait(); return 0', /在等 WaitGroup/],
    ['锁', 'var mu sync.Mutex; mu.Lock(); mu.Lock(); return 0', /在等锁/],
  ])('卡住时按停在什么上给方向：%s', (_, add, expected) => {
    const uses =
      'var _ = httptest.NewServer; var _ = io.ReadAll; var _ sync.Mutex; var _ time.Duration';
    const imports = ['io', 'net/http', 'net/http/httptest', 'sync', 'time']
      .map((name) => `import "${name}"`)
      .join('\n');
    const [first] = judgeGo(
      add,
      ['--case-timeout', '1'],
      {},
      `${imports}\n${uses}\nvar _ http.Handler\n`,
    ).report.results;
    expect(first?.actual).toMatch(expected);
    expect(first?.actual).not.toContain('select');
  });

  it('死循环按单条限时结束，说明停在哪一行', () => {
    const [first, second] = judgeGo('for { a++ }', ['--case-timeout', '1']).report.results;
    expect(first?.message).toContain('还没结束');
    expect(first?.actual).toContain('死循环');
    expect(second?.passed).toBe(true);
  });

  it('os.Exit(0) 不能让用例算通过', () => {
    const { report, code } = judgeGo('os.Exit(0); return 0', [], {}, '\nimport "os"\n');
    expect(code).toBe(1);
    expect(report.results.map((item) => item.passed)).toEqual([false, true]);
    expect(report.results[0]?.message).toContain('os.Exit');
  });

  it('返回装着空指针的 error 时说明它为什么不等于 nil', () => {
    const grade = GRADE.replace(
      'lessonkit.Equal(t, "Add(1, 2) 的结果不对", 3, Add(1, 2))',
      'lessonkit.NoError(t, "不应当出错", Check())',
    );
    const [first] = judgeGo(
      'return a + b',
      [],
      { 'grade_test.go': grade },
      'type idError struct{ id string }\nfunc (e *idError) Error() string { return e.id }\nfunc Check() error { var e *idError; return e }\n',
    ).report.results;
    expect(first).toMatchObject({ message: '不应当出错', expected: '不返回错误（nil）' });
    expect(first?.actual).toContain('装着一个空的 *idError');
    expect(first?.actual).toContain('return nil');
  });

  it('学习者的函数和判题代码重名时，说明换个名字', () => {
    const [first] = judgeGo(
      'return a + b',
      [],
      { 'grade_test.go': `${GRADE}\nfunc put() {}\n` },
      'func put(n int) int { return n }\n',
    ).report.results;
    expect(first?.message).toContain('你的写法没有错');
    expect(first?.actual).toMatch(/jobs\.go 第 2 行：put/);
  });

  it('go vet 查出问题时，说明能编译，并给出中文原因', () => {
    const [first, second] = judgeGo(
      'return a + b',
      [],
      {},
      'import "errors"\ntype E struct{}\nfunc (*E) Error() string { return "" }\nfunc is(err error) bool { var e *E; return errors.As(err, e) }\n',
    ).report.results;
    expect(first?.message).toContain('能编译');
    expect(first?.actual).toMatch(/jobs\.go 第 5 行：.*少了 &/);
    expect(second?.skipped).toBe(true);
  });

  it.each([
    [
      'go vet 没通过',
      'import "fmt"\n\nfunc TestAdd(t *testing.T) { fmt.Printf("%d", "x") }',
      'go vet',
    ],
    ['编译没通过', 'func TestAdd(t *testing.T) { nope() }', 'own_test.go 第 4 行：没有找到 nope'],
  ])('学习者写的测试 %s 时分开说明', (_, own, expected) => {
    const [result] = runJudgeScript(
      'go.ts',
      {
        'go.mod': MODULE,
        'jobs.go': 'package jobs\n',
        'own_test.go': `package jobs\n\nimport "testing"\n${own}\n`,
      },
      {
        'cases.json': '{ "TestOwn": "自己写的测试能通过" }',
        'grade_test.go':
          'package jobs\n\nimport (\n\t"testing"\n\t"time"\n\n\t"mll.local/lessonkit"\n)\n\nfunc TestOwn(t *testing.T) { lessonkit.LearnerTestsPass(t, time.Minute, nil) }\n',
      },
      ['--case-timeout', '60'],
    ).report.results;
    expect(result?.passed).toBe(false);
    expect(`${result?.message}${result?.actual}`).toContain(expected);
    expect(result?.message?.includes('编译没通过')).toBe(expected !== 'go vet');
  });

  describe('学习者写的测试没有通过', () => {
    /** 把自己的进程号记成一个文件，然后一直不结束；没说记在哪里时直接通过 */
    const STUCK = `package jobs

import (
	"os"
	"path/filepath"
	"strconv"
	"testing"
)

func TestLoop(t *testing.T) {
	if dir := os.Getenv("OWN_TEST_PIDS"); dir != "" {
		os.WriteFile(filepath.Join(dir, strconv.Itoa(os.Getpid())), nil, 0o644)
		select {}
	}
}
`;
    // 编译缓存是空的时，标准库也要现编译，学习者的测试可能到时了还没启动。先编译好，不占用例里的限时
    beforeAll(() => {
      const dir = mkdtempSync(join(tmpdir(), '先编译-'));
      try {
        writeFileSync(join(dir, 'go.mod'), MODULE);
        writeFileSync(join(dir, 'own_test.go'), STUCK);
        const { status, stdout, stderr } = spawnSync('go', ['test', '-count=1', './...'], {
          cwd: dir,
          env: { ...process.env, GOWORK: 'off' },
          encoding: 'utf8',
        });
        expect(status, stdout + stderr).toBe(0);
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    }, 120_000);
    const pass = (limit: string) => `lessonkit.LearnerTestsPass(t, ${limit}, nil)`;
    /** 同时运行两次，有一次返回用例就结束：先结束的不管是哪一次，另一次都不会有人等它 */
    const PASS_TWICE = `done := make(chan struct{}, 2)
	for range 2 {
		go func() {
			defer func() { done <- struct{}{} }()
			${pass('time.Minute')}
		}()
	}
	<-done`;
    const judgeOwn = (
      own: string,
      body = pass('time.Minute'),
      caseTimeout = '60',
      env: NodeJS.ProcessEnv = {},
    ) =>
      runJudgeScript(
        'go.ts',
        { 'go.mod': MODULE, 'jobs.go': 'package jobs\n', 'own_test.go': own },
        {
          'cases.json': '{ "TestOwn": "自己写的测试能通过" }',
          'grade_test.go': `package jobs\n\nimport (\n\t"testing"\n\t"time"\n\n\t"mll.local/lessonkit"\n)\n\nfunc TestOwn(t *testing.T) {\n\t${body}\n}\n`,
        },
        ['--case-timeout', caseTimeout],
        env,
      ).report.results[0];
    const passing = Array.from(
      { length: 20 },
      (_, index) => `func TestOk${index}(t *testing.T) { t.Log("通过的不用看") }`,
    );

    it('写出每条失败测试的名字、位置和内容，通过的不显示，太长的按测试收起', () => {
      const own = [
        'package jobs\n\nimport "testing"\n',
        'func TestRedact(t *testing.T) { t.Errorf("got %q\\nwant %q", "a", "b") }',
        'func TestTable(t *testing.T) {\n\tt.Run("空的", func(t *testing.T) { t.Error("少了一行") })\n\tt.Run("好的", func(t *testing.T) {})\n}',
        'func TestLong(t *testing.T) {\n\tfor i := range 40 {\n\t\tt.Errorf("第 %d 处不对", i)\n\t}\n}',
        ...passing,
        'func TestLast(t *testing.T) { var m map[string]int; m["a"] = 1 }',
      ].join('\n');
      const actual = judgeOwn(own)?.actual ?? '';
      expect(actual).toContain('TestRedact 没有通过：\n  own_test.go:5: got "a"\n      want "b"');
      expect(actual).toContain('TestTable/空的 没有通过：\n  own_test.go:7: 少了一行');
      expect(actual).not.toMatch(/TestTable 没有通过|好的|TestOk|通过的不用看/);
      expect(actual).toMatch(/TestLong 没有通过：[^]*第 0 处不对[^]*……还有 32 行/);
      expect(actual).toContain('TestLast 没有通过：\n  panic: assignment to entry in nil map');
      expect(actual).toMatch(/\n {2}own_test\.go:\d+/);
      expect(actual).not.toMatch(/testing\.go|goroutine|\/T\//);
    });

    it('没过的测试很多时，后面的只列名字', () => {
      const own = [
        'package jobs\n\nimport "testing"\n',
        ...Array.from(
          { length: 8 },
          (_, index) => `func TestBad${index}(t *testing.T) { t.Error("不对") }`,
        ),
      ].join('\n');
      const actual = judgeOwn(own)?.actual ?? '';
      expect(actual).toContain('TestBad4 没有通过：');
      expect(actual).toContain('还有 3 条没有通过：TestBad5、TestBad6、TestBad7');
    });

    it('没跑完时写出停在哪条测试', () => {
      const result = judgeOwn(
        `package jobs\n\nimport "testing"\n${passing.join('\n')}\nfunc TestLoop(t *testing.T) { select {} }\n`,
        pass('8 * time.Second'),
      );
      expect(result?.message).toContain('没有在限时内跑完');
      expect(result?.actual).toContain('没有跑完的测试：TestLoop');
      expect(result?.actual).not.toContain('TestOk');
    });

    // 测试程序是 go 命令另外启动的，只结束 go 命令时它会一直留着
    it.each([
      ['学习者的测试到时', pass('8 * time.Second'), 1, '60', '没有在限时内跑完'],
      ['整条用例到时', pass('time.Minute'), 1, '8', '这条用例运行了 8 秒还没结束'],
      ['整条用例到时、同时运行两次', PASS_TWICE, 2, '8', '这条用例运行了 8 秒还没结束'],
    ])('%s后，卡住的测试程序也结束', async (_, body, count, caseTimeout, message) => {
      const dir = mkdtempSync(join(tmpdir(), '卡住的测试-'));
      const pids = () => readdirSync(dir).map(Number);
      const isRunning = (pid: number) => {
        try {
          return process.kill(pid, 0);
        } catch {
          return false;
        }
      };
      onTestFinished(() => {
        for (const pid of pids().filter(isRunning)) process.kill(pid, 'SIGKILL');
        rmSync(dir, { recursive: true, force: true });
      });
      const result = judgeOwn(STUCK, body, caseTimeout, { OWN_TEST_PIDS: dir });
      expect(result?.message).toContain(message);
      expect(pids(), '每个测试程序启动后写一个文件，少了说明它没有在限时内启动').toHaveLength(
        count,
      );
      await expect.poll(() => pids().filter(isRunning), { timeout: 5000 }).toEqual([]);
    });
  });

  describe.skipIf(process.platform === 'win32')('这台电脑做不了竞态检测', () => {
    const REQUIREMENT = 'Greet 可以同时调用，没有数据竞争';
    /** 放在 PATH 最前面的 go：遇到 -race 报错，其余照常 */
    const withoutRace = (error: string, options = ['--race'], add = 'return a + b') => {
      const bin = mkdtempSync(join(tmpdir(), '假的 go-'));
      try {
        writeFileSync(join(bin, 'error.txt'), `${error}\n`);
        writeFileSync(
          join(bin, 'go'),
          `#!/bin/sh\nfor arg in "$@"; do\n  if [ "$arg" = -race ]; then cat '${bin}/error.txt' >&2; exit 2; fi\ndone\nPATH="\${PATH#*:}" exec go "$@"\n`,
          { mode: 0o755 },
        );
        return runJudgeScript(
          'go.ts',
          {
            'go.mod': MODULE,
            'jobs.go': `package jobs\n\nfunc Add(a, b int) int {\n\t${add}\n}\n\nfunc Greet() string { return "你好" }\n`,
          },
          {
            'cases.json': JSON.stringify({ TestAdd: 'Add 返回两数之和', TestGreet: REQUIREMENT }),
            'grade_test.go': GRADE,
          },
          options,
          { PATH: `${bin}:${process.env['PATH']}` },
        ).report;
      } finally {
        rmSync(bin, { recursive: true, force: true });
      }
    };
    const NO_CGO = 'go: -race requires cgo; enable cgo by setting CGO_ENABLED=1';

    it('讲数据竞争的要求标成没有检验，写明原因和怎样启用', () => {
      const report = withoutRace(NO_CGO);
      expect(report.results).toEqual([
        { name: 'Add 返回两数之和', passed: true },
        { name: REQUIREMENT, passed: true, unchecked: true },
      ]);
      expect(report.unchecked?.what).toBe('竞态检测');
      expect(report.unchecked?.reason).toContain('C 编译器');
      expect(report.unchecked?.reason).toContain('go env -w CGO_ENABLED=1');
    });

    it('平台不支持时说的是平台，不叫人装编译器', () => {
      const report = withoutRace('-race is not supported on linux/386');
      expect(report.unchecked?.reason).toContain('linux/386');
      expect(report.unchecked?.reason).not.toContain('gcc');
    });

    it('没满足的要求照常说明；没有声明 --race 的课不提', () => {
      const report = withoutRace(NO_CGO, ['--race'], 'return a - b');
      expect(report.results[0]).toMatchObject({ passed: false });
      expect(report.results[0]).not.toHaveProperty('unchecked');
      expect(withoutRace(NO_CGO, [])).not.toHaveProperty('unchecked');
    });
  });

  it('Add 写在 goroutine 里、结果又不对时，在提醒里指出来', () => {
    const { report } = judgeGo(
      'var wg sync.WaitGroup; go func() {\n\t\twg.Add(1)\n\t\tdefer wg.Done()\n\t}(); wg.Wait(); return 0',
      [],
      {},
      'import "sync"\n',
    );
    expect(report.notes?.join('\n')).toMatch(
      /wg\.Add 写在了 goroutine 里面[\s\S]*jobs\.go 第 6 行/,
    );
  });

  it('锁被复制时在提醒里指出要改的方法', () => {
    const grade = GRADE.replace(
      'lessonkit.Equal(t, "Add(1, 2) 的结果不对", 3, Add(1, 2))',
      'c := &Counter{}; c.Inc(); lessonkit.Equal(t, "次数不对", 1, c.n)',
    );
    const { report } = judgeGo(
      'return a + b',
      [],
      { 'grade_test.go': grade },
      'import "sync"\ntype Counter struct { mu sync.Mutex; n int }\nfunc (c Counter) Inc() { c.mu.Lock(); defer c.mu.Unlock(); c.n++ }\n',
    );
    expect(report.results[0]).toMatchObject({ passed: false, message: '次数不对' });
    expect(report.notes?.join('\n')).toMatch(/锁被复制了[\s\S]*jobs\.go 第 4 行：Inc/);
  });

  it('判题清单和测试函数对不上时按环境问题处理', () => {
    const { report } = judgeGo('return a + b', [], { 'cases.json': '{"TestAdd":"只写了一条"}' });
    expect(report.environment).toContain('TestGreet');
  });
});
