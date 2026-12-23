import { mismatch, short, uncapture, withoutVariables } from './java-types.ts';

/**
 * 泛型推断失败时，javac 把原因一层层包起来：
 * incompatible types: cannot infer type-variable(s) R (argument mismatch; bad return type in lambda expression A cannot be converted to B)
 * 这里取出最里面的原因，说明是哪个方法、需要什么、给的是什么。
 */

/** 出错的位置在哪个方法的括号里 */
export interface Call {
  name: string;
  /** 显示用的名字，静态方法带上类名，如 List.of */
  label: string;
  /** 括号里的代码 */
  args: string;
}

function matching(code: string, open: number): string {
  let depth = 0;
  for (let index = open; index < code.length; index += 1) {
    if (code[index] === '(') depth += 1;
    if (code[index] === ')') depth -= 1;
    if (depth === 0) return code.slice(open + 1, index);
  }
  return code.slice(open + 1);
}

const callBefore = (code: string, open: number): Call | undefined => {
  const [, owner = '', name] =
    /((?<![\w.])[A-Z]\w*\.)?([A-Za-z_$][\w$]*)\s*(?:<[^<>()]*>)?\s*$/.exec(code.slice(0, open)) ??
    [];
  if (name === undefined || /^(?:if|while|for|switch|catch|return|try)$/.test(name))
    return undefined;
  return { name, label: `${owner}${name}`, args: matching(code, open) };
};

/** offset 是编译器指着的位置：方法名前的点、左括号；inside 表示它在参数里面，指着的可能是另一个调用 */
export function callAt(code: string, offset: number, inside = false): Call | undefined {
  const direct = inside ? null : /^(?:\.\s*\w+\s*)?\(/.exec(code.slice(offset));
  let open = direct === null ? -1 : offset + direct[0].length - 1;
  for (let index = offset - 1, depth = 0; open === -1 && index >= 0; index -= 1) {
    if (code[index] === ')') depth += 1;
    if (code[index] === '(') depth -= 1;
    if (depth === -1) open = index;
    // 走到了语句外面：不在哪个方法的括号里
    if (depth === 0 && code[index] === ';') return undefined;
  }
  const call = open === -1 ? undefined : callBefore(code, open);
  if (call?.name !== 'collect') return call;
  // 错误都报在 collect 上，要改的是传给它的收集器
  const collector = /^\s*(?:Collectors\s*\.\s*)?\w+\s*\(/.exec(call.args)?.[0];
  return (collector && callBefore(call.args, collector.length - 1)) || call;
}

/** 只在尖括号外面按逗号切开 */
function splitTypes(text: string): string[] {
  const parts = [''];
  let depth = 0;
  for (const char of text) {
    if (char === '<') depth += 1;
    if (char === '>') depth -= 1;
    if (char === ',' && depth === 0) parts.push('');
    else parts[parts.length - 1] += char;
  }
  return parts.map((part) => part.trim()).filter((part) => part !== '');
}

const NUMBER = /^(?:Integer|Long|Double|int|long|double)$/;
const boxed = (type: string) => ({ int: 'Integer', long: 'Long', double: 'Double' })[type] ?? type;

/** Integer::sum 用在 Long 上时，直接写出该换成哪个 */
function numberMethod(given: string, call: Call | undefined): string {
  const [, owner, method] = /\b(Integer|Long|Double)::(\w+)/.exec(call?.args ?? '') ?? [];
  const type = boxed(short(given));
  return owner === undefined || owner === type || !NUMBER.test(type)
    ? ''
    : `。${owner}::${method} 换成 ${type}::${method}`;
}

/** inference variable T has incompatible …：编译器列出的几处要求互相矛盾 */
function explainBounds(text: string, call: Call | undefined): string {
  const list = (name: string) =>
    splitTypes(
      new RegExp(`${name}(?: bounds?| constraints?): (.+?)(?= (?:equality|lower|upper) |$)`)
        .exec(text)?.[1]
        ?.replace(/\)+$/, '') ?? '',
    );
  const where = call?.label ?? '泛型';
  const [equal, lower, upper] = ['equality', 'lower', 'upper'].map(list) as [
    string[],
    string[],
    string[],
  ];
  const [first, second] = splitTypes(
    /incompatible equality constraints (.+)$/.exec(text)?.[1]?.replace(/\)+$/, '') ?? '',
  ).map((type) => withoutVariables(short(type)));
  if (first !== undefined && second !== undefined) {
    return `${where}${call === undefined ? '' : ' '}的类型对不上：一处是 ${first}，另一处是 ${second}，要写成同一种`;
  }
  if (lower.includes('void')) {
    return `传给 ${where} 的 lambda 没有返回值（void）：它要返回一个新的值。只想逐个处理、不要结果时用 forEach`;
  }
  const limits = upper.filter((type) => !/^(?:java\.lang\.)?Object$/.test(type));
  const comparable = limits.some((type) => /^(?:java\.lang\.)?Comparable\b/.test(type));
  if (comparable && lower[0] !== undefined) {
    return `${short(lower[0])} 没有实现 Comparable，${where} 不知道怎么比较大小：再传一个比较器，如 Comparator.comparing(…)`;
  }
  const wanted = equal.length > 0 && lower.length > 0 ? equal[0] : limits[0];
  const given =
    lower.find((type) => type !== wanted) ?? (wanted === equal[0] ? undefined : equal[0]);
  return wanted === undefined || given === undefined
    ? `${where}${call === undefined ? '' : ' '}的类型对不上：看看传进去的元素类型和这里需要的是不是一样`
    : `${where}${call === undefined ? '' : ' '}的${mismatch(given, wanted, true).replace(/^类型不匹配/, '类型对不上')}${numberMethod(given, call)}`;
}

