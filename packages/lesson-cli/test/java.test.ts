import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import type { JavaSource } from '../src/java-compile.ts';
import { mavenErrors, MISSING_ARTIFACT } from '../src/java-maven.ts';
import { hasArgLineProperty, limitArgLine, testLimits } from '../src/jvm-limits.ts';
import {
  collectResults,
  describeBuildFailure,
  finalResults,
  parseJavaCases,
  topLevelTypes,
} from '../src/java-output.ts';
import { canRelaunch, judgeBudgetMs, relaunchTimeoutMs } from '../src/java-relaunch.ts';
import { looksLikeNetworkFailure } from '../src/judge-tools.ts';
import { checkTool } from '../src/toolchain.ts';
import { runJudgeScript } from './judge-fixture.ts';

describe('parseJavaCases', () => {
  it('按书写顺序列出用例，注释掉的不算，类名和方法名可以是中文', () => {
    const source = `package a;
// @Test void 旧用例() {}
class 判题 {
    @Test
    @DisplayName("返回 \\"问候\\"（含标点）")
    void greet() throws Exception {}

    @ParameterizedTest(name = "{0}")
    @ValueSource(strings = {"a(", "b"})
    @DisplayName("逐个检查")
    public void each(String value) {}

    @BeforeEach
    void prepare() {}

    @Test void 没有写要求() {}
}
`;
    expect(parseJavaCases(source)).toEqual([
      { key: '判题#greet', name: '返回 "问候"（含标点）', named: true },
      { key: '判题#each', name: '逐个检查', named: true },
      { key: '判题#没有写要求', name: '没有写要求', named: false },
    ]);
  });

  it('@Nested 里的用例算在最外层的类上，字符串里的花括号不影响判断', () => {
    const source = `package a; class Grade { String open = "{"; @Nested class Inner { @Test void deep() {} } }
class Other { @Test void next() {} }`;
    expect(parseJavaCases(source).map((item) => item.key)).toEqual(['Grade#deep', 'Other#next']);
  });
});

function source(files: Record<string, string> = {}, untouched: string[] = []): JavaSource {
  return {
    stage: '/tmp/run/project',
    display: 'workspace/9.1/',
    files: new Map(Object.entries(files)),
    untouched: new Set(untouched),
  };
}

describe('describeBuildFailure', () => {
  const compile = (file: string, text: string) =>
    describeBuildFailure(
      `[ERROR] COMPILATION ERROR : \n[ERROR] /tmp/run/project/${file}:[12,9] ${text}\n[ERROR] /tmp/run/project/${file}:[12,9] ${text}\n`,
      source(),
    );

  it('给出练习目录里的文件、行号、中文说明和编译器原文，重复的只写一次', () => {
    const failure = compile(
      'src/main/java/App.java',
      'incompatible types: java.lang.String cannot be converted to int',
    );
    expect(failure?.message).toBe('编译没通过：你的代码有 1 处错误，先从第一处改起');
    expect(failure?.actual).toBe(
      'workspace/9.1/src/main/java/App.java 第 12 行：类型不匹配：这里需要 int，给的是 String。字符串转整数用 Integer.parseInt(…)\n' +
        '  编译器原文：incompatible types: java.lang.String cannot be converted to int',
    );
  });

  it('只有判题代码编译不过时，说明和判题对不上', () => {
    const failure = compile('src/test/java/GradeTest.java', 'cannot find symbol');
    expect(failure?.message).toContain('你的代码自己能编译');
  });
});

