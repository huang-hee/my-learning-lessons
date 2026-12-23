import { callAt, explainInference, LOST_TYPE } from './java-inference.ts';
import { explainUncovered } from './java-switch.ts';
import { BOXED, mismatch, short, typeNames, uncapture } from './java-types.ts';
import type { LearnerSources } from './judge-tools.ts';
import type { CaseResult } from './reporters/types.ts';

/** 读懂 javac 的错误，写成给学习者看的说明，并指到该改的那个文件。 */

/** 练习的 .java 文件，键是相对练习目录的路径。 */
export interface JavaSource extends LearnerSources {
  /** 判题用的临时副本，编译器输出里是它的绝对路径 */
  stage: string;
  /** 显示时的前缀，如 workspace/9.4/ */
  display: string;
}

interface Diagnostic {
  file: string;
  line: number;
  column: number;
  test: boolean;
  /** 错误和它下面的补充，接成一行 */
  text: string;
  /** cannot find symbol 之类后面的补充行：symbol、location、required、found、reason */
  details: Map<string, string>;
  /** 编译器的原文。text 和 details 里的类型名换过了，见 typeNames */
  raw: string;
  /** 学习者自己声明的类型参数 → 声明它的方法或类型 */
  own: ReadonlyMap<string, string>;
  /** 说明是这里写的，不是编译器原文 */
  written?: true;
}

const SYNTAX_ERROR =
  /^(?:.*\bexpected\b(?! here)|illegal (?:start of|character|text block)|not a statement|unclosed |empty character|reached end of file|invalid method declaration|'\w+' without|unnamed class|implicitly declared class|compact source file|orphaned)/;

const VOLATILE =
  'volatile 只能写在字段上：局部变量和参数只有当前线程用得到，不需要它。要让别的线程看到，把变量改成字段';
const NO_AWAIT =
  'Java 没有 await：等一个 Future 的结果用 future.get()，等 CompletableFuture 用 join()';