/** 方法引用 X::f 自己写得不对 */
function explainReference(text: string, call: Call | undefined): string | undefined {
  const at = call === undefined ? '方法引用不对' : `传给 ${call.label} 的方法引用不对`;
  const ambiguous = /^reference to (\w+) is ambiguous/.exec(text)?.[1];
  if (ambiguous !== undefined) {
    return `${at}：${ambiguous} 有几个，都对得上，编译器不知道用哪个。换成 lambda 写明白，如 x -> x.${ambiguous}()`;
  }
  const instance = /^unexpected instance method (\w+)/.exec(text)?.[1];
  if (instance !== undefined) {
    return `${at}：${instance} 不是 static 方法，类名::${instance} 用不了。写成 this::${instance} 或 对象::${instance}，或者给它加上 static`;
  }
  const fixed = /^unexpected static method (\w+)/.exec(text)?.[1];
  if (fixed !== undefined) return `${at}：${fixed} 是 static 方法，写成 类名::${fixed}`;
  const [, from, to] =
    /^incompatible types: (.+?) cannot be converted to (.+?)\)*$/.exec(text) ?? [];
  if (from !== undefined && to !== undefined) {
    const reason =
      numberMethod(from, call) || '。它接收的参数和这里传给它的不一样，换成 lambda 写明白';
    return `${at}：这里需要 ${withoutVariables(short(to))}，给的是 ${withoutVariables(short(from))}${reason}`;
  }
  const [, type, given = ''] =
    /^(?:no suitable (?:constructor|method) found for|constructor) (\w+)(?:\(([^)]*)\))?/.exec(
      text,
    ) ?? [];
  if (type !== undefined) {
    const types = splitTypes(short(given)).join(', ');
    const base = `${at}：这个位置会传给它 (${types})，而 ${type} 没有接收这些参数的写法`;
    // 三个参数的 toMap，第三个是合并函数，不是用哪种 Map
    return call?.name === 'toMap' && new RegExp(`${type}::new`).test(call.args)
      ? `toMap 的第三个参数是合并函数（键重复时留哪一个），不能直接写 ${type}::new。先写合并函数，如 (a, b) -> b，${type}::new 放到第四个`
      : `${base}。看看参数的个数和顺序`;
  }
  return undefined;
}