describe('javac 错误的中文说明', () => {
  const APP = 'src/main/java/lesson/App.java';
  const actual = (text: string, more: string[] = [], line = '', files = {}) =>
    describeBuildFailure(
      [`[ERROR] /tmp/run/project/${APP}:[1,2] ${text}`, ...more.map((item) => `  ${item}`)].join(
        '\n',
      ),
      source({ [APP]: line, ...files }),
    )?.actual;

  it.each<[string, string[], string]>([
    [
      'cannot find symbol',
      ['symbol:   class List', 'location: class lesson.App'],
      'import java.util.List;',
    ],
    [
      'cannot find symbol',
      ['symbol:   variable Files', 'location: class lesson.App'],
      'import java.nio.file.Files;',
    ],
    ['cannot find symbol', ['symbol:   class string', 'location: class lesson.App'], 'S 大写'],
    [
      'cannot find symbol',
      ['symbol:   method length()', 'location: variable a of type int[]'],
      '不带括号',
    ],
    [
      'incompatible types: bad return type in lambda expression',
      ['  java.lang.String cannot be converted to java.lang.Integer'],
      'lambda 的返回值不对，这里需要 Integer，给的是 String',
    ],
    [
      'incompatible types: inference variable T has incompatible bounds',
      ['  equality constraints: java.lang.Integer', '  lower bounds: java.lang.String'],
      '这里需要 Integer，给的是 String',
    ],
    [
      'incompatible types: cannot infer type arguments for java.util.ArrayList<>',
      [
        '  reason: inference variable E has incompatible bounds',
        '    equality constraints: java.lang.Integer',
        '    lower bounds: java.lang.String',
      ],
      '这里需要 Integer，给的是 String',
    ],
    [
      'incompatible types: no instance(s) of type variable(s) R exist so that java.util.stream.Stream<R> conforms to java.util.List<java.lang.String>',
      [],
      '.toList()',
    ],
    ['incompatible types: <nulltype> cannot be converted to int', [], '用 Integer 或 Optional'],
    ['incompatible types: <null> cannot be converted to int', [], '用 Integer 或 Optional'],
    ['incompatible types: int cannot be converted to boolean', [], '一个 = 是赋值'],
    ['incompatible types: java.lang.String cannot be converted to lesson.String', [], '重名'],
    ['unexpected type', ['required: reference', 'found:    int'], '包装类型 Integer'],
    ['int cannot be dereferenced', [], '基本类型'],
    ['array required, but java.util.List<java.lang.Integer> found', [], 'get(i)'],
    [
      "bad operand types for binary operator '>'",
      ['first type:  java.lang.String', 'second type: int'],
      'compareTo',
    ],
    [
      'unreported exception java.io.IOException; must be caught or declared to be thrown',
      [],
      'throws IOException',
    ],
    [
      'exception java.io.IOException is never thrown in body of corresponding try statement',
      [],
      '这个 catch 多余',
    ],
    ['exception java.io.IOException has already been caught', [], '移到父类的前面'],
    [
      'a() in lesson.T cannot implement a() in lesson.I',
      ['attempting to assign weaker access privileges; was public'],
      '前面要写 public',
    ],
    ['method does not override or implement a method from a supertype', [], '@Override'],
    [
      'equal(java.lang.Object) in lesson.T does not override or implement a method from a supertype',
      [],
      '@Override',
    ],
    ['non-static method g() cannot be referenced from a static context', [], '不是 static'],
  ])('%s %j', (text, more, expected) => {
    expect(actual(text, more)).toContain(expected);
  });

  it.each<[string, string, string]>([
    [
      'switch 的分支被前面的盖住',
      'this case label is dominated by a preceding case label',
      '写在前面',
    ],
    ['泛型数组', 'generic array creation', 'List<T>'],
    [
      '紧凑构造器的权限',
      'invalid canonical constructor in record MessageDelta (attempting to assign stronger access privileges; was public)',
      '构造器前面要写 public',
    ],
    [
      '往通配符里放',
      'incompatible types: com.mll.events.RunEvent cannot be converted to capture#1 of ? super capture#2 of ?',
      '不能传 RunEvent：把 ? 换成具体的类型',
    ],
    [
      '通配符出现在别处',
      'incompatible types: java.util.List<capture#1 of ? extends java.lang.Number> cannot be converted to java.util.ArrayList<java.lang.String>',
      '给的是 List<? extends Number>',
    ],
    ['文件带 BOM', "illegal character: '\\ufeff'", 'UTF-8'],
  ])('9.1、9.2 会遇到的错误有中文说明：%s', (_, text, expected) => {
    const [note = ''] = (actual(text) ?? '').split('\n  编译器原文');
    expect(note).toContain(expected);
    expect(note).not.toContain('capture#');
    expect(actual(text)).toContain('编译器原文');
  });

  describe('9.3、9.4 会遇到的错误', () => {
    const LOG = 'src/main/java/lesson/LogEntry.java';
    const STATS = 'src/main/java/lesson/LogStats.java';
    const files = {
      [LOG]:
        'package lesson;\nrecord LogEntry(String sessionId, String model, long latencyMs, boolean error, List<String> tools) {}',
    };
    /** errors 是「错误的位置（在 code 里找这段文字）→ 编译器的输出」，返回去掉原文的说明 */
    const notes = (code: string, errors: [string, string][], imports = '') => {
      const text = `package lesson;\n${imports}\nclass LogStats {\n${code}\n}\n`;
      const output = errors.map(([at, error]) => {
        const before = text.slice(0, text.indexOf(at)).split('\n');
        return `[ERROR] /tmp/run/project/${STATS}:[${before.length},${before.at(-1)!.length + 1}] ${error}`;
      });
      const failure = describeBuildFailure(
        output.join('\n'),
        source({ ...files, [STATS]: text }, [LOG]),
      );
      return (failure?.actual ?? '').split('\n').filter((line) => !line.startsWith('  '));
    };
    const note = (code: string, at: string, error: string, imports = '') => {
      const [first = '', ...rest] = notes(code, [[at, error]], imports);
      expect(rest).toEqual([]);
      expect(first).not.toMatch(
        /type-variable|argument mismatch|inference|not applicable|invalid |illegal |cannot|CAP#|\b[A-Z]#\d/,
      );
      return first;
    };

    describe('类型参数', () => {
      const SELECT =
        '  <T extends LogEntry> List<T> select(List<LogEntry> logs, Class<T> type) {\n';
      const T_OF = (name: string, bound = 'java.lang.Object') =>
        `\n  where T is a type-variable:\n    T extends ${bound} declared in method <T>${name}(java.util.List<lesson.LogEntry>,java.lang.Class<T>)`;
      const CAPTURED = (wildcard: string) =>
        `\n  where CAP#1 is a fresh type-variable:\n    CAP#1 extends java.lang.Object from capture of ${wildcard}`;

      it('学习者自己声明的保留原名，写明它是哪里来的', () => {
        const result = note(
          `${SELECT}return found; }`,
          'return found',
          `incompatible types: java.util.List<lesson.LogEntry> cannot be converted to java.util.List<T>${T_OF('select', 'lesson.LogEntry')}`,
        );
        expect(result).toContain(
          '这里需要 List<T>，给的是 List<LogEntry>。尖括号里的类型要完全一样',
        );
        expect(result).toContain('T 是方法 select 声明的类型参数');
        expect(result).not.toContain('::cast');
      });

      it('Maven 的输出里没有 where 说明时，到源码里找声明', () => {
        const code = `${SELECT}return logs.stream().filter(type::isInstance).toList(); }`;
        const result = note(
          code,
          '.toList()',
          'incompatible types: java.util.List<capture#1 of ? extends lesson.LogEntry> cannot be converted to java.util.List<T>',
        );
        expect(result).toContain('这里需要 List<T>，给的是 List<? extends LogEntry>');
        expect(result).toContain('T 是方法 select 声明的类型参数');
        expect(result).toContain('.map(type::cast)');
        expect(
          note(
            '} record Box<T>(List<T> all) { List<String> f() { return all; }',
            'return all',
            'incompatible types: java.util.List<T> cannot be converted to java.util.List<java.lang.String>',
          ),
        ).toContain('T 是 Box 声明的类型参数');
      });

      it('只用 filter 挑选时，提醒元素的类型没有变', () => {
        const code = `${SELECT}return logs.stream()\n  .filter(type::isInstance)\n  .toList(); }`;
        expect(
          note(
            code,
            '.toList()',
            `incompatible types: java.util.List<CAP#1> cannot be converted to java.util.List<T>${T_OF('select')}${CAPTURED('? extends lesson.LogEntry')}`,
          ),
        ).toMatch(/需要 List<T>，给的是 List<\? extends LogEntry>.*\.map\(type::cast\)/);
      });

      it('声明在类上的、嵌套的、有几个的', () => {
        const result = note(
          '} class Index<K, V> { Map<K, List<V>> all(Map<K, V> one) { return one; }',
          'return one',
          'incompatible types: java.util.Map<K,V> cannot be converted to java.util.Map<K,java.util.List<V>>\n  where K,V are type-variables:\n    K extends java.lang.Object declared in class lesson.LogStats.Index\n    V extends java.lang.Object declared in class lesson.LogStats.Index',
        );
        expect(result).toContain('这里需要 Map<K,List<V>>，给的是 Map<K,V>');
        expect(result).toContain('K、V 是 Index 声明的类型参数');
      });

      it('和 Java 自带方法的类型参数同名时，只留下学习者的那个', () => {
        const result = note(
          `${SELECT}return logs.stream().filter(type::isInstance).collect(Collectors.toList()); }`,
          '.collect',
          'incompatible types: inference variable T#1 has incompatible bounds\n    equality constraints: T#2\n    lower bounds: lesson.LogEntry\n  where T#1,T#2 are type-variables:\n    T#1 extends java.lang.Object declared in method <T#1>toList()\n    T#2 extends lesson.LogEntry declared in method <T#2>select(java.util.List<lesson.LogEntry>,java.lang.Class<T#2>)',
        );
        expect(result).toContain('这里需要 T，给的是 LogEntry');
        expect(result).toContain('T 是方法 select 声明的类型参数');
      });

      it.each([
        [
          '? super T',
          'lesson.LogEntry',
          ['类型是 ? super T，只能传 T，给的是 LogEntry', 'type.cast(…)'],
        ],
        [
          '? super lesson.LogEntry',
          'java.lang.Object',
          ['只能传 LogEntry，给的是 Object', '(LogEntry) x'],
        ],
        ['? extends java.lang.Number', 'int', ['不能往里放 int', '写成 ? super Number']],
        ['?', 'java.lang.String', ['不能传 String', '换成具体的类型']],
      ])('往 %s 里传', (wildcard, given, expected) => {
        const result = note(
          `${SELECT}handler.accept(event); }`,
          'accept',
          `incompatible types: ${given} cannot be converted to CAP#1${T_OF('select')}${CAPTURED(wildcard)}`,
        );
        for (const part of expected) expect(result).toContain(part);
        // 已经写了 ? super，不能再建议写成 ? super
        if (wildcard.startsWith('? super')) expect(result).not.toContain('写成 ? super');
      });

      it('从通配符里取出来的值', () => {
        expect(
          note(
            'int f(List<? extends Number> a) { Integer i = a.get(0); }',
            'a.get',
            `incompatible types: CAP#1 cannot be converted to java.lang.Integer${CAPTURED('? extends java.lang.Number')}`,
          ),
        ).toContain('只能当作 Number 用，不能当作 Integer');
      });
    });

    it.each<[string, string, string, string, string[]]>([
      [
        'flatMap 返回列表',
        'return logs.stream().flatMap(log -> log.tools()).toList();',
        '(log ->',
        'incompatible types: cannot infer type-variable(s) R\n    (argument mismatch; bad return type in lambda expression\n      java.util.List<java.lang.String> cannot be converted to java.util.stream.Stream<? extends R>)',
        ['flatMap', 'lambda 的返回值不对', '需要 Stream，给的是 List<String>', '.stream()'],
      ],
      [
        'flatMap 方法引用',
        'return logs.stream().flatMap(LogEntry::tools).toList();',
        '.flatMap(',
        'method flatMap in interface java.util.stream.Stream<T> cannot be applied to given types;\n  required: java.util.function.Function<? super lesson.LogEntry,? extends java.util.stream.Stream<? extends R>>\n  found:    LogEntry::tools\n  reason: cannot infer type-variable(s) R\n      (argument mismatch; bad return type in method reference\n        java.util.List<java.lang.String> cannot be converted to java.util.stream.Stream<? extends R>)',
        [
          'flatMap',
          '方法引用的返回值不对',
          '需要 Stream，给的是 List<String>',
          '.stream()',
          'x ->',
        ],
      ],
      [
        '用基本类型当锁',
        'synchronized (from.length()) { total++; }',
        '(from',
        'unexpected type\n  required: reference\n  found:    int',
        ['锁必须是一个对象', 'private final Object lock = new Object()'],
      ],
      [
        '尖括号里写了基本类型',
        'List<int> numbers = null;',
        'int>',
        'unexpected type\n  required: reference\n  found:    int',
        ['尖括号里不能写基本类型 int', 'Integer'],
      ],
      [
        '构造方法加了 synchronized',
        'synchronized LogStats() { }',
        'LogStats()',
        'modifier synchronized not allowed here',
        ['构造方法不能加 synchronized', '通常不需要', '方法体里'],
      ],
      [
        '字段加了 synchronized',
        'private synchronized int total;',
        'total',
        'modifier synchronized not allowed here',
        ['synchronized 只能加在方法上'],
      ],
      [
        '局部变量写了 volatile',
        'void run() { volatile boolean stop = false; }',
        'volatile',
        'illegal start of expression',
        ['volatile 只能写在字段上', '局部变量'],
      ],
      [
        '参数写了 volatile',
        'void run(volatile boolean stop) { }',
        'stop',
        'modifier volatile not allowed here',
        ['volatile 只能写在字段上'],
      ],
      [
        '写了 await',
        'String text = await future;',
        ' future',
        "';' expected",
        ['Java 没有 await', 'Future', 'get()', 'join()'],
      ],
      [
        'await 单独一句',
        'await future;',
        'await',
        'cannot find symbol\n  symbol:   class await\n  location: class lesson.LogStats',
        ['Java 没有 await'],
      ],
      [
        '写了 async',
        'async String load() { return null; }',
        'String load',
        "';' expected",
        ['Java 没有 async', 'CompletableFuture'],
      ],
      [
        '和 null 比较基本类型',
        'boolean empty(long total) { return total == null; }',
        '== null',
        "bad operand types for binary operator '=='\n  first type:  long\n  second type: <nulltype>",
        ['long 是基本类型，不可能是 null', 'Long'],
      ],
      [
        'catch 按 TypeScript 的写法',
        '} catch (e: Exception) {',
        ': Exception',
        '<identifier> expected',
        ['写在变量名前面', 'catch (IOException e)'],
      ],
      [
        'catch 只写了类型',
        '} catch (Exception) {',
        ') {',
        '<identifier> expected',
        ['类型后面还要写变量名'],
      ],
      [
        '直接在数组上用 stream',
        'return messages.stream().count();',
        '.stream',
        'cannot find symbol\n  symbol:   method stream()\n  location: variable messages of type lesson.LogEntry[]',
        ['Arrays.stream(messages)'],
      ],
      [
        '对象的流直接求和',
        'return cents.stream().sum();',
        '.sum',
        'cannot find symbol\n  symbol:   method sum()\n  location: interface java.util.stream.Stream<java.lang.Long>',
        ['mapToLong'],
      ],
      [
        '用了旧的 javax 包',
        'import javax.annotation.PostConstruct;',
        'javax.annotation',
        'package javax.annotation does not exist',
        ['javax.annotation 改成 jakarta.annotation'],
      ],
      [
        '用了预览特性',
        'StructuredTaskScope<String> scope = null;',
        'StructuredTaskScope',
        'java.util.concurrent.StructuredTaskScope is a preview API and is disabled by default.\n  (use --enable-preview to enable preview APIs)',
        ['StructuredTaskScope 还是预览特性', '换成课文里讲的写法'],
      ],
      [
        'catch 里没写异常类型',
        'try { read(); } catch (e) { }',
        ') { }',
        '<identifier> expected',
        ['catch 里要写异常的类型', 'catch (IOException e)'],
      ],
      [
        'catch 后面没有括号',
        'try { read(); } catch { }',
        '{ }',
        "'(' expected",
        ['catch 里要写异常的类型', 'catch (IOException e)'],
      ],
      [
        '资源没有实现 AutoCloseable',
        'try (ImportBatch batch = new ImportBatch(store)) { }',
        'batch =',
        'incompatible types: try-with-resources not applicable to variable type\n    (lesson.ImportBatch cannot be converted to java.lang.AutoCloseable)',
        ['ImportBatch 没有实现 AutoCloseable', 'implements AutoCloseable', '移到括号外面'],
      ],
      [
        '并列捕获父子异常',
        'try { read(); } catch (NoSuchFileException | IOException e) { }',
        'NoSuchFileException',
        'Alternatives in a multi-catch statement cannot be related by subclassing\n    Alternative java.nio.file.NoSuchFileException is a subclass of alternative java.io.IOException',
        ['NoSuchFileException 是 IOException 的子类', '只写 IOException', '两个 catch'],
      ],
      [
        '先捕获父类再捕获子类',
        'try { read(); } catch (IOException e) { } catch (NoSuchFileException e) { }',
        'catch (NoSuch',
        'exception java.nio.file.NoSuchFileException has already been caught',
        ['这个 catch 永远到不了', '移到', '前面', '删掉'],
      ],
      [
        'close() 抛出受检异常',
        'try (Batch batch = open()) { }',
        'batch =',
        "unreported exception java.lang.Exception; must be caught or declared to be thrown\n  exception thrown from implicit call to close() on resource variable 'batch'",
        ['自动调用 batch.close()', '也会抛出 Exception', 'close() 声明里的 throws'],
      ],
      [
        '抛出时漏了 new',
        'throw IllegalStateException("a");',
        'IllegalState',
        'cannot find symbol\n  symbol:   method IllegalStateException(java.lang.String)\n  location: class lesson.LogStats',
        ['漏了 new', 'throw new IllegalStateException(…)'],
      ],
      [
        'filter 的 lambda 返回的不是 boolean',
        'return logs.stream().filter(log -> log.model()).toList();',
        '()).toList',
        'incompatible types: bad return type in lambda expression\n    java.lang.String cannot be converted to boolean',
        ['传给 filter 的 lambda 的返回值不对', '需要 boolean，给的是 String'],
      ],
      [
        'comparing 后面接 reversed，错误报在更后面的 thenComparing 上',
        'names.sort(Comparator.comparing(name -> tokens.get(name)).reversed().thenComparing(Comparator.naturalOrder()));',
        '.thenComparing(',
        'no suitable method found for thenComparing(java.util.Comparator<T>)\n    method java.util.Comparator.thenComparing(java.util.Comparator<? super java.lang.Object>) is not applicable\n      (argument mismatch; inference variable T has incompatible bounds\n          upper bounds: java.lang.Comparable<? super T>\n          lower bounds: java.lang.Object)\n    method java.util.Comparator.<U>thenComparing(java.util.function.Function<? super java.lang.Object,? extends U>) is not applicable\n      (cannot infer type-variable(s) U\n        (argument mismatch; no instance(s) of type variable(s) T exist so that java.util.Comparator<T> conforms to java.util.function.Function<? super java.lang.Object,? extends U>))',
        ['当成了 Object', 'reversed()', '写出参数的类型'],
      ],
      [
        'new LinkedHashSet<>(…) 当 List 返回',
        'return new LinkedHashSet<>(calls);',
        '<>(calls)',
        'incompatible types: cannot infer type arguments for java.util.LinkedHashSet<>\n    reason: no instance(s) of type variable(s) E exist so that java.util.LinkedHashSet<E> conforms to java.util.List<lesson.LogEntry>',
        ['需要 List<LogEntry>，给的是 LinkedHashSet', 'List.copyOf('],
      ],
      [
        '静态方法带上类名',
        'return List.of(1, 2);',
        '(1, 2)',
        'incompatible types: inference variable E has incompatible bounds\n    equality constraints: java.lang.Integer\n    lower bounds: java.lang.String',
        ['List.of 的类型对不上', '需要 Integer，给的是 String'],
      ],
      [
        'toMap 只写了用哪种 Map，漏了合并函数',
        'return logs.stream().collect(Collectors.toMap(LogEntry::sessionId, log -> log, LinkedHashMap::new));',
        '(Collectors',
        'incompatible types: cannot infer type-variable(s) CAP#1,T,K#1,U\n    (argument mismatch; invalid constructor reference\n      no suitable constructor found for LinkedHashMap(lesson.LogEntry,lesson.LogEntry)\n          constructor java.util.LinkedHashMap.LinkedHashMap(int,float) is not applicable\n            (cannot infer type-variable(s) K#2,V\n              (argument mismatch; lesson.LogEntry cannot be converted to int))\n          constructor java.util.LinkedHashMap.LinkedHashMap() is not applicable\n            (cannot infer type-variable(s) K#2,V\n              (actual and formal argument lists differ in length)))',
        ['toMap', 'LinkedHashMap::new', '合并函数', '第四个'],
      ],
      [
        'toMap 的合并函数返回别的类型',
        'return logs.stream().collect(Collectors.toMap(LogEntry::sessionId, log -> log, (a, b) -> b.model()));',
        '(Collectors',
        'incompatible types: cannot infer type-variable(s) CAP#1,T,K,U\n    (argument mismatch; bad return type in lambda expression\n      java.lang.String cannot be converted to lesson.LogEntry)',
        ['toMap', 'lambda 的返回值不对', '需要 LogEntry，给的是 String'],
      ],
      [
        'Integer::sum 用在 Long 上，有几个候选',
        'return logs.stream().collect(Collectors.toMap(LogEntry::sessionId, LogEntry::latencyMs, Integer::sum));',
        '.toMap(',
        'no suitable method found for toMap(LogEntry::sessionId,LogEntry::latencyMs,Integer::sum)\n    method java.util.stream.Collectors.<T#1,K#1,U#1>toMap(java.util.function.Function<? super T#1,? extends K#1>) is not applicable\n      (cannot infer type-variable(s) T#1,K#1,U#1\n        (actual and formal argument lists differ in length))\n    method java.util.stream.Collectors.<T#2,K#2,U#2>toMap(java.util.function.BinaryOperator<U#2>) is not applicable\n      (inference variable U#2 has incompatible bounds\n        upper bounds: java.lang.Integer,java.lang.Object\n        lower bounds: java.lang.Integer,java.lang.Long)',
        ['toMap', '需要 Integer，给的是 Long', 'Long::sum'],
      ],
      [
        'Integer::sum 用在 Long 上，方法引用自己报错',
        'totals.merge(log.model(), log.latencyMs(), Integer::sum);',
        'Integer::sum',
        'incompatible types: invalid method reference\n    incompatible types: java.lang.Long cannot be converted to int',
        ['merge', '方法引用', '需要 int，给的是 Long', 'Long::sum'],
      ],
      [
        '计数放进 Integer',
        'return logs.stream().collect(Collectors.groupingBy(LogEntry::model, Collectors.counting()));',
        '.collect(',
        'incompatible types: inference variable D has incompatible equality constraints java.lang.Integer,java.lang.Long',
        ['Integer', 'Long', '要写成同一种'],
      ],
      [
        'collect 的结果类型不对',
        'return logs.stream().map(LogEntry::model).collect(Collectors.toSet());',
        '.collect(',
        'incompatible types: inference variable R has incompatible bounds\n    equality constraints: java.util.Set<T#2>\n    upper bounds: java.util.List<java.lang.String>,java.lang.Object',
        ['toSet', '需要 List<String>，给的是 Set', 'List.copyOf('],
      ],
      [
        'map 里没有返回值',
        'return logs.stream().map(log -> System.out.println(log)).toList();',
        '.map(',
        'incompatible types: inference variable R has incompatible bounds\n    upper bounds: java.lang.Object\n    lower bounds: void',
        ['map', '没有返回值（void）', 'forEach'],
      ],
      [
        '没有实现 Comparable',
        'return Collections.max(logs);',
        '.max(',
        'no suitable method found for max(java.util.List<lesson.LogEntry>)\n    method java.util.Collections.<T#1>max(java.util.Collection<? extends T#1>) is not applicable\n      (inference variable T#1 has incompatible bounds\n        upper bounds: java.lang.Object,java.lang.Comparable<? super T#1>\n        lower bounds: lesson.LogEntry)\n    method java.util.Collections.<T#2>max(java.util.Collection<? extends T#2>,java.util.Comparator<? super T#2>) is not applicable\n      (cannot infer type-variable(s) T#2\n        (actual and formal argument lists differ in length))',
        ['LogEntry 没有实现 Comparable', 'Comparator'],
      ],
      [
        '方法引用的方法不存在',
        'return logs.stream().filter(LogEntry::isError).count();',
        'LogEntry::isError',
        'invalid method reference\n  cannot find symbol\n    symbol:   method isError(T)\n    location: class lesson.LogEntry',
        ['LogEntry 是 record', 'LogEntry::error'],
      ],
      [
        '方法引用大小写不对',
        'return logs.stream().map(LogEntry::sessionID).toList();',
        'LogEntry::sessionID',
        'invalid method reference\n  cannot find symbol\n    symbol:   method sessionID()\n    location: class lesson.LogEntry',
        ['LogEntry 里没有找到方法 sessionID()', '但有 sessionId'],
      ],
      [
        '方法引用不明确',
        'return numbers.stream().map(Integer::toString).toList();',
        '.map(',
        'incompatible types: cannot infer type-variable(s) R\n    (argument mismatch; invalid method reference\n      reference to toString is ambiguous\n        both method toString(int) in java.lang.Integer and method toString() in java.lang.Integer match)',
        ['toString 有几个', '换成 lambda'],
      ],
      [
        '方法引用的不是 static 方法',
        'return lines.stream().map(LogStats::one).toList();',
        'LogStats::one',
        'incompatible types: invalid method reference\n    unexpected instance method one(java.lang.String) found in unbound lookup',
        ['one 不是 static', 'this::one'],
      ],
      [
        '匿名子类漏写 protected',
        '@Override boolean removeEldestEntry(Map.Entry<String, String> eldest) { return true; }',
        'boolean removeEldestEntry',
        'removeEldestEntry(java.util.Map.Entry<java.lang.String,java.lang.String>) in <anonymous lesson.LogStats$1> cannot override removeEldestEntry(java.util.Map.Entry<K,V>) in java.util.LinkedHashMap\n  attempting to assign weaker access privileges; was protected',
        ['匿名子类的 removeEldestEntry', '前面要写 protected', 'LinkedHashMap'],
      ],
      [
        '重写时没写访问级别',
        'String toString() { return ""; }',
        'String toString',
        'toString() in lesson.LogStats cannot override toString() in java.lang.Object\n  attempting to assign weaker access privileges; was public',
        ['LogStats 的 toString()', '前面要写 public', '什么都不写'],
      ],
      [
        '= {} 当成对象',
        'Map<String, Long> totals = {};',
        '{};',
        'illegal initializer for java.util.Map<java.lang.String,java.lang.Long>',
        ['Java 没有对象字面量', 'new HashMap<>()', 'Map.of('],
      ],
      [
        '= {…} 当成列表',
        'List<Integer> numbers = {1, 2};',
        '{1',
        'illegal initializer for java.util.List<java.lang.Integer>',
        ['只能用来写数组', 'new ArrayList<>()', 'List.of('],
      ],
      [
        '= {键: 值}',
        'Map<String, Long> totals = {"a": 1L};',
        ': 1L',
        "'}' expected",
        ['Java 没有对象字面量'],
      ],
      ['return {}', 'return {};', '{}', 'illegal start of expression', ['Java 没有对象字面量']],
      [
        '赋值时写 {…}',
        'int[] a; a = {1, 2};',
        '{1',
        'illegal start of expression',
        ['new int[] {1, 2}'],
      ],
      [
        'record 的组件漏了括号',
        'return logs.stream().mapToLong(log -> log.latencyMs).sum();',
        '.latencyMs',
        'latencyMs has private access in lesson.LogEntry',
        ['LogEntry 是 record', '加括号', 'latencyMs()'],
      ],
      [
        '方法引用写成了点',
        'return logs.stream().filter(LogEntry.error).count();',
        '.error',
        'error has private access in lesson.LogEntry',
        ['LogEntry::error'],
      ],
      [
        '小数传给 float',
        'return new Box(0.75);',
        '0.75',
        'incompatible types: possible lossy conversion from double to float',
        ['0.75f'],
      ],
      [
        '整数传给 Long',
        'return latencies.reduce(0, Long::sum);',
        '.reduce(',
        'no suitable method found for reduce(int,Long::sum)\n    method java.util.stream.Stream.reduce(java.lang.Long,java.util.function.BinaryOperator<java.lang.Long>) is not applicable\n      (argument mismatch; int cannot be converted to java.lang.Long)\n    method java.util.stream.Stream.<U>reduce(U,java.util.function.BinaryOperator<U>) is not applicable\n      (cannot infer type-variable(s) U\n        (actual and formal argument lists differ in length))',
        ['reduce', '需要 Long，给的是 int', '0L'],
      ],
      [
        '无参方法漏了括号',
        'return logs.size;',
        '.size',
        'cannot find symbol\n  symbol:   variable size\n  location: variable logs of type java.util.List<lesson.LogEntry>',
        ['size()', '加括号'],
      ],
      [
        '收集器漏了 Collectors.',
        'return logs.stream().collect(Collectors.groupingBy(LogEntry::model, counting()));',
        'counting()',
        'cannot find symbol\n  symbol:   method counting()\n  location: class lesson.LogStats',
        ['Collectors.counting()'],
      ],
      [
        '在 lambda 里计数',
        'logs.forEach(log -> { if (log.error()) errors++; });',
        'errors++',
        'local variables referenced from a lambda expression must be final or effectively final',
        ['不能改', 'count()'],
      ],
      [
        'lambda 的大括号里漏了 return',
        'return logs.stream().map(log -> { log.model(); }).toList();',
        '.map(',
        'method map in interface java.util.stream.Stream<T> cannot be applied to given types;\n  required: java.util.function.Function<? super lesson.LogEntry,? extends R>\n  found:    (log)->{ log.model(); }\n  reason: cannot infer type-variable(s) R\n      (argument mismatch; bad return type in lambda expression\n        missing return value)',
        ['map', '写 return', '去掉大括号'],
      ],
      [
        'comparing 后面接 reversed',
        'return logs.stream().sorted(Comparator.comparing(log -> log.latencyMs()).reversed()).toList();',
        '.latencyMs',
        'cannot find symbol\n  symbol:   method latencyMs()\n  location: variable log of type java.lang.Object',
        ['reversed()', '写出参数的类型', '(类型 x) ->'],
      ],
      [
        'Set 当 List 返回',
        'return totals.keySet();',
        '.keySet',
        'incompatible types: java.util.Set<java.lang.String> cannot be converted to java.util.List<java.lang.String>',
        ['需要 List<String>，给的是 Set<String>', 'List.copyOf('],
      ],
    ])('%s', (_, code, at, error, expected) => {
      const text = note(code, at, error);
      for (const part of expected) expect(text).toContain(part);
    });

    it('自己定义的受检异常，说可以改成继承 RuntimeException', () => {
      const code =
        'void load() { throw new AgentException(); }\nstatic class AgentException extends Exception {}';
      const error = (type: string) =>
        `unreported exception ${type}; must be caught or declared to be thrown`;
      expect(note(code, 'throw', error('lesson.AgentException'))).toContain(
        '继承 RuntimeException',
      );
      expect(note(code, 'throw', error('java.io.IOException'))).not.toContain('RuntimeException');
    });

    it('类已经导入时，不说忘了 import，说类名不能当值用', () => {
      const error =
        'cannot find symbol\n  symbol:   variable TreeMap\n  location: class lesson.LogStats';
      const code =
        'return logs.collect(Collectors.groupingBy(LogEntry::model, TreeMap, counting()));';
      for (const imports of ['import java.util.TreeMap;', 'import java.util.*;']) {
        const text = note(code, 'TreeMap', error, imports);
        expect(text).toContain('TreeMap::new');
        expect(text).not.toContain('忘了 import');
      }
      expect(note(code, 'TreeMap', error)).toContain('忘了 import java.util.TreeMap');
    });

    it('Map 用方括号取值：只说 get 和 put，不叫人转成整数', () => {
      const code = 'return tokens[model];';
      const found = notes(code, [
        ['model]', 'incompatible types: java.lang.String cannot be converted to int'],
        ['[model', 'array required, but java.util.Map<java.lang.String,java.lang.Long> found'],
      ]);
      expect(found).toHaveLength(1);
      expect(found[0]).toContain('get(键)');
      expect(found[0]).toContain('put(键, 值)');
      expect(found[0]).not.toContain('charAt');
    });

    it('匿名子类创建不出来时，花括号里连带的错误不列', () => {
      const code = [
        'return new LinkedHashMap<>(16, 0.75, true) {',
        '  @Override',
        '  protected boolean removeEldestEntry(Map.Entry<String, String> eldest) {',
        '    return size() > 3;',
        '  }',
        '};',
      ].join('\n');
      const found = notes(code, [
        ['new Linked', 'cannot infer type arguments for java.util.LinkedHashMap<>'],
        ['@Override', 'method does not override or implement a method from a supertype'],
        ['size()', 'cannot find symbol\n  symbol: method size()'],
      ]);
      expect(found).toHaveLength(1);
      expect(found[0]).toContain('LinkedHashMap 的构造方法');
      expect(found[0]).toContain('0.75f');
    });

    it('包声明写错排在最前，找不到这个类的连带错误不列', () => {
      const money = 'src/main/java/lesson/Money.java';
      const failure = describeBuildFailure(
        [
          `[ERROR] /tmp/run/project/${STATS}:[2,3] cannot find symbol\n  symbol:   class Money\n  location: class lesson.LogStats`,
          `[ERROR] /tmp/run/project/${STATS}:[4,3] int cannot be dereferenced`,
        ].join('\n'),
        source({
          [STATS]: 'package lesson;\nMoney m;',
          [money]: 'package lessons;\nclass Money {}',
        }),
      );
      const lines = (failure?.actual ?? '').split('\n').filter((line) => !line.startsWith('  '));
      expect(failure?.message).toContain('2 处错误');
      expect(lines[0]).toMatch(/Money\.java 第 1 行：包声明和目录对不上/);
      expect(lines[1]).toContain('LogStats.java 第 4 行');
      expect(failure?.actual).not.toContain('没有找到类 Money');
    });
  });

  it('没有声明的类型参数，说明要在返回类型前面写 <T>', () => {
    const more = ['symbol:   class T', 'location: class lesson.App'];
    expect(actual('cannot find symbol', more)).toContain('在返回类型前面写 <T>');
  });

  describe('switch 没有覆盖全部情况', () => {
    const NOT_COVERED = 'the switch expression does not cover all possible input values';
    const EVENT = `sealed interface Event {
    record Delta(String text) implements Event {}
    record Asked(String tool, boolean ok) implements Event {}
    record Done(String output) implements Event {}
}`;
    const inSwitch = (cases: string, files = {}) => {
      const app = `class App {\n  static Object f(Object x) {\n    // 说明里的 } 不算\n    return switch (x) {\n${cases}\n    };\n  }\n}`;
      return describeBuildFailure(
        `[ERROR] /tmp/run/project/${APP}:[4,12] ${NOT_COVERED}`,
        source({ [APP]: app, ...files }),
      )?.actual?.split('\n')[0];
    };

    it('枚举：列出缺的值，叫人别加 default', () => {
      const files = {
        'src/main/java/lesson/Role.java':
          'enum Role {\n  /** 用户 */ USER("a"), MODEL("b"),\n  TOOL("c") { };\n  Role(String x) {}\n  void USER_ONLY() {}\n}',
      };
      const note = inSwitch('case USER -> 1;\ncase Role.MODEL -> "case TOOL ->";', files);
      expect(note).toContain('缺少 TOOL');
      expect(note).toContain('不要加 default');
      expect(note).not.toContain('USER_ONLY');
    });

    it('密封类型：带 when 的分支不算覆盖', () => {
      const note = inSwitch(
        'case Event.Delta d -> 1;\ncase Asked a when a.ok() -> 2;\ncase Done(String output) -> 3;',
        { 'src/main/java/lesson/Event.java': EVENT },
      );
      expect(note).toContain('缺少 Asked');
      expect(note).not.toMatch(/缺少.*(?:Delta|Done)/);
      expect(note).toContain('不要加 default');
      expect(note).toContain('when');
    });

    it('密封类型：permits 列在别的文件里的子类型', () => {
      const files = {
        'src/main/java/lesson/Shape.java':
          'public sealed interface Shape permits Circle, lesson.Square {}',
        'src/main/java/lesson/Circle.java': 'record Circle() implements Shape {}',
        'src/main/java/lesson/Square.java': 'record Square() implements Shape {}',
      };
      expect(inSwitch('case Circle c -> 1;', files)).toContain('缺少 Square');
    });

    it.each(['case "a" -> 1;', 'case 1, 2 -> 1;', "case 'x': yield 1;"])(
      '字符串和数字列不完，要加 default：%s',
      (cases) => {
        const note = inSwitch(cases);
        expect(note).toContain('加 default');
        expect(note).not.toContain('不要加 default');
      },
    );

    it('看不出是什么类型时，两种情况都说', () => {
      expect(inSwitch('case Foo f -> 1;')).toMatch(/枚举和密封类型.*不要加 default.*其他类型/);
    });
  });

  describe('包声明和目录对不上', () => {
    const MONEY = 'src/main/java/com/mll/transcript/Money.java';
    const USER = 'src/main/java/com/mll/transcript/Message.java';
    const judge = (first: string, duplicate: string) =>
      describeBuildFailure(
        [
          `[ERROR] /tmp/run/project/${MONEY}:[4,14] duplicate class: ${duplicate}`,
          `[ERROR] /tmp/run/project/${USER}:[6,49] cannot access com.mll.transcript.Money`,
          `  bad source file: /tmp/run/project/${MONEY}`,
          '    file does not contain class com.mll.transcript.Money',
          '    Please remove or make sure it appears in the correct subdirectory of the sourcepath.',
        ].join('\n'),
        source({ [MONEY]: `${first}\n\n/** 金额 */\npublic final class Money {}`, [USER]: '' }),
      );

    it.each([
      [
        '写错',
        'package com.mll.transcripts;',
        'com.mll.transcripts.Money',
        '现在写的是 com.mll.transcripts',
      ],
      ['漏写', '', 'Money', '缺少包声明'],
    ])('%s时说明应该写什么，不说类写了两次，也不列连带的错误', (_, first, name, expected) => {
      const failure = judge(first, name);
      expect(failure?.message).toContain('1 处错误');
      expect(failure?.actual).toMatch(/^workspace\/9\.1\/\S+Money\.java 第 1 行：/);
      expect(failure?.actual).toContain('package com.mll.transcript;');
      expect(failure?.actual).toContain(expected);
      expect(failure?.actual).not.toContain('写了两次');
      expect(failure?.actual).not.toContain('Message.java');
      expect(`${failure?.actual}${failure?.stack}`).not.toContain('/tmp/run');
    });

    it('包声明没错时，仍然说类写了两次', () => {
      const failure = judge('package com.mll.transcript;', 'com.mll.transcript.Money');
      expect(failure?.actual).toContain('写了两次');
    });
  });

  it('错误报在没改过的文件里时，不教人去改调用的地方', () => {
    const files = {
      [APP]: 'class App {\n    void run() {\n        Text.count("a", 1L);\n    }\n}',
      'src/main/java/lesson/Text.java':
        'class Text {\n    static int count(String a, String b) { }\n}',
    };
    const failure = describeBuildFailure(
      `[ERROR] /tmp/run/project/${APP}:[3,9] incompatible types: long cannot be converted to java.lang.String`,
      source(files, [APP]),
    );
    expect(failure?.actual).toContain('Text.java 第 2 行');
    expect(failure?.actual).toContain('声明');
    expect(failure?.actual).not.toContain('String.valueOf');
  });

  it.each([
    [
      "Unrecognised tag: 'build' (position: START_TAG seen ...</dependency>\\n  <build>... @23:10)  @ line 23, column 10",
      '第 23 行：<build> 不该出现在这里',
    ],
    [
      'end tag name </project> must match start tag name <dependencies> from line 13 (position: TEXT seen ... @40:11)  @ line 40, column 11',
      '第 40 行：第 13 行的 <dependencies> 还没有写结束标签，就遇到了 </project>',
    ],
  ])('pom.xml 写错时给行号和中文说明，同一句只写一次：%s', (reason, expected) => {
    const failure = describeBuildFailure(
      [
        '[ERROR] [ERROR] Some problems were encountered while processing the POMs:',
        `[FATAL] Non-parseable POM /tmp/run/project/pom.xml: ${reason}`,
        '[ERROR]   The project  (/tmp/run/project/pom.xml) has 1 error',
        `[ERROR]     Non-parseable POM /tmp/run/project/pom.xml: ${reason} -> [Help 2]`,
      ].join('\n'),
      source(),
    );
    expect(failure?.actual).toContain(`workspace/9.1/pom.xml ${expected}`);
    expect(failure?.actual?.match(/Maven 原文/g)).toHaveLength(1);
    expect(failure?.actual).not.toContain('has 1 error');
  });

  describe('Maven 的其他错误', () => {
    /** 判题时 Maven 的输出：每条说两遍，后一遍前面有文件名 */
    const problem = (file: string, text: string) =>
      [
        '[ERROR] [ERROR] Some problems were encountered while processing the POMs:',
        `[ERROR] ${text}`,
        ' @ ',
        '[ERROR] The build could not read 1 project -> [Help 1]',
        '[ERROR]   ',
        `[ERROR]   The project com.mll:app:1.0.0 (/tmp/run/project/${file}) has 1 error`,
        `[ERROR]     ${text} -> [Help 2]`,
        '[ERROR] ',
        '[ERROR] To see the full stack trace of the errors, re-run Maven with the -e switch.',
        '[ERROR] [Help 1] http://cwiki.apache.org/confluence/display/MAVEN/ProjectBuildingException',
      ].join('\n');
    const goal = (text: string) =>
      [
        '[ERROR] core ......................................... FAILURE [  0.138 s]',
        '[ERROR] BUILD FAILURE',
        `[ERROR] ${text}`,
        '[ERROR] ',
        '[ERROR] After correcting the problems, you can resume the build with the command',
        '[ERROR]   mvn <args> -rf :core',
      ].join('\n');
    const CLI = 'cli/pom.xml';
    const OFFLINE =
      'Cannot access central (https://repo.maven.apache.org/maven2) in offline mode and the artifact';

    it.each<[string, string, string[]]>([
      [
        '没写依赖的版本',
        problem(
          CLI,
          "'dependencies.dependency.version' for org.slf4j:slf4j-nop:jar is missing. @ line 21, column 17",
        ),
        ['cli/pom.xml 第 21 行', 'org.slf4j:slf4j-nop 没有写版本', 'dependencyManagement'],
      ],
      [
        '模块目录名写错',
        problem(
          'pom.xml',
          'Child module /tmp/run/project/notes-cor of /tmp/run/project/pom.xml does not exist @',
        ),
        ['workspace/9.1/pom.xml', '<modules> 里的 notes-cor', '目录'],
      ],
      [
        '父工程的坐标不一致',
        problem(
          CLI,
          "Non-resolvable parent POM for com.mll:core:1.0.1: The following artifacts could not be resolved: com.mll:parent:pom:1.0.1 (absent): prefixes: Path com/mll/parent/1.0.1/parent-1.0.1.pom NOT allowed from central and 'parent.relativePath' points at wrong local POM @ line 5, column 11",
        ),
        ['cli/pom.xml 第 5 行', '找不到父工程 com.mll:parent:1.0.1', '<parent>'],
      ],
      [
        '标签名拼错（Invalid POM）',
        problem(
          CLI,
          "Invalid POM /tmp/run/project/cli/pom.xml: Unrecognised tag: 'dependancies' (position: START_TAG seen ...<dependancies>... @12:17)  @ /tmp/run/project/cli/pom.xml, line 12, column 17",
        ),
        ['cli/pom.xml 第 12 行', '<dependancies> 不该出现在这里'],
      ],
      [
        '空文件',
        problem(CLI, 'Non-readable POM /tmp/run/project/cli/pom.xml: input contained no data @'),
        ['cli/pom.xml：', '文件是空的'],
      ],
      [
        '少了最后的结束标签',
        problem(
          CLI,
          'Non-readable POM /tmp/run/project/cli/pom.xml: no more data available - expected end tag </project> to close start tag <project> from line 1, parser stopped on END_TAG seen ...</build>\\n\\n... @87:1',
        ),
        ['第 1 行的 <project> 没有写结束标签'],
      ],
      [
        '注释里有两个减号',
        problem(
          CLI,
          'Non-parseable POM /tmp/run/project/cli/pom.xml: in comment after two dashes (--) next character must be > not   (position: END_TAG seen ... @55:14)  @ line 55, column 14',
        ),
        ['第 55 行', '注释里不能有连着的两个减号'],
      ],
      [
        '没转义的 &',
        problem(
          CLI,
          "Non-parseable POM /tmp/run/project/cli/pom.xml: entity reference names can not start with character ' ' (position: START_TAG seen ... @12:25)  @ line 12, column 25",
        ),
        ['第 12 行', '&amp;'],
      ],
      [
        '依赖写了两遍',
        problem(
          CLI,
          "'dependencies.dependency.(groupId:artifactId:type:classifier)' must be unique: org.apache.commons:commons-text:jar -> version 1.10.0 vs (?) @ line 18, column 17",
        ),
        ['第 18 行', 'org.apache.commons:commons-text 写了两遍'],
      ],
      [
        'parent 里没写版本',
        problem(CLI, "'parent.version' is missing. @ line 5, column 11"),
        ['第 5 行', '<parent> 里没有写 <version>'],
      ],
      [
        '没有 groupId',
        problem(CLI, "'groupId' is missing. @ line 3, column 110"),
        ['没有写 <groupId>', '<parent>'],
      ],
      [
        '有模块却不是 pom',
        problem(
          'pom.xml',
          "'packaging' with value 'jar' is invalid. Aggregator projects require 'pom' as packaging. @ line 3, column 110",
        ),
        ['<packaging>pom</packaging>'],
      ],
      [
        '模块互相依赖',
        "[ERROR] [ERROR] The projects in the reactor contain a cyclic reference: Edge between 'Vertex{label='a'}' and 'Vertex{label='b'}' introduces to cycle in the graph com.mll:core:1.0.0 --> com.mll:cli:1.0.0 --> com.mll:core:1.0.0 -> [Help 1]",
        ['绕成了一圈', 'com.mll:core → com.mll:cli → com.mll:core'],
      ],
      [
        '目标名写错',
        goal(
          "Could not find goal 'shaded' in plugin org.apache.maven.plugins:maven-shade-plugin:3.6.0 among available goals help, shade -> [Help 1]",
        ),
        ['maven-shade-plugin 没有 shaded 这个目标', 'help、shade', '<goal>'],
      ],
      [
        '插件配置里的类名写错',
        goal(
          "Failed to execute goal org.apache.maven.plugins:maven-shade-plugin:3.6.0:shade (default) on project cli: Unable to parse configuration of mojo org.apache.maven.plugins:maven-shade-plugin:3.6.0:shade for parameter transformers: Cannot load implementation hint 'org.apache.maven.plugins.shade.resource.ManifestTransformer' -> [Help 1]",
        ),
        ['maven-shade-plugin', '<transformers>', '没有 ManifestTransformer 这个类'],
      ],
      [
        '插件没写版本',
        goal(
          "Error resolving version for plugin 'org.apache.maven.plugins:maven-shade-plugin' from the repositories [local (/tmp/m2), central (https://repo.maven.apache.org/maven2)]: Plugin not found in any plugin repository -> [Help 1]",
        ),
        ['maven-shade-plugin 没有写版本', '<version>'],
      ],
      [
        '属性没有定义',
        goal(
          `Failed to execute goal on project core: Could not resolve dependencies for project com.mll:core:jar:1.0.0\n[ERROR] dependency: org.apache.commons:commons-lang3:jar:\${lang3.verson} (compile)\n[ERROR] \t${OFFLINE} org.apache.commons:commons-lang3:jar:\${lang3.verson} has not been downloaded from it before.\n[ERROR] -> [Help 1]`,
        ),
        ['${lang3.verson}', '没有定义这个属性', '<properties>'],
      ],
      [
        'release 写错',
        goal(
          'Failed to execute goal org.apache.maven.plugins:maven-compiler-plugin:3.13.0:compile (default-compile) on project core: Fatal error compiling: error: release version java21 not supported -> [Help 1]',
        ),
        ['java21', '只写数字', 'maven.compiler.release'],
      ],
    ])('%s', (_, output, expected) => {
      const failure = describeBuildFailure(output, source());
      const [note = '', ...rest] = (failure?.actual ?? '')
        .split('\n')
        .filter((line) => !line.startsWith('  '));
      expect(rest).toEqual([]);
      for (const part of expected) expect(note).toContain(part);
      expect(failure?.actual).not.toMatch(/\/tmp\/run|\[Help|\[ERROR\]|has 1 error/);
      expect(failure?.actual?.match(/Maven 原文/g)).toHaveLength(1);
    });

    it('Windows 的路径、带空格的路径也写成练习目录里的', () => {
      const stage = 'C:\\Users\\Li Lei\\run\\project';
      const failure = describeBuildFailure(
        `[ERROR]   The project com.mll:app:1.0.0 (${stage}\\cli\\pom.xml) has 1 error\n[ERROR]     Non-parseable POM ${stage}\\cli\\pom.xml: end tag name </b> must match start tag name <a> from line 1 (position: TEXT)  @ line 3, column 2`,
        { ...source(), stage },
      );
      expect(failure?.actual).toMatch(/^workspace\/9\.1\/cli\/pom\.xml 第 3 行：第 1 行的 <a>/);
    });

    it('中央仓库里没有这个 groupId 时，说依赖不存在', () => {
      const failure = describeBuildFailure(
        goal(
          'Failed to execute goal on project cli: Could not resolve dependencies for project com.mll:cli:jar:1.0.0\n[ERROR] dependency: com.mll:corx:jar:1.0.0 (compile)\n[ERROR] \tprefixes: Path com/mll/corx/1.0.0/corx-1.0.0.jar NOT allowed from central',
        ),
        source(),
      );
      expect(failure?.message).toContain('仓库中不存在的依赖或插件：com.mll:corx:jar:1.0.0');
    });

    it('父工程是没下载下来才找不到的，不当成 pom.xml 写错', () => {
      const output = problem(
        'pom.xml',
        "Non-resolvable parent POM for com.mll.lessons:lesson-9-12-spring-container-solution:0.0.0: The following artifacts could not be resolved: org.springframework.boot:spring-boot-starter-parent:pom:3.5.0 (absent): Could not transfer artifact org.springframework.boot:spring-boot-starter-parent:pom:3.5.0 from/to central (https://repo.maven.apache.org/maven2): status code: 429, reason phrase: Too Many Requests (429) and 'parent.relativePath' points at no local POM @ line 5, column 13",
      );
      expect(describeBuildFailure(output, source())).toBeUndefined();
      expect(looksLikeNetworkFailure(output)).toBe(true);
    });

    it('JDK 太低时不当成 pom.xml 写错', () => {
      const output = goal('Fatal error compiling: error: release version 21 not supported');
      expect(describeBuildFailure(output, source())).toBeUndefined();
    });

    it('认不出的错误：去掉重复、模块进度和帮助提示', () => {
      const text = 'Failed to execute goal some:plugin:1.0:run on project core: 新的说法';
      expect(mavenErrors(`${goal(`${text} -> [Help 1]`)}\n[ERROR]   ${text}`)).toBe(text);
    });
  });

  it.each([
    ['if a > 1 {', "'(' expected", '圆括号'],
    ['for (String x in xs) {', "';' expected", '中间是冒号'],
    ['return a === 1;', 'illegal start of expression', '没有 ==='],
    ["return 'abc';", 'unclosed character literal', '双引号'],
    ['return 1；', "illegal character: '\\uff1b'", '中文标点'],
    ['class', '<编译器新增的说法> expected', '语法错误'],
  ])('语法错误按写错的那一行说明：%s', (line, text, expected) => {
    expect(actual(text, [], line)).toContain(expected);
  });

  it('record 没有 getX 方法', () => {
    const files = { 'src/main/java/lesson/P.java': 'record P(int size) {}' };
    const more = ['symbol:   method getSize()', 'location: variable p of type lesson.P'];
    expect(actual('cannot find symbol', more, '', files)).toContain('写 size()');
  });

  const files = {
    [APP]: 'class App {\n    void run() {\n        new Service(null).save("a");\n    }\n}',
    'src/main/java/lesson/Service.java':
      'class Service {\n    Service(Store s, int n) {\n    }\n\n    void Save(String a) { }\n}',
    'src/main/java/lesson/Store.java': 'interface Store {\n    void put(String a, int b);\n}',
    'src/test/java/lesson/GradeTest.java': 'class GradeTest { }',
  };
  const point = (file: string, text: string) =>
    describeBuildFailure(`[ERROR] /tmp/run/project/${file}:[3,9] ${text}`, source(files, [APP]));

  it.each([
    [
      '方法名大小写',
      'cannot find symbol\n  symbol:   method save(java.lang.String)\n  location: class lesson.Service',
      'Service.java 第 5 行',
    ],
    [
      '构造方法的参数',
      'constructor Service in class lesson.Service cannot be applied to given types;\n  required: lesson.Store,int\n  found:    <nulltype>',
      'Service.java 第 2 行',
    ],
  ])('错误报在没改过的文件里时，指到学习者的声明：%s', (_, text, place) => {
    const failure = point(APP, text);
    expect(failure?.message).toContain('报错的文件你没有改过');
    expect(failure?.actual?.split('：')[0]).toContain(place);
    expect(failure?.actual).toContain('App.java 第 3 行，这个文件和起始代码一样');
  });

  it('错误报在判题代码里时，也指到学习者的声明', () => {
    const failure = point(
      'src/test/java/lesson/GradeTest.java',
      'lesson.GradeTest.Fake is not abstract and does not override abstract method put(java.lang.String,int) in lesson.Store',
    );
    expect(failure?.actual?.split('：')[0]).toContain('Store.java 第 2 行');
  });
});

describe('Java 进程的内存上限', () => {
  it('默认 256 MB，--heap 可以放宽，超出范围时说明怎么写', () => {
    expect(testLimits(undefined)).toContain('-Xmx256m');
    expect(testLimits('512')).toContain('-Xmx512m');
    for (const heap of ['4096', '32', '512m']) expect(() => testLimits(heap)).toThrow('64～1024');
  });

  it('pom.xml 里自己写的 argLine 放在后面，以它为准', () => {
    const pom = '<configuration><argLine>-Xmx512m</argLine></configuration>';
    expect(limitArgLine(pom, '-Xmx256m')).toContain('<argLine>-Xmx256m -Xmx512m</argLine>');
    expect(limitArgLine('<properties><argLine/></properties>', '-Xmx256m')).not.toContain('Xmx');
    expect(hasArgLineProperty(pom)).toBe(false);
    expect(hasArgLineProperty('<properties>\n<argLine>-Xss2m</argLine></properties>')).toBe(true);
  });
});

describe('topLevelTypes', () => {
  it('列出带包名的顶层类型，嵌套的和注释里的不算', () => {
    const code = `package lesson;
// class Old {}
public final class App { static class Inner {} Class<?> type = App.class; }
record P(int x) {}
sealed interface S<T> permits A {}
enum E { A }
`;
    expect(topLevelTypes(code)).toEqual(['lesson.App', 'lesson.P', 'lesson.S', 'lesson.E']);
  });
});

describe('collectResults', () => {
  it('参数化用例有一次不通过就算不通过；没有结果的用例单独返回', () => {
    const { results, unfinished } = collectResults([
      { type: 'start', key: 'G#a' },
      { type: 'pass', key: 'G#a' },
      { type: 'fail', key: 'G#a', message: '第二组不对' },
      { type: 'pass', key: 'G#a' },
      { type: 'start', key: 'G#b' },
    ]);
    expect(results.get('G#a')).toMatchObject({ passed: false, message: '第二组不对' });
    expect(unfinished).toBe('G#b');
  });
});

it('没有跑到的用例标成没有结论，并写明原因', () => {
  const cases = ['a', 'b'].map((name) => ({ key: `G#${name}`, name, named: true }));
  const events = [{ type: 'pass' as const, key: 'G#a' }];
  const reason = { message: '测试进程没有跑到这一条', actual: '退出码是 1' };
  expect(finalResults(cases, events, reason)).toEqual([
    { name: 'a', passed: true },
    { name: 'b', passed: false, skipped: true, ...reason },
  ]);
});

const POM = `<project xmlns="http://maven.apache.org/POM/4.0.0">
  <modelVersion>4.0.0</modelVersion>
  <groupId>com.example</groupId><artifactId>lesson</artifactId><version>1</version>
  <properties>
    <project.build.sourceEncoding>UTF-8</project.build.sourceEncoding>
    <maven.compiler.release>21</maven.compiler.release>
  </properties>
  <dependencies><dependency>
    <groupId>org.junit.jupiter</groupId><artifactId>junit-jupiter</artifactId>
    <version>5.11.4</version><scope>test</scope>
  </dependency></dependencies>
  <build><plugins>
    <plugin><artifactId>maven-compiler-plugin</artifactId><version>3.13.0</version></plugin>
    <plugin><artifactId>maven-surefire-plugin</artifactId><version>3.5.2</version></plugin>
  </plugins></build>
</project>`;
const GRADE = `package lesson;

import mll.lessonkit.Grade;
import org.junit.jupiter.api.*;

class GradeTest {
    @Test
    @DisplayName("add 返回两数之和")
    void add() { Grade.equal("add(1, 2) 的结果不对", 3, App.add(1, 2)); }

    @Test
    @DisplayName("greet 返回问候")
    void greet() { Grade.equal("greet 的结果不对", "你好", App.greet()); }
}
`;

function judgeJava(
  add: string,
  options: string[] = [],
  more: Record<string, string> = {},
  grade = GRADE,
  env: NodeJS.ProcessEnv = {},
) {
  return runJudgeScript(
    'java.ts',
    {
      'pom.xml': POM,
      'src/main/java/lesson/App.java': `package lesson;\n\nclass App {\n    static int add(int a, int b) {\n        ${add}\n    }\n    static String greet() { return "你好"; }\n}\n`,
      // 学习者自己的测试不参与判题，编译不过也不影响
      'src/test/java/lesson/OwnTest.java': 'class {',
      ...more,
    },
    { 'src/test/java/lesson/GradeTest.java': grade },
    options,
    env,
  );
}

it.each([
  '\tCannot access central (https://repo.maven.apache.org/maven2) in offline mode and the artifact a:b:jar:1 has not been downloaded from it before.',
  'Could not resolve dependencies for project com.example:lesson:jar:1',
  'Plugin org.apache.maven.plugins:maven-surefire-plugin:3.5.2 or one of its dependencies could not be resolved:',
  'The following artifacts could not be resolved: org.apache.maven.surefire:surefire-junit-platform:jar:3.5.2 (absent)',
  'Failed to execute goal on project lesson: Could not collect dependencies for project com.example:lesson:jar:1',
  'Failed to read artifact descriptor for org.apache.commons:commons-text:jar:1.12.0',
  '\tCould not find artifact a:b:jar:1 in central (https://repo.maven.apache.org/maven2)',
  '\tCould not transfer artifact a:b:jar:1 from/to central (https://repo.maven.apache.org/maven2): Connection refused',
  '\ta:b:jar:1 was not found in https://repo.maven.apache.org/maven2 during a previous attempt. This failure was cached in the local repository',
])('认出 Maven 缺构件的说法：%s', (line) => {
  expect(MISSING_ARTIFACT.test(`[ERROR] ${line}`)).toBe(true);
});

describe.skipIf(process.platform === 'win32')('测试进程中途没有了', () => {
  /** 假的 mvn：给第一条用例留下结果，打印 output 后以 1 退出 */
  const judgeWithFakeMaven = (output: string) =>
    judgeWithScript([
      `[ -s "$MLL_JUDGE_EVENTS" ] || echo '{"type":"pass","key":"GradeTest#add"}' >> "$MLL_JUDGE_EVENTS"`,
      `printf '%s\\n' '${output}'`,
      'exit 1',
    ]);
  const judgeWithScript = (
    script: string[],
    options: string[] = [],
    env: NodeJS.ProcessEnv = {},
  ) => {
    const bin = mkdtempSync(join(tmpdir(), '假的 mvn-'));
    try {
      const lines = [
        '#!/bin/sh',
        'case " $* " in *" -v "*|*" --version "*) echo "Apache Maven 3.9.9"; echo "Java version: 21.0.2, vendor: x"; exit 0;; esac',
        ...script,
      ];
      writeFileSync(join(bin, 'mvn'), `${lines.join('\n')}\n`, { mode: 0o755 });
      const path = `${bin}:${process.env.PATH ?? ''}`;
      return runJudgeScript(
        'java.ts',
        { 'pom.xml': POM, 'src/main/java/lesson/App.java': 'package lesson;\nclass App {}\n' },
        { 'src/test/java/lesson/GradeTest.java': GRADE },
        options,
        { PATH: path, ...env },
      ).report;
    } finally {
      rmSync(bin, { recursive: true, force: true });
    }
  };

  describe('用例里启动的 Maven 缺依赖，说明里只剩中文', () => {
    const MISS = "echo '[ERROR] Cannot access central in offline mode'";
    const FAILED = `echo '{"type":"fail","key":"GradeTest#add","message":"缺少依赖"}' >> "$MLL_JUDGE_EVENTS"`;
    const PASSED = `for name in add greet; do echo '{"type":"pass","key":"GradeTest#'$name'"}' >> "$MLL_JUDGE_EVENTS"; done`;
    const run = (offline: string, online: string) =>
      judgeWithScript([
        'here=$(dirname "$0")',
        // 准备依赖：离线、联网各走一支
        `if [ -n "$MLL_JUDGE_PREPARE" ]; then case "$*" in *" -U "*) ${online};; *) ${offline};; esac; exit; fi`,
        `if [ -f "$here/downloaded" ]; then ${PASSED}; exit 0; fi`,
        FAILED,
        'exit 1',
      ]);

    it('缺的是判题自己要用的：联网下载后重新判', () => {
      const report = run(`${MISS}; exit 1`, 'touch "$here/downloaded"; exit 0');
      expect(report.results.map((result) => result.passed)).toEqual([true, true]);
    });

    it('下载不了时算环境问题，不说成学习者的工程缺依赖', () => {
      const report = run(
        `${MISS}; exit 1`,
        "echo '[ERROR] Could not transfer artifact a:b:jar:1 from/to central: Connection refused'; exit 1",
      );
      expect(report.environment).toContain('判题需要的依赖没有下载完整');
      expect(report.environment).toContain('Connection refused');
    });

    it('判题自己要用的都在，用例把 Maven 的原文也打印出来：仍然保留用例的说明', () => {
      const report = judgeWithScript([
        '[ -n "$MLL_JUDGE_PREPARE" ] && exit 0',
        FAILED,
        "echo '[ERROR] Could not resolve dependencies for project notes-core:jar:1'",
        'exit 1',
      ]);
      expect(report.environment).toBeUndefined();
      expect(report.results[0]).toMatchObject({ passed: false, message: '缺少依赖' });
    });

    it('判题自己要用的都在：缺的是学习者的工程写的，不联网，保留用例的说明', () => {
      const report = run('exit 0', 'touch "$here/downloaded"; exit 0');
      expect(report.results[0]).toMatchObject({ passed: false, message: '缺少依赖' });
    });
  });

  it('没有留下结果的用例写明没有跑到，附上错误和退出码', () => {
    const { results } = judgeWithFakeMaven(
      '[ERROR] The forked VM terminated without properly saying goodbye\nProcess Exit Code: 134',
    );
    expect(results[0]).toEqual({ name: 'add 返回两数之和', passed: true });
    expect(results[1]).toEqual({
      name: 'greet 返回问候',
      passed: false,
      skipped: true,
      message: '测试进程没有跑到这一条，说不出你的代码对不对',
      expected: '每条要求都实际运行一次',
      actual:
        'Maven 的退出码是 1，测试进程的退出码是 134\nThe forked VM terminated without properly saying goodbye',
    });
  });

  it('再起的进程到总限时还没跑完：结束它，没有结论的写明还没有验证', () => {
    const { results } = judgeWithScript(
      [
        // 第一次给第一条留下结果就退出；再起的那一次开始了第二条，一直不结束
        `if [ ! -s "$MLL_JUDGE_EVENTS" ]; then echo '{"type":"pass","key":"GradeTest#add"}' >> "$MLL_JUDGE_EVENTS"; exit 1; fi`,
        `echo '{"type":"start","key":"GradeTest#greet"}' >> "$MLL_JUDGE_EVENTS"`,
        'exec sleep 60',
      ],
      ['--case-timeout', '1'],
      { LESSON_TIMEOUT_MS: '11500' },
    );
    expect(results[0]).toEqual({ name: 'add 返回两数之和', passed: true });
    expect(results[1]).toMatchObject({ passed: false, skipped: true });
    expect(results[1]?.message).toContain('判题的时间用完了');
  }, 30_000);
});

const mavenJava = spawnSync('mvn', ['-v'], {
  encoding: 'utf8',
  shell: process.platform === 'win32',
});
const ready =
  checkTool('maven').ok && Number(/Java version: (\d+)/.exec(mavenJava.stdout ?? '')?.[1]) >= 21;

/** 中央仓库限流、网络慢时，第一次下载依赖可能要几分钟 */
const DOWNLOAD_LIMIT_MS = 300_000;

describe.runIf(ready)('Java 判题', { timeout: 300_000 }, () => {
  // 下面每次判题最多等 120 秒，依赖不在本地时下载也算在内。先单独判一次最小的工程，把依赖下载好。
  // --package 多用一个打包插件，根目录没有 pom.xml 的用例会用到
  beforeAll(() => {
    let problem: string;
    try {
      const { report, code, output } = runJudgeScript(
        'java.ts',
        { 'pom.xml': POM, 'src/main/java/lesson/App.java': 'package lesson;\n\nclass App {}\n' },
        {
          'src/test/java/lesson/GradeTest.java': `package lesson;
import org.junit.jupiter.api.*;

class GradeTest {
    @Test @DisplayName("依赖齐全") void ready() {}
}
`,
        },
        ['--package'],
        {},
        undefined,
        DOWNLOAD_LIMIT_MS,
      );
      if (code === 0 && report.results[0]?.passed) return;
      problem = report.environment ?? `${JSON.stringify(report.results)}\n${output.slice(-2000)}`;
    } catch (error) {
      problem = String(error);
    }
    throw new Error(`准备 Java 判题的依赖没有成功，这一组用例都没有运行：\n${problem}`);
  }, DOWNLOAD_LIMIT_MS);

  describe('由谁调用测试方法', () => {
    const APP = {
      'src/main/java/lesson/App.java': `package lesson;

import java.util.*;

class App {
    static final List<byte[]> KEPT = new ArrayList<>();

    static void paced() throws InterruptedException {
        while (KEPT.add(new byte[1000])) if (KEPT.size() % 10_000 == 0) Thread.sleep(20);
    }
}
`,
    };

    it('判题代码自带拦截器：不管怎样登记都照常执行，内存用完时说明里仍有行号', () => {
      const trace = `package lesson;
import java.lang.reflect.Method;
import java.util.*;
import org.junit.jupiter.api.*;
import org.junit.jupiter.api.extension.*;

class Trace implements InvocationInterceptor {
    static final List<String> SEEN = new ArrayList<>();

    @Override
    public void interceptBeforeEachMethod(
            Invocation<Void> invocation, ReflectiveInvocationContext<Method> method, ExtensionContext context)
            throws Throwable {
        SEEN.add("准备 " + context.getRequiredTestMethod().getName());
        invocation.proceed();
    }

    @Override
    public void interceptTestMethod(
            Invocation<Void> invocation, ReflectiveInvocationContext<Method> method, ExtensionContext context)
            throws Throwable {
        SEEN.add(context.getRequiredTestMethod().getName());
        invocation.proceed();
    }

    static void check(String... expected) {
        for (String name : expected) Assertions.assertTrue(SEEN.contains(name), "拦截器没有执行：" + name);
    }
}
`;
      const grade = (name: string, body: string) => ({
        [`src/test/java/lesson/${name}.java`]: `package lesson;
import org.junit.jupiter.api.*;
import org.junit.jupiter.api.extension.*;

${body}
`,
      });
      const { report } = runJudgeScript(
        'java.ts',
        { 'pom.xml': POM, ...APP },
        {
          'src/test/java/lesson/Trace.java': trace,
          ...grade(
            'ClassTest',
            `@ExtendWith(Trace.class)
class ClassTest {
    @BeforeEach void prepare() {}
    @Test @DisplayName("写在类上") void type() { Trace.check("准备 type", "type"); }
    @Test @DisplayName("内存用完") void memory() throws Exception { App.paced(); }
}`,
          ),
          ...grade(
            'FieldTest',
            `class FieldTest {
    @RegisterExtension final Trace trace = new Trace();
    @Test @DisplayName("写在字段上") void field() { Trace.check("field"); }
}`,
          ),
          ...grade(
            'MethodTest',
            `class MethodTest {
    @Test @ExtendWith(Trace.class) @DisplayName("写在方法上") void method() { Trace.check("method"); }
}`,
          ),
        },
        ['--heap', '128'],
      );
      const results = new Map(report?.results.map((result) => [result.name, result]));
      for (const name of ['写在类上', '写在字段上', '写在方法上']) {
        expect(results.get(name)).toEqual({ name, passed: true });
      }
      expect(results.get('内存用完')?.message).toMatch(/^内存用完了/);
      expect(results.get('内存用完')?.actual).toContain('App.java 第 9 行');
    });

    it('测试方法自己用反射调用代码：和 JUnit 一样按里层的异常处理', () => {
      const tests = `package lesson;
import java.lang.reflect.*;
import org.junit.jupiter.api.*;
import org.junit.jupiter.api.extension.*;

class GradeTest {
    static class Handler implements TestExecutionExceptionHandler {
        @Override
        public void handleTestExecutionException(ExtensionContext context, Throwable thrown) throws Throwable {
            if (!(thrown instanceof IllegalStateException)) throw thrown;
        }
    }

    static void unmet() { Assumptions.assumeTrue(false, "这个系统上不检查：没有这个信号"); }
    static void broken() { throw new IllegalStateException("坏了"); }
    static void call(String name) throws Exception { GradeTest.class.getDeclaredMethod(name).invoke(null); }

    @Test @DisplayName("假设不成立") void a() throws Exception { call("unmet"); }
    @Test @DisplayName("包了两层") void b() throws Exception {
        try { call("unmet"); } catch (InvocationTargetException e) { throw new InvocationTargetException(e); }
    }
    @Test @ExtendWith(Handler.class) @DisplayName("交给异常处理器") void c() throws Exception { call("broken"); }
}
`;
      const { report } = runJudgeScript(
        'java.ts',
        { 'pom.xml': POM, ...APP },
        { 'src/test/java/lesson/GradeTest.java': tests },
      );
      const [unmet, nested, handled] = report?.results ?? [];
      expect(unmet?.unsupported).toContain('没有这个信号');
      expect(nested?.unsupported).toContain('没有这个信号');
      expect(handled).toEqual({ name: '交给异常处理器', passed: true });
    });

    it('只在判题时自己调用；没有事件文件时照旧由 JUnit 调用', () => {
      const tests = {
        'src/test/java/lesson/GradeTest.java': `package lesson;
import org.junit.jupiter.api.*;

class GradeTest {
    @Test @DisplayName("调用者") void caller() {
        System.out.println("caller=" + new Throwable().getStackTrace()[1].getClassName());
    }
}
`,
      };
      const callerWith = (configuration: string) =>
        /caller=(\S+)/.exec(
          runJudgeScript(
            'java.ts',
            {
              'pom.xml': POM.replace(
                '<version>3.5.2</version>',
                `<version>3.5.2</version>${configuration}`,
              ),
              ...APP,
            },
            tests,
          ).output,
        )?.[1];
      expect(callerWith('')).toBe('mll.lessonkit.JudgeExtension');
      expect(
        callerWith(
          '<configuration><excludedEnvironmentVariables><variable>MLL_JUDGE_EVENTS</variable></excludedEnvironmentVariables></configuration>',
        ),
      ).toMatch(/^jdk\.internal\.reflect\./);
    });
  });

  describe('内存上限', () => {
    const heapTest = {
      'src/test/java/lesson/GradeTest.java': `package lesson;
import mll.lessonkit.Grade;
import org.junit.jupiter.api.*;

class GradeTest {
    @Test
    @DisplayName("堆上限")
    void heap() {
        throw Grade.failure("堆", "", Runtime.getRuntime().maxMemory() / 1024 / 1024 + " MB");
    }
}
`,
    };
    const heapOf = (pom: string, options: string[] = []) =>
      runJudgeScript('java.ts', { 'pom.xml': pom, ...APP }, heapTest, options).report?.results[0]
        ?.actual;
    const APP = { 'src/main/java/lesson/App.java': 'package lesson;\n\nclass App {}\n' };
    const configured = POM.replace(
      '<version>3.5.2</version>',
      '<version>3.5.2</version><configuration><argLine>-Xmx128m</argLine></configuration>',
    );

    it('默认 256 MB；--heap 放宽；pom.xml 里写了的以它为准', () => {
      expect(heapOf(POM)).toBe('256 MB');
      expect(heapOf(POM, ['--heap', '320'])).toBe('320 MB');
      expect(heapOf(configured, ['--heap', '320'])).toBe('128 MB');
    });

    it('堆满以后抛出来的是别的错误：仍然说明是内存', () => {
      const app = `package lesson;

import java.util.*;

class App {
    static final List<byte[]> KEPT = new ArrayList<>();

    static void fill() {
        try {
            while (true) KEPT.add(new byte[100_000]);
        } catch (OutOfMemoryError e) {
            KEPT.remove(KEPT.size() - 1);
        }
    }
}
`;
      const tests = `package lesson;
import org.junit.jupiter.api.*;

class GradeTest {
    @Test @DisplayName("占满") void a() { App.fill(); throw new NoClassDefFoundError("lesson/Other"); }
    @Test @DisplayName("没占满") void b() { throw new NoClassDefFoundError("lesson/Other"); }
}
`;
      const { report } = runJudgeScript(
        'java.ts',
        { 'pom.xml': POM, 'src/main/java/lesson/App.java': app },
        { 'src/test/java/lesson/GradeTest.java': tests },
        ['--heap', '128'],
      );
      expect(report?.results[0]?.message).toMatch(/^内存用完了/);
      expect(report?.results[1]?.message).not.toContain('内存');
    }, 60_000);

    it('不停追加数据：说明内存用完、上限是多少，不说成超时，后面的用例照常运行', () => {
      const app = `package lesson;

import java.util.*;

class App {
    static final List<byte[]> KEPT = new ArrayList<>();

    static void direct() {
        while (true) KEPT.add(new byte[1000]);
    }

    static void background() throws InterruptedException {
        Thread worker = new Thread(() -> { while (true) KEPT.add(new byte[1000]); });
        worker.start();
        new java.util.concurrent.CountDownLatch(1).await();
    }

    static void nodes() {
        List<Integer> all = new LinkedList<>();
        for (int i = 0; ; i++) all.add(i);
    }
}
`;
      const tests = `package lesson;
import org.junit.jupiter.api.*;

class GradeTest {
    @Test @DisplayName("直接追加") void a() { App.direct(); }
    @Test @DisplayName("别的线程里追加") void b() throws Exception { App.background(); }
    @Test @DisplayName("很多小对象") void c() { App.nodes(); }
    @Test @DisplayName("检查里调用") void d() { mll.lessonkit.Grade.doesNotThrow("不应当出错", () -> App.nodes()); }
    @Test @DisplayName("正常的用例") void e() {}
}
`;
      const { report } = runJudgeScript(
        'java.ts',
        { 'pom.xml': POM, 'src/main/java/lesson/App.java': app },
        { 'src/test/java/lesson/GradeTest.java': tests },
        ['--heap', '128'],
      );
      const [direct, background, nodes, checked, normal] = report?.results ?? [];
      for (const result of [direct, background, nodes, checked]) {
        expect(result?.message).toMatch(/^内存用完了/);
        expect(result?.message).toContain('128 MB');
        expect(result?.actual).toContain('OutOfMemoryError');
      }
      expect(direct?.actual).toContain('App.java 第 9 行');
      expect(background?.actual).toContain('App.java 第 13 行');
      expect(nodes?.actual).toContain('App.java 第');
      expect(normal?.passed).toBe(true);
    });

    it('内存不足被代码自己接住、又接着追加：堆一直是满的，仍然结束进程并说明是内存', () => {
      const app = `package lesson;

import java.util.*;

class App {
    static final List<byte[]> KEPT = new ArrayList<>();

    static void swallow() throws InterruptedException {
        new Thread(() -> {
            while (true) {
                try {
                    KEPT.add(new byte[1000]);
                } catch (OutOfMemoryError e) {
                }
            }
        }).start();
        new java.util.concurrent.CountDownLatch(1).await();
    }
}
`;
      // 第一条让进程退出：再起的进程有截止时间，说明写不出来时这条单测会失败，不会一直等
      const tests = `package lesson;
import org.junit.jupiter.api.*;

class GradeTest {
    @Test @DisplayName("退出") void a() { Runtime.getRuntime().halt(1); }
    @Test @DisplayName("接住以后继续追加") void b() throws Exception { App.swallow(); }
    @Test @DisplayName("正常的用例") void c() {}
}
`;
      const { report } = runJudgeScript(
        'java.ts',
        { 'pom.xml': POM, 'src/main/java/lesson/App.java': app },
        { 'src/test/java/lesson/GradeTest.java': tests },
        ['--heap', '128'],
      );
      const [, swallowed, normal] = report?.results ?? [];
      expect(swallowed?.message).toMatch(/^内存用完了/);
      expect(swallowed?.message).toContain('128 MB');
      expect(swallowed?.actual).toContain('OutOfMemoryError');
      expect(normal?.passed).toBe(true);
    });

    it('追加一段停一下：说明里有行号', () => {
      // 行号主要来自错误自带的调用栈。抛到用例外面的错误里没有练习代码时，才用看限时的线程隔一会儿看到的位置；
      // 停一下，保证它看得到
      const app = `package lesson;

import java.util.*;

class App {
    static final List<byte[]> KEPT = new ArrayList<>();

    static void paced() throws InterruptedException {
        while (KEPT.add(new byte[1000])) if (KEPT.size() % 10_000 == 0) Thread.sleep(20);
    }
}
`;
      const tests = `package lesson;
import org.junit.jupiter.api.*;

class GradeTest {
    @Test @DisplayName("追加一段停一下") void a() throws Exception { App.paced(); }
}
`;
      const { report } = runJudgeScript(
        'java.ts',
        { 'pom.xml': POM, 'src/main/java/lesson/App.java': app },
        { 'src/test/java/lesson/GradeTest.java': tests },
        ['--heap', '128'],
      );
      const [paced] = report?.results ?? [];
      expect(paced?.message).toMatch(/^内存用完了/);
      expect(paced?.message).toContain('128 MB');
      expect(paced?.actual).toContain('App.java 第 9 行');
    });

    it('构造方法、@BeforeEach 里内存用完：说明里有行号', () => {
      const app = `package lesson;

import java.util.*;

class App {
    static final List<byte[]> KEPT = new ArrayList<>();

    static void append() {
        while (true) KEPT.add(new byte[1000]);
    }
}
`;
      const { report } = runJudgeScript(
        'java.ts',
        { 'pom.xml': POM, 'src/main/java/lesson/App.java': app },
        {
          'src/test/java/lesson/BuildTest.java': `package lesson;
import org.junit.jupiter.api.*;

class BuildTest {
    BuildTest() { App.append(); }
    @Test @DisplayName("构造方法里用完") void build() {}
}
`,
          'src/test/java/lesson/SetupTest.java': `package lesson;
import org.junit.jupiter.api.*;

class SetupTest {
    @BeforeEach void append() { App.append(); }
    @Test @DisplayName("准备数据时用完") void setup() {}
}
`,
        },
        ['--heap', '128'],
      );
      expect(report?.results).toHaveLength(2);
      for (const result of report?.results ?? []) {
        expect(result.message).toMatch(/^内存用完了/);
        expect(result.actual).toContain('App.java 第 9 行');
      }
    });

    it('Grade.within 里内存用完：说明里有行号，不等到限时才说', () => {
      const app = `package lesson;

import java.util.*;

class App {
    static final List<byte[]> KEPT = new ArrayList<>();

    static void append() {
        while (true) KEPT.add(new byte[1000]);
    }
}
`;
      const tests = `package lesson;
import java.time.Duration;
import mll.lessonkit.Grade;
import org.junit.jupiter.api.*;

class GradeTest {
    @Test @DisplayName("限时运行") void a() throws Exception {
        Grade.within(Duration.ofSeconds(60), "没有在限时内结束", () -> App.append());
    }
}
`;
      const { report } = runJudgeScript(
        'java.ts',
        { 'pom.xml': POM, 'src/main/java/lesson/App.java': app },
        { 'src/test/java/lesson/GradeTest.java': tests },
        ['--heap', '128'],
      );
      const [limited] = report?.results ?? [];
      expect(limited?.message).toMatch(/^内存用完了/);
      expect(limited?.actual).toContain('App.java 第 9 行');
    });

    it('几个线程一起用内存：说明仍然写得出来，不说成别的原因；用完又清空的照常通过', () => {
      const app = `package lesson;

import java.util.*;

class App {
    static final List<byte[]> KEPT = new ArrayList<>();
    static final List<byte[]> MORE = new ArrayList<>();
    static Object[] chain;

    static void append() {
        while (true) KEPT.add(new byte[1000]);
    }

    static void both() {
        new Thread(App::append).start();
        while (true) MORE.add(new byte[1000]);
    }

    static void blank() throws InterruptedException {
        RuntimeException blank = new RuntimeException("", null, false, false) {};
        try {
            while (KEPT.add(new byte[1000])) if (KEPT.size() % 10_000 == 0) Thread.sleep(20);
        } catch (OutOfMemoryError e) {
        }
        for (int i = 0; i < 5; i++) {
            try {
                while (true) chain = new Object[] {chain};
            } catch (OutOfMemoryError e) {
            }
        }
        throw blank;
    }

    static int recover() {
        try {
            append();
        } catch (OutOfMemoryError e) {
            KEPT.clear();
        }
        return KEPT.size();
    }
}
`;
      // tool 模拟测试工具的后台线程：名字和它的一样，堆快满时比练习代码先碰到内存不足
      const tests = `package lesson;
import org.junit.jupiter.api.*;

class GradeTest {
    @Test @DisplayName("退出") void a() { Runtime.getRuntime().halt(1); }

    @Test @DisplayName("测试工具的线程先内存不足") void b() throws Exception {
        OutOfMemoryError early = new OutOfMemoryError("Java heap space");
        early.setStackTrace(new StackTraceElement[0]);
        Runtime runtime = Runtime.getRuntime();
        Thread tool = new Thread(() -> {
            while (runtime.totalMemory() - runtime.freeMemory() < runtime.maxMemory() * 0.93) Thread.onSpinWait();
            throw early;
        }, "surefire-forkedjvm-stream-flusher");
        tool.setDaemon(true);
        tool.start();
        new Thread(App::append).start();
        new java.util.concurrent.CountDownLatch(1).await();
    }

    @Test @DisplayName("两个线程同时追加") void c() { App.both(); }
    @Test @DisplayName("堆满时抛出没有调用栈的异常") void d() throws Exception { App.blank(); }
    @Test @DisplayName("用完又清空") void e() { Assertions.assertEquals(0, App.recover(), "应当清空"); }
}
`;
      const { report } = runJudgeScript(
        'java.ts',
        { 'pom.xml': POM, 'src/main/java/lesson/App.java': app },
        { 'src/test/java/lesson/GradeTest.java': tests },
        ['--heap', '128'],
      );
      const [, tool, both, blank, recovered] = report?.results ?? [];
      for (const result of [tool, both, blank]) {
        expect(result?.message).toMatch(/^内存用完了/);
        expect(result?.message).toContain('128 MB');
        expect(result?.actual).toContain('OutOfMemoryError');
      }
      expect(recovered).toEqual({ name: '用完又清空', passed: true });
      expect(tool?.actual).toContain('App.java 第 11 行');
      expect(blank?.actual).toContain('App.java 第');
    });

    it('堆快满时进程退出：练习代码调用的说成调用了 System.exit，不是它调用的说成内存', () => {
      const app = `package lesson;

import java.util.*;

class App {
    static final List<byte[]> KEPT = new ArrayList<>();

    static void fill() {
        while (KEPT.size() < 105_000) KEPT.add(new byte[1000]);
    }

    static void quit() {
        fill();
        System.exit(2);
    }
}
`;
      // tool 模拟测试工具碰到内存不足后自己退出：调用 System.exit 的地方没有练习代码
      const tests = `package lesson;
import org.junit.jupiter.api.*;

class GradeTest {
    @Test @DisplayName("测试工具退出") void a() { App.fill(); System.exit(1); }
    @Test @DisplayName("练习代码退出") void b() { App.quit(); }
    @Test @DisplayName("正常的用例") void c() {}
}
`;
      const { report } = runJudgeScript(
        'java.ts',
        { 'pom.xml': POM, 'src/main/java/lesson/App.java': app },
        { 'src/test/java/lesson/GradeTest.java': tests },
        ['--heap', '128'],
      );
      const [tool, quit, normal] = report?.results ?? [];
      expect(tool?.message).toMatch(/^内存用完了/);
      expect(tool?.message).toContain('128 MB');
      expect(quit?.message).toMatch(/^代码调用了 System\.exit/);
      expect(quit?.actual).toContain('App.java 第 14 行');
      expect(normal?.passed).toBe(true);
    });
  });

  it('全部通过', () => {
    expect(judgeJava('return a + b;')).toMatchObject({
      code: 0,
      report: {
        results: [
          { name: 'add 返回两数之和', passed: true },
          { name: 'greet 返回问候', passed: true },
        ],
      },
    });
  });

  it('用例自己启动 Maven 构建失败时，和共用适配器一样给中文说明，路径相对练习目录', () => {
    const app = 'notes/core/src/main/java/lesson/App.java';
    const target = {
      'notes/pom.xml': '<project/>',
      [app]: 'package lesson;\n\nclass App {\n    String name() {\n        return 1;\n    }\n}\n',
    };
    const tests = {
      'pom.xml': POM,
      'src/test/java/lesson/GradeTest.java': `package lesson;
import java.nio.file.*;
import mll.lessonkit.Grade;
import org.junit.jupiter.api.*;

class GradeTest {
    @Test
    @DisplayName("能构建")
    void compiles() throws Exception {
        Path dir = Path.of(System.getenv("MLL_JUDGE_STAGE"), "notes");
        throw Grade.buildFailed("工程构建没有成功", dir, "notes", "[ERROR] COMPILATION ERROR : \\n[ERROR] " + dir.toRealPath()
                + "/core/src/main/java/lesson/App.java:[5,16] incompatible types: int cannot be converted to java.lang.String\\n");
    }

    @Test
    @DisplayName("改了版本也能构建")
    void copied() throws Exception {
        Path copy = Files.createTempDirectory("mll-copy-");
        try {
            throw Grade.buildFailed("改成 3.11 后构建失败了", copy, "notes", "[ERROR]   The project a:b:1 (" + copy.toRealPath()
                    + "/pom.xml) has 1 error\\n[ERROR]     'version' is missing. @ line 3, column 1\\n");
        } finally {
            Files.delete(copy);
        }
    }

    @Test
    @DisplayName("别的原因")
    void other() {
        throw Grade.buildFailed("工程构建没有成功", Path.of("."), "notes", "[ERROR] BUILD FAILURE\\n[ERROR] something new -> [Help 1]\\n");
    }
}
`,
    };
    const { report } = runJudgeScript('java.ts', target, tests, [], {}, target);
    const [first, second, third] = report?.results ?? [];
    expect(first?.message).toBe('工程构建没有成功：你的代码有 1 处错误，先从第一处改起');
    expect(first?.actual).toMatch(
      /^\S*notes\/core\/src\/main\/java\/lesson\/App\.java 第 5 行：.*String/,
    );
    expect(second?.message).toContain('改成 3.11 后构建失败了：');
    expect(second?.actual).toMatch(/^\S*notes\/pom\.xml 第 3 行：没有写 <version>/);
    expect(third).toMatchObject({
      message: '工程构建没有成功',
      expected: expect.stringContaining('notes 里运行 mvn package') as string,
      actual: 'something new',
    });
  });

  it('练习的根目录本来就没有 pom.xml 时，用判题自带的；学习者删掉了则请他放回来', () => {
    const target = { 'notes/pom.xml': '<project/>' };
    const tests = {
      'pom.xml': POM,
      'src/test/java/lesson/GradeTest.java': `package lesson;
import mll.lessonkit.Grade;
import org.junit.jupiter.api.*;

class GradeTest {
    @Test
    @DisplayName("notes 里有 pom.xml")
    void pom() {
        var pom = java.nio.file.Path.of(System.getenv("LESSON_TARGET"), "notes", "pom.xml");
        Grade.equal("notes/pom.xml", true, java.nio.file.Files.exists(pom));
    }
}
`,
    };
    expect(runJudgeScript('java.ts', target, tests, [], {}, target)).toMatchObject({
      code: 0,
      report: { results: [{ name: 'notes 里有 pom.xml', passed: true }] },
    });
    const removed = runJudgeScript('java.ts', target, tests, [], {}, { ...target, 'pom.xml': POM });
    const [first] = removed.report.results;
    expect(first?.passed).toBe(false);
    expect(first?.message).toMatch(/没有找到 .*pom\.xml/);
  });

  it('两个对象看着一样、equals 却是 false 时，说明去检查 equals', () => {
    const files = {
      'src/main/java/lesson/Money.java':
        'package lesson;\n\nclass Money {\n    public boolean equals(Money other) { return true; }\n    @Override public String toString() { return "1 元"; }\n}\n',
    };
    const grade = GRADE.replace(
      'Grade.equal("add(1, 2) 的结果不对", 3, App.add(1, 2));',
      'Grade.equal("两笔钱应当相等", new Money(), new Money());',
    );
    const [first] = judgeJava('return a + b;', [], files, grade).report.results;
    expect(first?.actual).toContain('equals 返回 false');
    expect(first?.actual).toContain('1 元');
  });

  it('判题等练习的代码等到了超时，说出等的是什么；写明这个系统上不检查的单独标出来', () => {
    const wait =
      'java.util.concurrent.CompletableFuture.runAsync(() -> { try { Thread.sleep(5000); } catch (InterruptedException e) {} }).get(200, java.util.concurrent.TimeUnit.MILLISECONDS)';
    const grade = GRADE.replace(
      'void add() { Grade.equal("add(1, 2) 的结果不对", 3, App.add(1, 2)); }',
      `void add() throws Exception { Grade.waitingFor("响应头：先返回 SseEmitter", () -> ${wait}); }

    @Test
    @DisplayName("没写等什么")
    void bare() throws Exception { ${wait}; }`,
    ).replace(
      'Grade.equal("greet 的结果不对", "你好", App.greet());',
      'Assumptions.assumeTrue(false, "这个系统上不检查：Windows 没有 SIGTERM");',
    );
    expect(judgeJava('return a + b;', [], {}, grade).report.results).toMatchObject([
      {
        message: '判题等了 0.2 秒没有等到响应头：先返回 SseEmitter',
        expected: '在限时内等到',
        actual: '一直没有等到（TimeoutException）',
      },
      { message: expect.stringMatching(/^判题等到超时也没有等到你的代码给出结果/) as string },
      { passed: true, unsupported: 'Windows 没有 SIGTERM' },
    ]);
  });

  it('保留判题代码写的三段说明，其余要求照常判', () => {
    const { report, code } = judgeJava('return a - b;');
    expect(code).toBe(1);
    expect(report.results).toMatchObject([
      { passed: false, message: 'add(1, 2) 的结果不对', expected: '3', actual: '-1' },
      { passed: true },
    ]);
  });

  it('编译没通过时给出文件和行号', () => {
    const [first, ...rest] = judgeJava('int c = a + b;').report.results;
    expect(first).toMatchObject({ loadFailed: true });
    expect(first?.actual).toMatch(/App\.java 第 6 行：方法声明了返回值/);
    expect(rest.map((item) => item.skipped)).toEqual([true, true]);
  });

  it('抛出异常时说明类型和位置', () => {
    const [first, second] = judgeJava('return a / 0;').report.results;
    expect(first?.message).toContain('算术错误');
    expect(first?.actual).toMatch(/App\.java 第 5 行：ArithmeticException/);
    expect(second?.passed).toBe(true);
  });

  it.each([
    ['变量', 'String s = null; return s.length();', 's 是 null，却调用了它的 String.length()'],
    [
      '方法的返回值',
      'return java.util.Map.of("a", "b").get("x").length();',
      'Map.get(Object) 返回了 null',
    ],
    ['自动拆箱', 'Integer v = null; return v;', '把它当作 int 用'],
    ['检查出来的', 'java.util.Objects.requireNonNull(null); return 1;', '这里不接受 null'],
  ])('空指针异常用中文说明是谁为 null：%s', (_, code, expected) => {
    const [first] = judgeJava(code).report.results;
    expect(first?.message).toContain(expected);
    expect(first?.actual).toContain('App.java 第 5 行');
  });

  it('异常隔着一层框架，或者根本不在练习代码里抛出时，不说成返回了 null', () => {
    const grade = `package lesson;
import org.junit.jupiter.api.*;
import org.junit.platform.commons.util.Preconditions;

class GradeTest {
    @Test @DisplayName("换过一层") void a() {
        try { App.add(1, 0); } catch (RuntimeException e) { throw new IllegalStateException("translated", e); }
    }
    @Test @DisplayName("缺事务") void b() {
        try { App.add(1, 0); } catch (RuntimeException e) {
            throw new RuntimeException("No EntityManager with actual transaction available for current thread - cannot reliably process 'persist' call", e);
        }
    }
    @Test @DisplayName("框架里抛出") void c() { Preconditions.condition(false, "bad value"); }
    @Test @DisplayName("判题自己用返回值") void d() { java.util.Map.of("a", App.greet(), "b", (String) null); }
    @Test @DisplayName("环境问题") void e() { throw mll.lessonkit.Grade.environment("端口被占了"); }
}
`;
    const { results } = judgeJava('return a / b;', [], {}, grade).report;
    const [wrapped, transaction, framework, judging, environment] = results;
    expect(wrapped?.message).toMatch(/^调用时抛出了异常：算术错误/);
    expect(wrapped?.actual).toMatch(/App\.java 第 5 行：ArithmeticException/);
    expect(transaction?.message).toContain('@Transactional');
    expect(transaction?.actual).toMatch(/App\.java 第 5 行：RuntimeException: No EntityManager/);
    expect(framework?.message).toBe('调用时抛出了异常');
    expect(framework?.actual).toContain('bad value');
    expect(judging?.message).toContain('判题代码在使用你的返回值时出错了');
    expect(environment?.message).toBe('端口被占了');
  });

  it('只有判题代码能声明「这个系统上不检查」，练习代码自己跳过的算没满足', () => {
    const grade = `package lesson;
import org.junit.jupiter.api.*;

class GradeTest {
    @Test @DisplayName("判题声明的") void a() { Assumptions.assumeTrue(false, "这个系统上不检查：没有这个信号"); }
    @Test @DisplayName("练习自己跳过") void b() { App.add(1, 2); }
}
`;
    const code =
      'try { throw (RuntimeException) Class.forName("org.opentest4j.TestAbortedException").getConstructor(String.class).newInstance("这个系统上不检查：随便写的"); } catch (ReflectiveOperationException e) { throw new IllegalStateException(e); }';
    const [declared, own] = judgeJava(code, [], {}, grade).report.results;
    expect(declared?.unsupported).toContain('没有这个信号');
    expect(own).toMatchObject({ passed: false, message: '你的代码让判题跳过了这条要求' });
    expect(own?.unsupported).toBeUndefined();
    expect(own?.actual).toContain('App.java');
  });

  it('端口被占时算判题环境的问题，练习自己监听了两次不算', () => {
    const grade = `package lesson;
import org.junit.jupiter.api.*;

class GradeTest {
    static class Broken {
        static final Object SERVER = bind();
        static Object bind() {
            try { throw new java.net.BindException("Address already in use"); }
            catch (java.io.IOException e) { throw new IllegalStateException(e); }
        }
    }
    @Test @DisplayName("判题自己的服务") void a() { System.out.println(Broken.SERVER); }
    @Test @DisplayName("练习自己的服务") void b() { App.add(1, 2); }
}
`;
    const dir = mkdtempSync(join(tmpdir(), '判题环境-'));
    const file = join(dir, 'environment');
    vi.stubEnv('MLL_JUDGE_ENVIRONMENT', file);
    const code =
      'try { throw new java.net.BindException("Address already in use"); } catch (java.io.IOException e) { throw new IllegalStateException(e); }';
    try {
      const [own, learner] = judgeJava(code, [], {}, grade).report.results;
      expect(own?.message).toBe(
        '要用的端口被别的程序占着；端口写死在代码里时，改回从配置或环境变量读',
      );
      expect(readFileSync(file, 'utf8')).toBe(own?.message);
      expect(learner?.message).toContain('代码运行时抛出了异常');
    } finally {
      vi.unstubAllEnvs();
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('Spring Boot 应用只监听 127.0.0.1', () => {
    const grade = `package lesson;
import org.junit.jupiter.api.*;

class GradeTest {
    @Test @DisplayName("server.address") void a() {
        Assertions.assertEquals("127.0.0.1", System.getenv("SERVER_ADDRESS"));
    }
}
`;
    expect(judgeJava('return a;', [], {}, grade).report.results[0]?.passed).toBe(true);
  });

  it('递归停不下来时说明是哪个方法', () => {
    const [first] = judgeJava('return add(a, b);').report.results;
    expect(first?.message).toContain('App.add 一直在调用自己');
    expect(first?.actual).toContain('App.java 第 5 行');
  });

  it('类名和判题代码重复时不运行，说明换个名字', () => {
    const { results } = judgeJava('return a + b;', [], {
      'src/main/java/lesson/GradeTest.java': 'package lesson;\n\nclass GradeTest {}\n',
    }).report;
    expect(results[0]?.message).toContain('你的写法没有错');
    expect(results[0]?.actual).toContain('src/main/java/lesson/GradeTest.java：GradeTest');
    expect(results.slice(1).map((item) => item.skipped)).toEqual([true, true]);
  });

  it('学习者写的测试编译没通过时，和练习自己编译不过一样给中文说明', () => {
    const own = `package lesson;

import org.junit.jupiter.api.*;

class OwnTest {
    @Test void adds() { String sum = App.add(1, 2); }
}
`;
    const grade = GRADE.replace(
      'Grade.equal("add(1, 2) 的结果不对", 3, App.add(1, 2));',
      'mll.lessonkit.LearnerTests.pass(java.time.Duration.ofSeconds(60), java.util.Map.of());',
    ).replace('void add()', 'void add() throws Exception');
    const [first] = judgeJava(
      'return a + b;',
      ['--case-timeout', '60'],
      { 'src/test/java/lesson/OwnTest.java': own },
      grade,
    ).report.results;
    expect(first?.message).toBe('你写的测试编译没通过：你的代码有 1 处错误，先从第一处改起');
    expect(first?.actual).toMatch(
      /^\S*src\/test\/java\/lesson\/OwnTest\.java 第 6 行：.*这里需要 String，给的是 int/,
    );
  });

  it('学习者写的测试没有通过时，写出每条的名字、位置和内容，太多时后面的只列名字', () => {
    const own = [
      'package lesson;\n\nimport static org.junit.jupiter.api.Assertions.*;\nimport org.junit.jupiter.api.*;\n\nclass OwnTest {',
      '    @Test void a1() { assertEquals("第一行\\n第二行", App.greet()); }',
      '    @Test void a2() { throw new IllegalStateException("坏了"); }',
      '    @Test void good() { }',
      ...[3, 4, 5, 6, 7].map(
        (index) => `    @Test void a${index}() { fail("第 ${index} 条不对"); }`,
      ),
      '}',
    ].join('\n');
    const grade = GRADE.replace(
      'Grade.equal("add(1, 2) 的结果不对", 3, App.add(1, 2));',
      'mll.lessonkit.LearnerTests.pass(java.time.Duration.ofSeconds(60), java.util.Map.of());',
    ).replace('void add()', 'void add() throws Exception');
    const [first] = judgeJava(
      'return a + b;',
      ['--case-timeout', '60'],
      { 'src/test/java/lesson/OwnTest.java': own },
      grade,
    ).report.results;
    const actual = first?.actual ?? '';
    expect(actual).toMatch(
      /OwnTest\.a1 没有通过：\n {2}OwnTest\.java 第 7 行：expected: <第一行\n {2}第二行> but was: <你好>/,
    );
    expect(actual).toContain(
      'OwnTest.a2 没有通过：\n  OwnTest.java 第 8 行：IllegalStateException: 坏了',
    );
    expect(actual).toContain('还有 2 条没有通过：OwnTest.a6、OwnTest.a7');
    expect(actual).not.toContain('good');
  });

  it.each([
    ['死循环', 'while (true) { a++; }', '还没结束', '死循环'],
    ['System.exit', 'System.exit(0); return 0;', 'System.exit', 'App.java 第 5 行'],
  ])('%s 只影响当前用例，剩下的换一个进程继续判', (_, code, message, actual) => {
    const [first, second] = judgeJava(code, ['--case-timeout', '1']).report.results;
    expect(first?.passed).toBe(false);
    expect(first?.message).toContain(message);
    expect(first?.actual).toContain(actual);
    expect(second?.passed).toBe(true);
  });

  describe('还没轮到用例本身就卡住', () => {
    const APP = {
      'src/main/java/lesson/App.java': `package lesson;

class App {
    static int made;

    static int spin() {
        while (true) made++;
    }
}
`,
    };
    const judge = (classes: Record<string, string>) => {
      const files = Object.entries(classes).map(([name, body]) => [
        `src/test/java/lesson/${name}.java`,
        `package lesson;
import org.junit.jupiter.api.*;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;

class ${name} {
${body}
}
`,
      ]);
      const { report } = runJudgeScript(
        'java.ts',
        { 'pom.xml': POM, ...APP },
        Object.fromEntries(files) as Record<string, string>,
        ['--case-timeout', '2'],
      );
      return new Map(report.results.map((result) => [result.name, result]));
    };
    const OTHER = '    @Test @DisplayName("别的测试类") void other() {}';

    it('构造方法里死循环：到限时就结束，说明指到那一行，别的测试类照常判', () => {
      const results = judge({
        StuckTest: `    StuckTest() { App.spin(); }
    @Test @DisplayName("第一条") void a() {}
    @Test @DisplayName("第二条") void b() {}
    @Nested class Inner { @Test @DisplayName("里层的") void c() {} }`,
        OtherTest: OTHER,
      });
      for (const name of ['第一条', '第二条', '里层的']) {
        expect(results.get(name)).toMatchObject({
          passed: false,
          message: '创建测试对象（构造方法或字段初始化）用了 2 秒还没完成，已强制结束',
        });
        expect(results.get(name)?.actual).toContain('App.java 第 7 行');
      }
      expect(results.get('别的测试类')).toEqual({ name: '别的测试类', passed: true });
    });

    it('参数化用例跑到一半卡在构造方法里：不算通过，之前跑完的用例结果不变', () => {
      const results = judge({
        StuckTest: `    static int objects;
    StuckTest() { if (++objects > 3) App.spin(); }
    @Test @DisplayName("外层的") void done() {}
    @Nested class Inner {
        @ParameterizedTest @ValueSource(ints = {1, 2, 3}) @DisplayName("参数化") void a(int n) {}
    }`,
        OtherTest: OTHER,
      });
      expect(results.get('外层的')?.passed).toBe(true);
      expect(results.get('参数化')?.message).toContain('还没完成，已强制结束');
      expect(results.get('别的测试类')?.passed).toBe(true);
    });

    it('测试类的静态初始化按准备数据的限时算，比一条用例的限时久也能完成', () => {
      const results = judge({
        SlowTest: `    static final long STARTED = start();
    static long start() {
        try { Thread.sleep(3000); } catch (InterruptedException e) { throw new IllegalStateException(e); }
        return 1;
    }
    @Test @DisplayName("准备得慢") void a() {}`,
      });
      expect(results.get('准备得慢')?.passed).toBe(true);
    });
  });

  it.skipIf(process.platform === 'win32')(
    '再起的进程到总限时还没结束：测试进程也一起结束，不留在后台',
    async () => {
      const dir = mkdtempSync(join(tmpdir(), '判题进程-'));
      const pidFile = join(dir, 'pid');
      // 第一条让进程退出，再起的进程才有截止时间；第二条让整个进程停住，里面看限时的线程、
      // 测试工具的线程都不再运行，只能靠适配器来结束
      const tests = `package lesson;
import java.nio.file.*;
import org.junit.jupiter.api.*;

@TestMethodOrder(MethodOrderer.MethodName.class)
class GradeTest {
    @Test @DisplayName("退出") void a() { Runtime.getRuntime().halt(1); }
    @Test @DisplayName("没有人结束它") void b() throws Exception {
        Files.writeString(Path.of(System.getenv("PID_FILE")), "" + ProcessHandle.current().pid());
        new ProcessBuilder("kill", "-STOP", "" + ProcessHandle.current().pid()).start().waitFor();
        App.add(1, 2);
    }
}
`;
      const { report } = judgeJava('while (true) { a++; }', ['--case-timeout', '1'], {}, tests, {
        LESSON_TIMEOUT_MS: '40000',
        PID_FILE: pidFile,
      });
      let pid = 0;
      const alive = () => {
        if (pid === 0) return false;
        try {
          return process.kill(pid, 0);
        } catch {
          return false;
        }
      };
      try {
        expect(existsSync(pidFile), '再起的进程跑到了第二条').toBe(true);
        pid = Number(readFileSync(pidFile, 'utf8'));
        expect(report.results[1]?.message).toContain('判题的时间用完了');
        await vi.waitFor(() => expect(alive()).toBe(false), 5000);
      } finally {
        if (alive()) process.kill(pid, 'SIGKILL');
        rmSync(dir, { recursive: true, force: true });
      }
    },
  );

  it('总限时快用完时不再换进程，剩下的写明还没有验证', () => {
    const [first, second] = judgeJava('while (true) { a++; }', ['--case-timeout', '1'], {}, GRADE, {
      LESSON_TIMEOUT_MS: '1000',
    }).report.results;
    expect(first?.message).toContain('还没结束');
    expect(second).toMatchObject({ passed: false, skipped: true });
    expect(second?.message).toContain('判题的时间用完了');
  });
});

describe('再起一个测试进程跑剩下的用例', () => {
  it('总限时由判题命令传进来，没有传时和判题的默认值一样', () => {
    expect(judgeBudgetMs({ LESSON_TIMEOUT_MS: '180000' })).toBe(180_000);
    expect(judgeBudgetMs({})).toBe(120_000);
  });

  it('和总限时比：编译加上两条卡住的用例用掉 25 秒，后面的照样再起进程', () => {
    expect(canRelaunch(25_000, 120_000, 5000)).toBe(true);
    // 单条限时 30 秒的课，一条卡住就超过 30 秒
    expect(canRelaunch(45_000, 180_000, 30_000)).toBe(true);
  });

  it('剩下的时间不够启动进程再跑满一条用例时不再起', () => {
    expect(canRelaunch(105_000, 120_000, 5000)).toBe(true);
    expect(canRelaunch(105_001, 120_000, 5000)).toBe(false);
    expect(canRelaunch(150_000, 180_000, 30_000)).toBe(false);
  });

  it('再起的进程在总限时之前留出收尾的时间就结束', () => {
    expect(relaunchTimeoutMs(25_000, 120_000)).toBe(92_000);
    expect(relaunchTimeoutMs(119_000, 120_000)).toBe(0);
  });
});