/** 语法错误：编译器的原文说的是「遇到了什么」，这里按写错的那一行说「该怎么写」。 */
const SYNTAX: readonly { line?: RegExp; text?: RegExp; note: string }[] = [
  {
    text: /illegal character: '\\ufeff'/i,
    note: '文件开头有看不见的 BOM 字符：在编辑器里另存为 UTF-8，不要选「UTF-8 with BOM」',
  },
  { text: /illegal character: '\\u(?:ff|30|20)/i, note: '这里有中文标点或全角符号，换成英文的' },
  { line: /(?<![.\w])await\s+[\w(]/, note: NO_AWAIT },
  {
    line: /(?<![.\w])async\s+[\w<(]/,
    note: 'Java 没有 async：要放到别的线程运行，用 CompletableFuture.supplyAsync(…) 或交给线程池',
  },
  { line: /\bvolatile\b/, text: /illegal start of expression/, note: VOLATILE },
  { line: /\belif\b/, note: 'Java 没有 elif，写 } else if (条件) {' },
  { line: /\bfor\s*\([^;:]*\sin\s/, note: '遍历写 for (String x : xs) { … }，中间是冒号' },
  {
    line: /(?:^|[{};])\s*(?:if|while|for|switch)\s+[^(\s]/,
    note: 'if、while、for、switch 后面的条件要放在圆括号里',
  },
  { line: /===|!==/, note: 'Java 没有 ===、!==，写 ==、!=；比较字符串和对象的内容用 equals' },
  { line: /=>/, note: 'Java 的 lambda 用 ->：(a, b) -> a + b' },
  {
    line: /(?:^|[{};])\s*(?:let|const)\s/,
    note: '声明局部变量写 int a = 1 或 var a = 1，不能再改的前面加 final',
  },
  { line: /`/, note: 'Java 没有反引号字符串：拼接用 +，或者用 "…%s".formatted(x)' },
  {
    text: /unclosed character|empty character/,
    note: "字符串用双引号；单引号里只能放一个字符，如 'a'",
  },
  { text: /unclosed string/, note: '字符串没有结束：少了右边的双引号' },
  { text: /illegal text block/, note: '文本块开头的 """ 后面要换行，内容从下一行写起' },
  { text: /unclosed comment/, note: '注释没有结束：少了 */' },
  {
    line: /(?:=|\breturn)\s*\{\s*(?:\}|["\w]+\s*:)/,
    note: 'Java 没有对象字面量，{…} 只能用来写数组。新建 Map 用 new HashMap<>() 或 Map.of("键", 值)，新建对象用 new 类名(…)',
  },
  {
    line: /(?:=|\breturn)\s*\{/,
    text: /illegal start of expression/,
    note: '{…} 只能写在声明数组的地方：int[] a = {1, 2}。赋值、return 和传参写 new int[] {1, 2}',
  },
  { line: /=\s*\[/, note: '数组写 int[] a = {1, 2}，列表写 List.of(1, 2)' },
  {
    text: /invalid method declaration; return type required/,
    note: '方法前面要写返回类型，没有返回值写 void；构造方法的名字要和类名一样',
  },
  {
    text: /'else' without 'if'/,
    note: 'else 前面没有配对的 if：if 后面有多条语句时要用花括号包起来',
  },
  { text: /'try' without 'catch'/, note: 'try 后面要有 catch 或 finally' },
  { text: /'(?:catch|finally)' without 'try'/, note: 'catch、finally 前面没有配对的 try' },
  {
    line: /(?:^|[{};])\s*(?:public|private|protected|static)\b/,
    text: /illegal start of expression/,
    note: '方法里面不能写 public、private、static，也不能再定义方法：看看前面的方法是不是少了右花括号 }',
  },
  { text: /reached end of file/, note: '文件到结尾了还缺少右花括号 }' },
  {
    text: /unnamed class|implicitly declared|compact source file|class, interface, enum, or record expected/,
    note: '这一行在类的外面：看看前面是不是多写了右花括号 }',
  },
  { text: /^'\)'/, note: '少了右圆括号 )' },
  { text: /^';' expected/, note: '少了分号，或者这一行的写法 Java 读不懂' },
  {
    text: /^not a statement/,
    note: '这一行不是完整的语句：表达式的结果要赋给变量或 return，要么就是调用方法',
  },
  {
    line: /\bcatch\s*\(\s*(?:\w+\.)*[A-Z][\w.|\s]*\)/,
    note: 'catch 里的类型后面还要写变量名，如 catch (IOException e)',
  },
  {
    line: /\bcatch\s*(?:\(\s*(?:\w*\s*|\w+\s*:.*)\)\s*)?\{/,
    note: 'Java 的 catch 里要写异常的类型，写在变量名前面，如 catch (IOException e)，不能只写变量名，也不能省掉括号',
  },
  {
    text: /<identifier> expected/,
    note: '类里面只能直接写字段、方法和构造方法，赋值和调用要放进方法里',
  },
];

/** 忘了 import 时直接给出完整的名字 */
const PACKAGES: Record<string, string> = {
  'java.util':
    'List ArrayList LinkedList Map HashMap LinkedHashMap TreeMap Set HashSet LinkedHashSet TreeSet Optional Objects Arrays Collections Collection Comparator Iterator UUID Random Scanner Queue Deque ArrayDeque PriorityQueue Locale StringJoiner NoSuchElementException',
  'java.util.stream': 'Collectors Stream IntStream',
  'java.util.function': 'Function BiFunction Supplier Consumer Predicate UnaryOperator',
  'java.util.concurrent':
    'ExecutorService Executors Future CompletableFuture ConcurrentHashMap ConcurrentMap TimeUnit CountDownLatch Callable ExecutionException TimeoutException',
  'java.util.concurrent.atomic': 'AtomicInteger AtomicLong AtomicReference AtomicBoolean',
  'java.util.concurrent.locks': 'Lock ReentrantLock',
  'java.io': 'IOException UncheckedIOException InputStream File BufferedReader',
  'java.nio.file': 'Files Path Paths',
  'java.nio.charset': 'StandardCharsets',
  'java.time': 'Instant Duration LocalDate LocalDateTime ZoneId Clock',
  'java.math': 'BigDecimal BigInteger',
  'java.sql': 'Connection PreparedStatement ResultSet SQLException',
};

/** 文件已经 import 了这个类，逐个写或用 * 都算 */
function imports(code: string, home: string, name: string): boolean {
  return new RegExp(
    String.raw`^\s*import\s+${home.replaceAll('.', String.raw`\.`)}\.(?:${name}|\*)\s*;`,
    'm',
  ).test(code);
}

function homeOf(name: string): string | undefined {
  return Object.entries(PACKAGES).find(([, names]) => names.split(' ').includes(name))?.[0];
}

/** JavaScript、C# 等语言的写法 */
const OTHER_LANGUAGE: Record<string, string> = {
  string: 'Java 的字符串类型是 String，S 大写',
  let: '声明局部变量写 int a = 1 或 var a = 1，Java 没有 let',
  const: '声明局部变量写 final var a = 1，Java 没有 const',
  function: '方法写成 返回类型 名字(参数)，如 int f(int a) { … }，Java 没有 function',
  bool: 'Java 的布尔类型是 boolean',
  number: 'Java 的数字类型要写 int、long 或 double',
};

type Explainer = (
  match: RegExpExecArray,
  details: Map<string, string>,
  source: JavaSource,
  /** 出错的那一行代码 */
  line: string,
  /** 出错的文件 */
  code: string,
) => string;

const NO_OBJECT = 'Java 没有对象字面量，{…} 只能用来写数组';

/** 把 {} 赋给了不是数组的类型 */
function noObjectLiteral(type: string): string {
  const name = type.replace(/<.*$/, '');
  const instead: Record<string, string> = {
    Map: '新建空的 Map 用 new HashMap<>()，带初值用 Map.of("键", 值)（建好后不能改）',
    List: '新建空的 List 用 new ArrayList<>()，带初值用 List.of(…)（建好后不能改）',
    Set: '新建空的 Set 用 new HashSet<>()，带初值用 Set.of(…)（建好后不能改）',
  };
  return `${NO_OBJECT}。${instead[name] ?? `新建对象用 new ${name}(…)`}`;
}

const COLLECTORS = new Set(
  'toList toSet toMap toUnmodifiableList toUnmodifiableMap counting groupingBy partitioningBy joining mapping filtering flatMapping reducing collectingAndThen summingInt summingLong summingDouble averagingInt averagingLong averagingDouble minBy maxBy toCollection'.split(
    ' ',
  ),
);

/** type 是练习里的 record，而且有这个组件 */
function hasComponent(source: JavaSource, type: string, name: string): boolean {
  const header = new RegExp(
    String.raw`\brecord\s+${type}(?![\w$])[^(]*\(((?:[^()]|\([^()]*\))*)\)`,
  );
  return [...source.files.values()].some((text) =>
    new RegExp(String.raw`[\w>\]]\s+${name}\s*(?:,|$)`).test(header.exec(text)?.[1] ?? ''),
  );
}

/** 写惯 JavaScript 的人会直接在数组上调用的方法 */
const STREAM_METHODS = /^(?:stream|map|filter|forEach|reduce|flatMap|toList)$/;

function missingSymbol(
  details: Map<string, string>,
  source: JavaSource,
  line: string,
  code: string,
): string {
  const [, kind = '', written = ''] = /^(\w+)\s+(.*)$/.exec(details.get('symbol') ?? '') ?? [];
  if (written === 'await') return NO_AWAIT;
  // 方法引用的参数还没有推断出来，写着 isError(T)
  const symbol = written.replace(/\((?:[A-Z](?:#\d+)?,?)+\)$/, '()');
  const location = details.get('location') ?? '';
  const owner = short(
    /of type (.+)$/.exec(location)?.[1] ??
      /(?:class|interface|enum|record) (\S+)/.exec(location)?.[1] ??
      '',
  );
  const name = symbol.replace(/\(.*$/, '');
  if (kind === 'class') {
    if (OTHER_LANGUAGE[name] !== undefined) return OTHER_LANGUAGE[name];
    if (/^[A-Z]$/.test(name)) {
      return `没有声明类型参数 ${name}：方法自己用的，在返回类型前面写 <${name}>，如 static <${name}> List<${name}> f(…)；整个类用的，写在类名后面`;
    }
    const home = homeOf(name);
    return home === undefined
      ? `没有找到类 ${name}：名字拼错了、还没有写，或者忘了 import`
      : `没有找到类 ${name}：忘了 import ${home}.${name};`;
  }
  if (/\[\]$/.test(owner) && /^(?:length|size)$/.test(name)) {
    return '数组的长度写 length，不带括号';
  }
  if (/\[\]$/.test(owner) && STREAM_METHODS.test(name)) {
    const array = /(\w+)\s*\.\s*\w+\s*\(/.exec(line)?.[1] ?? '数组';
    const stream = `Arrays.stream(${array})`;
    if (name === 'stream') return `数组没有 stream() 方法，写 ${stream}`;
    return name === 'forEach'
      ? `数组没有 forEach 方法：用 for (var x : ${array}) { … }`
      : `数组没有 ${name} 方法：先变成流，如 ${stream}.${name}(…)，最后用 toList() 或 toArray(…) 收集`;
  }
  const [, element] = /^Stream<(Integer|Long|Double)>$/.exec(owner) ?? [];
  if (element !== undefined && /^(?:sum|average)$/.test(name)) {
    const kind = element === 'Integer' ? 'Int' : element;
    return `Stream<${element}> 没有 ${name}()，数字的流才有：先写 .mapTo${kind}(x -> x)，或者把前面的 map 换成 mapTo${kind}`;
  }
  if (/^(?:List|Set|ArrayList|Collection)\b/.test(owner) && /^(?:map|filter|reduce)$/.test(name)) {
    return `${owner} 没有 ${name} 方法：先写 .stream()，再 .${name}(…)，最后用 .toList() 收集`;
  }
  if (owner === 'String' && /^(?:length|size)$/.test(name))
    return '字符串的长度写 length()，带括号';
  if (/^(?:List|ArrayList|Map|HashMap|Set)\b/.test(owner) && /^length$/.test(name)) {
    return '集合的长度写 size()';
  }
  const type = owner.replace(/<.*$/, '').replace(/^.*\./, '');
  const files =
    type === '' ? [] : [...source.files.values()].filter((text) => declares(text, type));
  const referenced = new RegExp(String.raw`::\s*${name}\b`).test(line);
  const field = /^(?:get|is)([A-Z]\w*)$/.exec(name)?.[1];
  if (field !== undefined) {
    const getter = field[0]!.toLowerCase() + field.slice(1);
    if (hasComponent(source, type, getter)) {
      return `${owner} 是 record，取字段的方法和字段同名，写 ${referenced ? `${type}::${getter}` : `${getter}()`}，没有 ${name}()`;
    }
  }
  const [, parameter] = /^variable (\w+) of type (?:java\.lang\.)?Object$/.exec(location) ?? [];
  if (parameter !== undefined && new RegExp(String.raw`\b${parameter}\s*->`).test(code)) {
    return `编译器把 lambda 的参数 ${parameter} 当成了 Object，所以找不到 ${symbol}。${LOST_TYPE}`;
  }
  if (kind === 'variable' && /^[A-Z]\w*[a-z]/.test(name)) {
    const home = homeOf(name);
    if (home !== undefined && imports(code, home, name)) {
      return `类名 ${name} 不能单独当值用：要传构造方法写 ${name}::new，要创建对象写 new ${name}<>()`;
    }
    return home === undefined
      ? `没有找到 ${name}：忘了 import 这个类，或者名字拼错了。创建对象写 new ${name}(…)`
      : `没有找到 ${name}：忘了 import ${home}.${name};`;
  }
  if (kind === 'method' && COLLECTORS.has(name) && !/^(?:Stream|Collectors)\b/.test(owner)) {
    return `没有找到方法 ${symbol}：它在 Collectors 里，写 Collectors.${name}(${symbol.endsWith('()') ? '' : '…'})`;
  }
  if (kind === 'variable' && new RegExp(String.raw`\.\s*${name}\b(?!\s*\()`).test(line)) {
    return `${owner} 没有 ${name} 这个字段。${name} 是方法的话，调用时要加括号：${name}()`;
  }
  if (
    kind === 'method' &&
    /^[A-Z]/.test(name) &&
    new RegExp(String.raw`\bthrow\s+${name}\b`).test(line)
  ) {
    return `漏了 new：异常也是对象，写成 throw new ${name}(…)`;
  }
  const near = files
    .flatMap((text) => text.match(new RegExp(String.raw`(?<![\w$])${name}(?![\w$])`, 'gi')) ?? [])
    .find((found) => found !== name);
  const what = `${owner === '' ? '' : `${owner} 里`}没有找到${kind === 'variable' ? '变量' : '方法'} ${symbol}`;
  if (near !== undefined) return `${what}，但有 ${near}：Java 区分大小写`;
  return kind === 'method' || kind === 'constructor'
    ? `${what}：名字拼错了、还没有写，或者参数类型对不上`
    : `${what}：名字拼错了，或者还没有声明`;
}

const EXPLAIN: readonly [RegExp, Explainer][] = [
  [
    /^(?:incompatible types: )?(?:cannot infer .*\(argument mismatch; )?(invalid method reference )?cannot find symbol/,
    (m, details, source, line, code) =>
      `${m[1] === undefined ? '' : '方法引用写错了：'}${missingSymbol(details, source, line, code)}`,
  ],
  [
    /^incompatible types: (?:bad return type in lambda expression )?possible lossy conversion from (.+) to (.+)$/,
    (m, _, __, line) =>
      m[1] === 'double' && m[2] === 'float' && /\d\.\d+(?![\dfFdD])/.test(line)
        ? '小数默认是 double，这里需要 float：数字后面加 f，如 0.75f'
        : `类型不匹配：${m[1]} 放进 ${m[2]} 可能丢失精度，确定要这样就写强制转换 (${m[2]})`,
  ],
  [
    /^incompatible types: bad return type in (?:lambda expression|method reference) (.+?) cannot be converted to (.+)$/,
    (m) => `lambda 的返回值${mismatch(m[1]!, m[2]!).replace(/^类型不匹配：/, '不对，')}`,
  ],
  [
    /^incompatible types: bad return type in (?:lambda expression|method reference) missing return value/,
    () => 'lambda 要返回一个值，这里却什么都没有返回',
  ],
  [
    /^incompatible types: (?:incompatible parameter types|wrong number of parameters) in/,
    () => 'lambda 的参数个数或类型和这里需要的不一样',
  ],
  [
    /^incompatible types: (\S+) is not a functional interface/,
    (m) => `lambda 不能直接当作 ${m[1]} 用：这里要是只有一个抽象方法的接口，如 Runnable、Function`,
  ],
  [
    /^incompatible types: unexpected return value/,
    () => '这个方法声明的是 void，不能 return 一个值：把 void 改成返回类型',
  ],
  [/^incompatible types: missing return value/, () => '方法声明了返回值，return 后面要写上值'],
  [
    /^incompatible types: no instance\(s\) of type variable\(s\).* so that (?:\S*\.)?Stream<.*conforms to (.+)$/,
    (m) => `流还没有收集成 ${m[1]}：最后加上 .toList()`,
  ],
  [
    /^(?:incompatible types: )?cannot infer type arguments for (\S+?)<>/,
    (m, _, __, line) =>
      `${m[1]} 的构造方法没有接收这些参数的写法：看看参数的个数和类型${/\d\.\d+(?![\dfFdD])/.test(line) ? '。小数默认是 double，参数要 float 时写成 0.75f' : ''}`,
  ],
  [
    /^incompatible types: (?:inference variable|cannot infer|no instance)/,
    () => '泛型的类型对不上：看看传进去的元素类型和这里需要的是不是一样',
  ],
  [/^illegal initializer for (.+)$/, (m) => noObjectLiteral(short(m[1]!))],
  [
    /^incompatible types: try-with-resources not applicable to variable type \((\S+) cannot be converted/,
    (m) => {
      const type = short(m[1]!);
      return `${type} 没有实现 AutoCloseable，不能写在 try 的括号里：它是你写的类，就加上 implements AutoCloseable 和 close()；不需要关闭的，移到括号外面`;
    },
  ],
  [/^incompatible types: (.+) cannot be converted to (.+)$/, (m) => mismatch(m[1]!, m[2]!)],
  [/^incompatible types: (.+)$/, (m) => `类型不匹配：${m[1]}`],
  [/^incomparable types: (.+) and (.+)$/, (m) => `${m[1]} 和 ${m[2]} 是不同的类型，不能用 == 比较`],
  [
    /^bad operand types for binary operator '(.+?)'/,
    (m) => {
      const [, first = '', second = ''] =
        /first type: +(.+?) +second type: +(.+)$/.exec(m.input) ?? [];
      const [left, right] = [short(first), short(second)];
      const primitive = [left, right].find((type) => !type.startsWith('<null'));
      if (primitive !== undefined && [left, right].some((type) => type.startsWith('<null'))) {
        return `${primitive} 是基本类型，不可能是 null，去掉这个判断。要表示「没有值」，把类型换成 ${BOXED[primitive] ?? primitive[0]!.toUpperCase() + primitive.slice(1)}`;
      }
      if (/^[<>]=?$/.test(m[1]!) && (left === 'String' || right === 'String')) {
        return `字符串不能用 ${m[1]} 比较大小，用 a.compareTo(b)`;
      }
      return `${left} 和 ${right} 之间不能用 ${m[1]}`;
    },
  ],
  [
    /^bad operand type (\S+) for unary operator '(.+)'/,
    (m) =>
      `${m[2]} 不能用在 ${m[1]} 上${m[2] === '!' ? '，它只能用在 boolean 上：写出比较，如 a == 0、x == null' : ''}`,
  ],
  [
    /^(\S+) cannot be dereferenced/,
    (m) => `${m[1]} 是基本类型，没有方法和字段：转成字符串用 String.valueOf(x)`,
  ],
  [
    /^array required, but (.+) found/,
    (m) => {
      const type = short(m[1]!);
      const instead = /Map\b/.test(type)
        ? '取值写 get(键)，存值写 put(键, 值)'
        : type === 'String'
          ? '字符串取一个字符用 charAt(i)'
          : '列表取值用 get(i)，改值用 set(i, 值)';
      return `[…] 只能用在数组上，这里是 ${type}：${instead}`;
    },
  ],
  [/^for-each not applicable to expression type/, () => 'for (… : x) 里的 x 要是数组或集合'],
  [
    /^unexpected type/,
    (_, details, __, line) => {
      if (details.get('required') !== 'reference')
        return '= 左边和 ++ 前面要是变量，不能是一个算出来的值';
      const found = details.get('found') ?? '?';
      if (/\bsynchronized\s*\(/.test(line)) {
        return `锁必须是一个对象，不能是基本类型 ${found}：单独放一个字段当锁，如 private final Object lock = new Object()，写 synchronized (lock)`;
      }
      return line === '' || new RegExp(String.raw`[<,]\s*${found}\b`).test(line)
        ? `尖括号里不能写基本类型 ${details.get('found')}，用包装类型 ${BOXED[found] ?? `${found[0]!.toUpperCase()}${found.slice(1)}`}`
        : `这里需要一个对象，给的是基本类型 ${found}`;
    },
  ],
  [
    /^cannot infer type for local variable (\w+)/,
    (m) =>
      m.input.includes('array initializer')
        ? `${NO_OBJECT}，而且要写出类型：int[] ${m[1]} = {1, 2}`
        : `var ${m[1]} 推断不出类型：var 要有初值，而且不能是 null、lambda。写出具体的类型`,
  ],
  [
    /^modifier (\S+) not allowed here/,
    (m, _, __, line) => {
      if (m[1]!.includes('synchronized')) {
        return /\bsynchronized\s+[A-Z]\w*\s*\(/.test(line)
          ? '构造方法不能加 synchronized。通常不需要：对象还没建好，别的线程拿不到它。构造时要改 static 这类共用的数据，就在方法体里写 synchronized (锁) { … }'
          : 'synchronized 只能加在方法上，或者写成同步块 synchronized (锁) { … }';
      }
      if (m[1]!.includes('volatile')) return VOLATILE;
      return `这里不能写 ${m[1]!.replaceAll(',', '、')}：删掉它，或者看看它该写在哪里`;
    },
  ],
  [/^missing return statement/, () => '方法声明了返回值，但有的分支走到结尾也没有 return'],
  [
    /^unreported exception (\S+?);? must be caught or declared to be thrown exception thrown from implicit call to close\(\) on resource variable '(\w+)'/,
    (m) => {
      const type = short(m[1]!);
      return `try 结束时会自动调用 ${m[2]}.close()，它也会抛出 ${type}：给这个 try 加上 catch，或在方法上写 throws ${type}。close() 是你写的话，不会抛就去掉 close() 声明里的 throws`;
    },
  ],
  [
    /^unreported exception (\S+?);? must be caught or declared/,
    (m, _, source) => {
      const type = short(m[1]!);
      const own = [...source.files.values()].some((text) =>
        new RegExp(String.raw`\bclass\s+${type}\s+extends\s+Exception\b`).test(text),
      );
      return `${type} 是受检异常：用 try-catch 处理，或在方法上写 throws ${type}（lambda 里只能用 try-catch）${own ? `。不想处处声明，就让 ${type} 继承 RuntimeException` : ''}`;
    },
  ],
  [
    /^Alternatives in a multi-catch statement cannot be related by subclassing Alternative (\S+) is a subclass of alternative (\S+)/,
    (m) => {
      const [child, parent] = [short(m[1]!), short(m[2]!)];
      return `${child} 是 ${parent} 的子类，不能用 | 写在一起：处理方法一样时只写 ${parent}；不一样时分成两个 catch，${child} 写在前面`;
    },
  ],
  [
    /^exception (\S+) is never thrown in body of corresponding try statement/,
    (m) => `try 里的代码不会抛出 ${m[1]}，这个 catch 多余：删掉它`,
  ],
  [
    /^exception (\S+) has already been caught/,
    (m) =>
      `${short(m[1]!)} 已经被前面的 catch 接住了，这个 catch 永远到不了：前面写的是它自己或它的父类。处理方法不同时，把这个 catch 移到父类的前面；相同就删掉它`,
  ],
  [
    /^variable (\w+) might not have been initialized/,
    (m) => `变量 ${m[1]} 可能还没有赋值就用了：Java 的局部变量没有默认值`,
  ],
  [
    /^variable (\w+) not initialized in the default constructor/,
    (m) => `final 字段 ${m[1]} 没有赋值：声明时给初值，或者在构造方法里赋值`,
  ],
  [/^variable (\w+) might already have been assigned/, (m) => `final 变量 ${m[1]} 可能被赋值两次`],
  [
    /^variable (\w+) is already defined/,
    (m) => `变量 ${m[1]} 在这个方法里已经声明过，Java 不允许内层重名`,
  ],
  [/^(?:method|constructor) (\S+) is already defined/, (m) => `${m[1]} 写了两次，删掉一个`],
  [/^duplicate class: (\S+)/, (m) => `类 ${m[1]} 写了两次：同一个包里不能有两个同名的类`],
  [
    /^cannot assign a value to final variable (\w+)/,
    (m) => `${m[1]} 是 final，不能再赋值。record 的字段也都是 final`,
  ],
  [
    /^(?:local variables referenced from (?:a lambda expression|an inner class) must be final|variable \w+ used as a try-with-resources resource)/,
    (_, __, ___, line) => {
      const rule = 'lambda、内部类和 try (…) 里只能用赋值后不再改变的局部变量';
      return /\w\s*(?:\+\+|--|[-+*/%]=)|(?:\+\+|--)\s*\w/.test(line)
        ? `${rule}，也不能改它。要计数、求和，用流的 count()、mapToLong(…).sum() 或收集器来算，或者换成普通的 for 循环`
        : `${rule}：先存进另一个变量再用`;
    },
  ],
  [
    /^(.+) is not abstract and does not override abstract method (.+) in (.+)$/,
    (m) => `${m[1]} 还缺少 ${m[3]} 要求的方法 ${m[2]}，或者写了但参数、返回值不一样`,
  ],
  [
    /^name clash: (.+) in (\S+) and (.+) in (\S+) have the same erasure/,
    (m) => `${m[2]} 的 ${m[1]} 和 ${m[4]} 要求的 ${m[3]} 参数类型不一样`,
  ],
  [
    /^(.+) in (<anonymous [^>]+>|\S+) cannot (?:implement|override) (.+) in (\S+) attempting to assign weaker access privileges; was (\w+)/,
    (m) =>
      `${m[2]!.startsWith('<') ? '匿名子类的' : `${m[2]} 的`} ${m[1]} 前面要写 ${m[5]}：实现或覆盖 ${m[4]} 的方法时，访问权限不能更小，什么都不写比 ${m[5]} 小`,
  ],
  [
    /^(.+) in (\S+) cannot (?:implement|override) (.+) in (\S+) return type (\S+) is not compatible with (\S+)/,
    (m) => `${m[2]} 的 ${m[1]} 返回 ${m[5]}，而 ${m[4]} 要求返回 ${m[6]}`,
  ],
  [
    /^(.+) in (\S+) cannot (?:implement|override) (.+) in (\S+) overridden method does not throw (\S+)/,
    (m) => `${m[4]} 的 ${m[3]} 没有声明 ${m[5]}，实现它的方法不能抛出这个受检异常`,
  ],
  [
    /^(?:method|\S+ in \S+) does not override or implement a method from a supertype/,
    () => '写了 @Override，但父类和接口里没有这个方法：检查方法名、参数的个数和类型',
  ],
  [/^cannot inherit from final (\S+)/, (m) => `${m[1]} 是 final，不能继承`],
  [/^no interface expected here/, () => '接口之间用 extends，类实现接口用 implements'],
  [/^interface expected here/, () => 'implements 后面要是接口，继承类用 extends'],
  [
    /^(\S+) is abstract; cannot be instantiated/,
    (m) => `${m[1]} 是接口或抽象类，不能直接 new：new 它的实现，如 new ArrayList<>()`,
  ],
  [
    /^class is not allowed to extend sealed class: (\S+)/,
    (m) => `${m[1]} 是 sealed，只有 permits 里列出的类型才能继承或实现它`,
  ],
  [
    /^field declaration must be static/,
    () => 'record 的字段写在名字后面的括号里，花括号里不能再加字段',
  ],
  [
    /^(?:method|constructor) (\S+) in (?:class|record|interface|enum) (\S+) cannot be applied to given types/,
    (m, details) => {
      const [, kind, name, owner = ''] = /^(\w+) (\S+) in \w+ ([^\s<]+)/.exec(m.input) ?? [];
      const target = kind === 'constructor' ? `new ${name}` : `${short(owner)} 的 ${name}`;
      const [required, found] = ['required', 'found'].map((key) => {
        const types = details.get(key);
        return types === undefined || types === 'no arguments'
          ? ''
          : types.replace(/<null(?:type)?>/g, 'null').replaceAll(',', ', ');
      });
      return `调用 ${target} 时参数对不上：${required === '' ? '它不要参数' : `需要 (${required})`}，${found === '' ? '这里没有给' : `给的是 (${found})`}`;
    },
  ],
  [
    /^no suitable (?:method|constructor) found for ([^(\s]+)\((.*?)\)/,
    (m) => `没有能接受这些参数的 ${m[1]}：给的是 (${m[2]!.replaceAll(',', ', ')})`,
  ],
  [
    /^non-static variable this cannot be referenced from a static context/,
    () =>
      'static 方法里没有 this，也不能 new 非 static 的内部类：给内部类加上 static，或把它移到外面',
  ],
  [
    /^non-static (?:method|variable) (\S+) cannot be referenced from a static context/,
    (m) => `${m[1]} 不是 static，要先创建对象再用它`,
  ],
  [
    /^reference to (\S+) is ambiguous/,
    (m) =>
      m.input.includes('both method') || m.input.includes('both constructor')
        ? `${m[1]} 有几个都对得上，编译器不知道该用哪个：把参数的类型写明确，null 写成 (String) null 这样`
        : `${m[1]} 有几个同名的，编译器不知道该用哪个：import 写出完整的名字，不用 *`,
  ],
  [/^package system does not exist/, () => 'System 的 S 要大写：System.out.println(…)'],
  [
    /^package javax\.((?:annotation|persistence|servlet|transaction|validation|inject)\b\S*) does not exist/,
    (m) => `Spring Boot 3 起这个包改名了：把 javax.${m[1]} 改成 jakarta.${m[1]}`,
  ],
  [
    /^(?:[a-z]\w*\.)*(\S+) is a preview API and is disabled by default/,
    (m) => `${m[1]} 还是预览特性，默认不能用，练习也用不到它。换成课文里讲的写法`,
  ],
  [
    /^unnamed classes are a preview feature/,
    () => '有方法或变量写在了类的外面：看看前面是不是多了一个右花括号 }',
  ],
  [
    /^(.+?) (?:is|are) a preview feature and (?:is|are) disabled by default/,
    (m) => `${m[1]} 还是预览特性，默认不能用，练习也用不到它。换成课文里讲的写法`,
  ],
  [
    /^package (\S+) does not exist/,
    (m) => `没有 ${m[1]} 这个包：检查名字有没有拼错，或 pom.xml 里的依赖有没有删掉`,
  ],
  [
    /^class (\w+) is public, should be declared in a file named (\S+)/,
    (m) => `public 类 ${m[1]} 要放在 ${m[2]} 里，文件名和类名要一样`,
  ],
  [/^unreachable statement/, () => '这一行永远执行不到，前面已经 return、throw 或是死循环'],
  [/^break outside switch or loop/, () => 'break 要写在循环或 switch 里'],
  [/^duplicate case label/, () => '同一个 case 写了两次'],
  [
    /^this case label is dominated by a preceding case label/,
    () =>
      '这个 case 永远轮不到：前面的 case 已经把它的情况都匹配走了。范围小的（带 when 的、更具体的类型）写在前面',
  ],
  [
    /^generic array creation/,
    () =>
      '不能创建元素是泛型的数组：运行时没有 T 的类型。改用 List<T>；一定要数组时，让调用方传进来或传 T[]::new',
  ],
  [
    /^invalid (?:canonical|compact) constructor in record (\S+) \(attempting to assign stronger access privileges; was (\w+)\)/,
    (m) =>
      m[2] === 'package'
        ? `record ${m[1]} 的构造器不能写 private：访问权限不能比 record 自己更小`
        : `record ${m[1]} 是 ${m[2]} 的（写在接口里的 record 也是 public），构造器前面要写 ${m[2]}：访问权限不能比 record 自己更小`,
  ],
  [
    /^(\S+) has private access in (\S+)/,
    (m, _, source, line) => {
      const [name, type] = [m[1]!, short(m[2]!)];
      if (!hasComponent(source, type, name)) return `${name} 是 private，在 ${type} 外面用不到`;
      return new RegExp(String.raw`\b${type}\s*\.\s*${name}\b`).test(line)
        ? `${type} 是 record，要把取 ${name} 的方法传进去，写成方法引用 ${type}::${name}，用两个冒号`
        : `${type} 是 record，在外面取 ${name} 要加括号，调用方法 ${name}()`;
    },
  ],
  [
    /^(\S+) is not public in (\S+); cannot be accessed from outside package/,
    (m) => `${m[1]} 没有写 public，别的包用不到`,
  ],
];

/** 说明里用到学习者声明的类型参数时，写明它是哪里来的 */
function explain(item: Diagnostic, source: JavaSource): string | undefined {
  const note = explainText(item, source);
  if (note === undefined || !/^incompatible types/.test(item.text)) return note;
  const used = [...item.own].filter(([name]) => new RegExp(String.raw`\b${name}\b`).test(note));
  if (used.length === 0) return note;
  const owners = [...new Set(used.map(([, owner]) => owner))];
  const where = owners.map(
    (owner) =>
      `${used.flatMap(([name, by]) => (by === owner ? [name] : [])).join('、')} 是${owner}声明的类型参数`,
  );
  return `${note}（${where.join('，')}，具体是什么类型由使用它的代码决定）${filterHint(item, source)}`;
}

/** filter(type::isInstance) 以后，流里元素的类型还是原来的 */
function filterHint(item: Diagnostic, source: JavaSource): string {
  const code = (source.files.get(item.file) ?? '').split('\n').slice(0, item.line).join('\n');
  const statement = code
    .replace(/;\s*$/, '')
    .split(/[;{}]\s*\n/)
    .at(-1)!;
  return /\.filter\(\s*\w+::isInstance\s*\)/.test(statement) && !/\.map\(/.test(statement)
    ? '。filter 只挑选，不改变元素的类型：后面再写 .map(type::cast)'
    : '';
}

function explainText(item: Diagnostic, source: JavaSource): string | undefined {
  if (
    /^the switch (?:statement|expression) does not cover all possible input values/.test(item.text)
  ) {
    return explainUncovered(source.files.get(item.file) ?? '', item.line, source.files.values());
  }
  const code = source.files.get(item.file) ?? '';
  const rows = code.split('\n');
  const line = rows[item.line - 1] ?? '';
  if (SYNTAX_ERROR.test(item.text)) {
    return (
      SYNTAX.find((rule) => (rule.line?.test(line) ?? true) && (rule.text?.test(item.text) ?? true))
        ?.note ?? '语法错误：看看这一行和上一行有没有少分号、括号，或多写了符号'
    );
  }
  const reason = item.details.get('reason');
  if (
    reason === undefined ||
    /infer|bad return type|no instance|invalid \w+ reference/.test(reason)
  ) {
    const offset = rows.slice(0, item.line - 1).join('\n').length + item.column;
    const inferred = explainInference(
      `${item.text}${reason === undefined ? '' : ` ${reason}`}`,
      callAt(
        code,
        item.line === 1 ? item.column - 1 : offset,
        /^incompatible types: bad return type/.test(item.text),
      ),
    );
    if (inferred !== undefined) return inferred;
  }
  for (const [pattern, describe] of EXPLAIN) {
    const match = pattern.exec(item.text);
    if (match !== null) return describe(match, item.details, source, line, code);
  }
  return undefined;
}

/** Windows 上 Maven 有时写成 /C:/… */
function relativeTo(path: string, stage: string): string {
  const root = `${stage.replaceAll('\\', '/')}/`;
  const file = path.replaceAll('\\', '/');
  const at = file.indexOf(root);
  return at === -1 ? file : file.slice(at + root.length);
}

/** 出错的那一行不归学习者改时，不能照着它说「转成某个类型」 */
function explainCaller(item: Diagnostic): string | undefined {
  const [, from, to] =
    /^incompatible types: (?!bad return|inference|cannot infer|no instance)(.+) cannot be converted to (.+)$/.exec(
      item.text,
    ) ?? [];
  if (from === undefined || to === undefined || /^(?:capture#|CAP#)/.test(to)) return undefined;
  return `调用的地方需要 ${uncapture(short(to))}，给的是 ${uncapture(short(from))}，和你的声明对不上：参数和返回值的类型改回要求的那样`;
}

function parseDiagnostics(output: string, source: JavaSource): Diagnostic[] {
  const { stage, ownTests } = source;
  const origins = new Map<Diagnostic, Map<string, string>>();
  let explained: Diagnostic | undefined;
  const found: Diagnostic[] = [];
  let current: Diagnostic | undefined;
  for (const line of output.split(/\r?\n/)) {
    const match = /^\[ERROR\] (\S.*?\.java):\[(\d+),(\d+)\] (.*)$/.exec(line);
    if (match !== null) {
      const relative = relativeTo(match[1]!, stage);
      current = {
        file: relative,
        line: Number(match[2]),
        column: Number(match[3]),
        test: ownTests !== true && relative.includes('src/test/'),
        text: match[4]!.trim(),
        details: new Map(),
        raw: '',
        own: new Map(),
      };
      found.push(current);
      origins.set(current, new Map());
      explained = undefined;
      continue;
    }
    // 补充行有缩进；Maven 第二次打印时前面多一个 [ERROR]
    const more = /^(?:\[ERROR\])?\s{2,}(\S.*)$/.exec(line)?.[1];
    // 「where T is a type-variable: …」解释 T 从哪里来，不是错误的内容
    if (more !== undefined && /^where \S+ (?:is a|are) /.test(more)) {
      explained = current ?? explained;
      current = undefined;
      continue;
    }
    if (more !== undefined && explained !== undefined) {
      const [, name, origin] = /^(\S+) (extends .+)$/.exec(more) ?? [];
      if (name !== undefined) origins.get(explained)!.set(name, origin!);
      continue;
    }
    if (more === undefined || current === undefined) {
      current = undefined;
      continue;
    }
    const detail = /^(symbol|location|required|found|reason):\s*(.*)$/.exec(more);
    if (detail === null) {
      // reason 往往有好几行，其余的只有一行
      const reason = current.details.get('reason');
      if (reason === undefined) current.text += ` ${more.trim()}`;
      else current.details.set('reason', `${reason} ${more.trim()}`);
    } else current.details.set(detail[1]!, detail[2]!.replace(/\s+/g, ' ').trim());
  }
  for (const item of found) {
    item.raw = [item.text, ...[...item.details].map(([name, value]) => `${name}: ${value}`)].join(
      '；',
    );
    const { rename, own } = typeNames(
      origins.get(item)!,
      source.files.values(),
      source.files.get(item.file) ?? '',
      item.raw,
    );
    item.own = own;
    item.text = rename(item.text);
    for (const [name, value] of item.details) item.details.set(name, rename(value));
  }
  // 编译失败时，同一批错误 Maven 打印两遍
  const seen = new Set<string>();
  const broken = new Set<string>();
  return found.filter((item) => {
    const key = `${item.file}:${item.line}:${item.raw}`;
    if (seen.has(key)) return false;
    seen.add(key);
    // 有语法错误时，编译器从那一行往后都可能读错，同一个文件只留第一条
    if (!SYNTAX_ERROR.test(item.text)) return true;
    if (broken.has(item.file)) return false;
    broken.add(item.file);
    return true;
  });
}

/** 源码目录 src/main/java 下面的目录就是包名 */
function expectedPackage(file: string): string | undefined {
  return /(?:^|\/)src\/(?:main|test)\/java\/(?:(.*)\/)?[^/]+$/
    .exec(file)
    ?.map((part) => part ?? '')[1]
    ?.replaceAll('/', '.');
}

/**
 * 包声明和目录对不上时，javac 说的是「类重复了」，用到这个类的文件又各报一次「访问不了」。
 * 换成在包声明那一行说明，连带的不列。
 */
function blamePackage(items: Diagnostic[], source: JavaSource): Diagnostic[] {
  const mismatched = (file: string): Diagnostic | undefined => {
    const text = source.files.get(file);
    const expected = expectedPackage(file);
    if (text === undefined || expected === undefined) return undefined;
    const rows = text.split('\n');
    const index = rows.findIndex((row) => /^\s*package\s/.test(row));
    const actual = /^\s*package\s+([\w.]+)/.exec(rows[index] ?? '')?.[1] ?? '';
    if (actual === expected) return undefined;
    const should = expected === '' ? '不要写 package' : `第一行应当是 package ${expected};`;
    return {
      file,
      line: Math.max(index, 0) + 1,
      column: 1,
      test: false,
      text: `${actual === '' ? '缺少包声明' : `包声明和目录对不上，现在写的是 ${actual}`}：${should}（${file.slice(file.lastIndexOf('/') + 1)} 所在的目录就是包名）`,
      details: new Map(),
      raw: '',
      own: new Map(),
      written: true,
    };
  };
  const result: Diagnostic[] = [];
  const blamed = new Map<string, Diagnostic>();
  /** 找不到的类其实写了，只是所在的文件包声明不对 */
  const hidden = (item: Diagnostic): string | undefined => {
    const name = /^(?:class|variable) (\w+)$/.exec(item.details.get('symbol') ?? '')?.[1];
    if (!/^cannot find symbol/.test(item.text) || name === undefined) return undefined;
    return [...source.files.keys()].find((file) => file.endsWith(`/${name}.java`));
  };
  for (const item of items) {
    const unreadable =
      /^cannot access \S+ bad source file: (.+?\.java) file does not contain class/.exec(
        item.text,
      )?.[1];
    const missing = hidden(item);
    const file =
      unreadable !== undefined ? relativeTo(unreadable, source.stage) : (missing ?? item.file);
    const cause =
      unreadable !== undefined || missing !== undefined || /^duplicate class: /.test(item.text)
        ? // 包声明写错的文件反过来也找不到同一个目录里的类
          (mismatched(file) ?? (missing === undefined ? undefined : mismatched(item.file)))
        : undefined;
    if (cause !== undefined) {
      blamed.set(cause.file, cause);
    } else if (unreadable === undefined || !items.some((other) => other.file === file)) {
      result.push(item);
    }
  }
  return [...blamed.values(), ...result];
}

/** 一处写错带出来的其他错误，照着它们改会越改越远，不列 */
function dropFollowing(items: readonly Diagnostic[], source: JavaSource): Diagnostic[] {
  const rows = (item: Diagnostic) => source.files.get(item.file)?.split('\n') ?? [];
  return items.filter((item) => {
    const others = items.filter((other) => other !== item && other.file === item.file);
    // map[key]：先报「String 不能转成 int」，再报「不是数组」
    if (/^incompatible types: \S+ cannot be converted to int$/.test(item.text)) {
      return !others.some(
        (other) =>
          other.line === item.line &&
          other.column <= item.column &&
          /^array required, but \S*Map</.test(other.text),
      );
    }
    // 匿名子类的父类没有定下来，花括号里就找不到要重写的方法、继承来的方法
    const orphan =
      /does not override or implement a method from a supertype$/.test(item.text) ||
      (/^cannot find symbol/.test(item.text) && !item.details.has('location'));
    return !(
      orphan &&
      others.some((other) => {
        if (
          !/^(?:incompatible types: )?(?:cannot infer type arguments|possible lossy conversion|no suitable constructor|constructor )/.test(
            other.text,
          )
        ) {
          return false;
        }
        const code = rows(other)
          .slice(other.line - 1)
          .join('\n');
        const body = /\)\s*\{/.exec(code);
        if (body === null || code.slice(0, body.index).includes(';')) return false;
        let depth = 0;
        for (let index = body.index + body[0].length - 1; index < code.length; index += 1) {
          if (code[index] === '{') depth += 1;
          if (code[index] === '}') depth -= 1;
          if (depth === 0) {
            const last = other.line + code.slice(0, index).split('\n').length - 1;
            return item.line >= other.line && item.line <= last;
          }
        }
        return false;
      })
    );
  });
}

function declares(text: string, type: string): boolean {
  return new RegExp(String.raw`(?:class|interface|enum|record)\s+${type}(?![\w$])`).test(text);
}

/** 错误报在判题代码或没改过的文件里时，找到学习者该看的那一行：先找方法，再找它所在的类型 */
function findCause(item: Diagnostic, source: JavaSource): string | undefined {
  const text = short(item.text);
  const location = short(item.details.get('location') ?? '');
  const last = (name: string | undefined) => name?.replace(/<.*$/, '').replace(/^.*\./, '');
  const [, required, contract] =
    /does not override abstract method (\w+)\(.*\) in (\S+)$/.exec(text) ?? [];
  const owner = last(
    contract ??
      /of type (\S+)/.exec(location)?.[1] ??
      /(?:class|interface|enum|record) (\S+)/.exec(location)?.[1] ??
      / in (?:class|record|interface|enum) (\S+) cannot be applied/.exec(text)?.[1] ??
      /has private access in (\S+)/.exec(text)?.[1],
  );
  const line = source.files.get(item.file)?.split('\n')[item.line - 1] ?? '';
  const called = [...line.matchAll(/(?:\.|\bnew )(\w+)(?:<[^>]*>)?\(/g)].map((match) => match[1]!);
  const method = required ?? /^(?:method|constructor) (\w+) in/.exec(text)?.[1];
  const wanted = /^(?:method|variable) (\w+)/.exec(item.details.get('symbol') ?? '')?.[1];

  const find = (pattern: RegExp, only?: string): string | undefined => {
    for (const [file, content] of source.files) {
      if (source.untouched.has(file) || file.includes('src/test/')) continue;
      if (only !== undefined && !declares(content, only)) continue;
      const index = content.split('\n').findIndex((row) => pattern.test(row));
      if (index !== -1) return `${source.display}${file} 第 ${index + 1} 行`;
    }
    return undefined;
  };
  // 声明的前面是返回类型或修饰符，构造方法可以什么都没有；调用的前面是点、等号、return 或 new
  const declaration = (name: string, flags = '') =>
    new RegExp(
      String.raw`^\s*(?!return\b|new\b|throw\b|else\b)(?:@\w+\s+)*(?:(?:[\w<>[\],.?]+\s+)+${name}\s*\(|${name}\s*\([^)]*\)[^;]*\{)`,
      flags,
    );
  const type = (name: string) =>
    new RegExp(String.raw`(?:class|interface|enum|record)\s+${name}(?![\w$])`);

  if (wanted !== undefined && owner !== undefined) {
    return find(declaration(wanted, 'i'), owner) ?? find(type(owner));
  }
  if (method !== undefined) {
    return (
      find(declaration(method), owner) ?? (owner === undefined ? undefined : find(type(owner)))
    );
  }
  for (const name of called) {
    const found = find(declaration(name)) ?? find(type(name));
    if (found !== undefined) return found;
  }
  return owner === undefined ? undefined : find(type(owner));
}

type Failure = Pick<CaseResult, 'message' | 'expected' | 'actual' | 'stack'>;

const MAX_DIAGNOSTICS = 5;
const MAX_RAW = 300;

/** 编译没通过时的说明；输出里没有编译错误时返回 undefined。 */
export function describeCompileFailure(output: string, source: JavaSource): Failure | undefined {
  /** 判题副本的路径换成练习目录的，学习者打不开前者 */
  const localize = (text: string) =>
    [`${source.stage}/`, `${source.stage}\\`].reduce(
      (whole, root) => whole.replaceAll(root, source.display),
      text,
    );
  const all = dropFollowing(blamePackage(parseDiagnostics(output, source), source), source);
  if (all.length === 0) return undefined;
  const own = all.filter((item) => !item.test);
  const format = (item: Diagnostic): string => {
    const raw = localize(item.written ? item.text : item.raw).slice(0, MAX_RAW);
    const here = `${source.display}${item.file} 第 ${item.line} 行`;
    const indirect = item.test || source.untouched.has(item.file);
    const cause = indirect ? findCause(item, source) : undefined;
    const note = item.written
      ? undefined
      : indirect
        ? (explainCaller(item) ?? explain(item, source))
        : explain(item, source);
    // 判题代码不在学习者的目录里，写出位置也打不开
    const where = cause ?? (item.test ? undefined : here);
    return [
      [where, note === undefined ? raw : short(note)]
        .filter((part) => part !== undefined)
        .join('：'),
      ...(indirect && !item.test
        ? [
            `  ${cause === undefined ? '' : `报错的位置是 ${here}，`}这个文件和起始代码一样，不用改它`,
          ]
        : []),
      ...(note === undefined ? [] : [`  编译器原文：${raw}`]),
    ].join('\n');
  };
  const list = (items: Diagnostic[]): string => {
    // 判题里同一个名字用了几次，就有几条相同的错误，只显示一次
    const lines = [...new Set(items.map(format))];
    const rest = lines.length - MAX_DIAGNOSTICS;
    if (rest > 0) lines.splice(MAX_DIAGNOSTICS, rest, `……还有 ${rest} 处，改完前面的再看`);
    return lines.join('\n');
  };
  const stack = localize(output.trim());

  if (own.length === 0) {
    return {
      message:
        '编译没通过：你的代码自己能编译，但判题要用到的名字或类型和它对不上。按课文「练习」里的名字、参数和返回值来写',
      expected: '判题用到的类和方法都存在，参数和返回值的类型与要求一致',
      actual: list(all),
      stack,
    };
  }
  const changed = own.filter((item) => !source.untouched.has(item.file));
  return {
    message:
      changed.length > 0
        ? `编译没通过：你的代码有 ${changed.length} 处错误，先从第一处改起`
        : '编译没通过：报错的文件你没有改过，原因在它用到的你写的代码里',
    expected: '代码能通过编译（在练习目录运行 mvn -q compile）',
    actual: list([...changed, ...own.filter((item) => source.untouched.has(item.file))]),
    stack,
  };
}