/** comparing(x -> …) 后面接着调用时，编译器来不及推断 x 的类型 */
export const LOST_TYPE =
  'comparing(…) 后面接着写 .reversed()、.thenComparing(…) 时推断不出类型：写出参数的类型，如 (类型 x) -> …，或者用方法引用 类型::方法';

/** text 是编译器的整段输出，接成一行；看不出是推断失败时返回 undefined。 */
export function explainInference(text: string, call: Call | undefined): string | undefined {
  const candidates = /^no suitable (?:method|constructor) found for (\w+)/.exec(text);
  if (candidates !== null) {
    if (
      candidates[1] === 'thenComparing' &&
      /Comparator<\? super (?:java\.lang\.)?Object>/.test(text)
    ) {
      return `编译器把前面 lambda 的参数当成了 Object。${LOST_TYPE}`;
    }
    // 参数个数就不对的候选不用看；只剩一个时，原因就是它的
    const reasons = [
      ...text.matchAll(/ is not applicable \((.*?)\)(?= (?:method|constructor) |$)/g),
    ]
      .map((match) => match[1]!)
      .filter((reason) => !/argument lists differ in length/.test(reason));
    if (reasons.length !== 1) return undefined;
    const inner = explainInference(reasons[0]!, call);
    if (inner !== undefined) return inner;
    const [, from, to] =
      /^argument mismatch; (.+) cannot be converted to (.+)$/.exec(reasons[0]!) ?? [];
    return from === undefined || to === undefined
      ? undefined
      : `${candidates[1]} 的参数不对，${mismatch(from, to).replace(/^类型不匹配：/, '')}`;
  }

  const reference = /invalid (?:method|constructor) reference (.*)$/.exec(text)?.[1];
  if (reference !== undefined) return explainReference(reference, call);

  const [, kind, returned] =
    /bad return type in (lambda expression|method reference) (.+?)\)*$/.exec(text) ?? [];
  if (returned !== undefined) {
    const at =
      `${call === undefined ? '' : `传给 ${call.label} 的`}${kind === 'lambda expression' ? ' lambda ' : '方法引用'}`.trimStart();
    if (/^missing return value/.test(returned)) {
      return `${at}要返回一个值，这里却什么都没有返回：写了大括号，里面就要写 return；只有一个表达式时去掉大括号，如 x -> x.name()`;
    }
    const [, from, to] = /^(.+?) cannot be converted to (.+)$/.exec(returned) ?? [];
    if (from === undefined || to === undefined) return undefined;
    const problem = mismatch(from, to);
    const text = problem.startsWith('类型不匹配：')
      ? problem.replace('类型不匹配：', '不对，')
      : `不对：${problem}`;
    // 方法引用后面不能再接调用
    return kind === 'method reference' && text.endsWith('加上 .stream()')
      ? `${at}的返回值${text}，写成 lambda，如 x -> x.items().stream()`
      : `${at}的返回值${text}`;
  }

  if (/inference variable \S+ has incompatible/.test(text)) return explainBounds(text, call);

  const [, actual, needed] =
    /no instance\(s\) of type variable\(s\) .+? exist so that (.+?) conforms to (.+?)\)*$/.exec(
      text,
    ) ?? [];
  if (
    actual !== undefined &&
    needed !== undefined &&
    !/^(?:java\.util\.stream\.)?Stream\b/.test(actual)
  ) {
    return mismatch(actual, needed, true);
  }

  const [, from, to] =
    /\(argument mismatch; (.+?) cannot be converted to (.+?)\)*$/.exec(text) ?? [];
  if (/cannot infer type-variable/.test(text) && from !== undefined && to !== undefined) {
    const where = call === undefined ? '' : `传给 ${call.label} 的参数`;
    return `${where}${mismatch(uncapture(from), to).replace(/^类型不匹配：/, where === '' ? '类型不匹配：' : '不对，')}`;
  }
  return undefined;
}
