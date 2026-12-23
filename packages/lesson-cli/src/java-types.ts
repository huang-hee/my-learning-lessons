/** Java 类型名的显示，和「这里需要 A，给的是 B」的说明。 */

const PRIMITIVE = /^(?:byte|short|int|long|float|double|char|boolean)$/;
export const BOXED: Record<string, string> = { int: 'Integer', char: 'Character' };

/** java.lang.String 写成 String；要学习者照着写的 import 除外 */
export function short(name: string): string {
  return name.replace(/(?<!import )(?<![\w.])(?:[a-z_]\w*\.)+(?=[A-Z])/g, '');
}

/** 编译器给通配符起的临时名字，如 capture#1 of ? extends Number，学习者只写过 ? extends Number */
export const uncapture = (type: string): string => type.replace(/capture#\d+ of /g, '');

/** 类型参数是哪个类或方法声明的，如 class Box<T>、static <T> List<T> of(…) */
function declaredAt(code: string, letter: string): string | undefined {
  const type = new RegExp(
    String.raw`\b(?:class|interface|record)\s+(\w+)\s*<[^{(]*\b${letter}\b[^{(]*[{(]`,
  ).exec(code)?.[1];
  if (type !== undefined) return ` ${type} `;
  const method = new RegExp(
    String.raw`(?:^|[;{}]|\b(?:public|protected|private|static|final|default))\s*<(?:[^<>()]|<[^<>()]*>)*\b${letter}\b(?:[^<>()]|<[^<>()]*>)*>\s*[\w.<>[\]?, ]*?\b(\w+)\s*\(`,
    'm',
  ).exec(code)?.[1];
  return method === undefined ? undefined : `方法 ${method} `;
}

/**
 * 错误里的类型名从哪里来。直接运行 javac 时，错误后面有「where T is a type-variable: …」，
 * origins 是名字 → 那一行说明；经过 Maven 时没有这几行，到出错的文件 code 里找声明。
 * 返回 rename：通配符的临时名字换回学习者写的 ? extends X；学习者自己声明的类型参数保留原名；
 * Java 自带的方法声明的（如 map 的 R）标成 R#0，学习者没写过它们。
 */
export function typeNames(
  origins: ReadonlyMap<string, string>,
  sources: Iterable<string>,
  code: string,
  message: string,
): { rename: (text: string) => string; own: Map<string, string> } {
  const names = new Map<string, string>();
  const own = new Map<string, string>();
  const texts = [...sources];
  for (const [name, origin] of origins) {
    const captured = / from capture of (.+)$/.exec(origin)?.[1];
    if (captured !== undefined) {
      names.set(name, `capture${/#\d+$/.exec(name)?.[0] ?? '#1'} of ${captured}`);
      continue;
    }
    const letter = name.replace(/#\d+$/, '');
    const [, kind, owner] =
      /declared in (\w+) (?:<.*?>)?(?:\w+\.)*(\w+)(?:[(<]|$)/.exec(origin.replace(/#\d+/g, '')) ??
      [];
    const method = kind === 'method' || kind === 'constructor';
    const declaration = new RegExp(
      method
        ? String.raw`<[^;()]*\b${letter}\b[^;()]*>[^;()]*\b${owner}\s*\(`
        : String.raw`\b(?:class|interface|record)\s+${owner}\s*<`,
    );
    if (texts.some((text) => declaration.test(text))) {
      names.set(name, letter);
      own.set(letter, method ? `方法 ${owner} ` : ` ${owner} `);
    } else names.set(name, name.includes('#') ? name : `${name}#0`);
  }
  if (origins.size === 0) {
    const inferring = /type.variable|inference/.test(message);
    for (const [letter] of message.matchAll(/(?<![\w.$])[A-Z](?![\w$#])/g)) {
      const owner = declaredAt(code, letter);
      if (owner !== undefined) own.set(letter, owner);
      // 推断失败里没有声明过的单个字母，是 Java 自带的方法声明的，还没有定下来
      else if (inferring) names.set(letter, `${letter}#0`);
    }
  }
  // 说明里的通配符可能又提到别的名字，如 ? extends CAP#2
  const replace = (text: string): string =>
    text.replace(/(?<![\w.$])[A-Z]\w*(?:#\d+)?(?![\w$#])/g, (whole) => names.get(whole) ?? whole);
  return { rename: (text) => replace(replace(text)), own };
}

/** 出现了还没推断出来的类型参数，如 Stream<? extends R#0>：学习者没写过它们，只留外面的名字 */
export function withoutVariables(type: string): string {
  return type
    .replace(/^([\w.]+)<(.*)>$/, (whole, outer: string, inner: string) =>
      /(?<![\w.])[A-Z]\w*#\d+/.test(inner) ? outer : whole,
    )
    .replace(/(?<=\b[A-Z]\w*)#\d+/g, '');
}

const COLLECTION = /^\w*(?:List|Set|Collection)\b/;

/** 要传给带通配符的类型，如 Consumer<? super T> 的 accept、List<? extends Number> 的 add */
function intoWildcard(given: string, wildcard: string): string {
  const [, bound, type] = /^\? (super|extends) (?!\?)(.+)$/.exec(wildcard) ?? [];
  if (bound === 'super') {
    const how = /^[A-Z]\w?$/.test(type!)
      ? `先转换成 ${type}：有 Class<${type}> type 时用 type.cast(…)`
      : `先判断类型再转换，如 (${type}) x`;
    return `类型是 ? super ${type}，只能传 ${type}，给的是 ${given}。${how}`;
  }
  if (bound === 'extends') {
    return `类型是 ? extends ${type}，只能从里面取，不能往里放 ${given}：编译器不知道具体是哪一种。要往里放，写成 ? super ${type}，或去掉通配符`;
  }
  return `类型是 ?，编译器不知道具体是哪一种，不能传 ${given}：把 ? 换成具体的类型，或者换成方法的类型参数，如 <T> void f(Class<T> type, Consumer<T> handler)`;
}

/** inferred：比较的是泛型推断出来的类型，不是一个值，不提怎样转换这个值 */
export function mismatch(from: string, to: string, inferred = false): string {
  const [given, wanted] = [from, to].map((type) => withoutVariables(uncapture(short(type)))) as [
    string,
    string,
  ];
  if (/^(?:capture#|CAP#)/.test(to)) return intoWildcard(given, wanted);
  if (!inferred && /^(?:capture#|CAP#)/.test(from)) {
    const upper = /^\? extends (.+)$/.exec(given)?.[1] ?? 'Object';
    return `类型是 ${given} 时，取出来的值只能当作 ${upper} 用，不能当作 ${wanted}：先判断类型再转换，或者把尖括号里的类型写具体`;
  }
  if (given === wanted) {
    return `两个类型都叫 ${given}，却不是同一个：你自己定义的类型和 Java 自带的（或别的包里的）重名了，换一个名字`;
  }
  if (/^<null/.test(from)) {
    return `${wanted} 不能是 null。要表示「没有值」，用 ${BOXED[to] ?? wanted[0]!.toUpperCase() + wanted.slice(1)} 或 Optional`;
  }
  if (from === 'void') return '调用的方法没有返回值（void），不能把它赋给变量、return 或当作参数';
  if (to === 'boolean') {
    return `这里需要 boolean，给的是 ${given}。条件要写出比较，如 a == 1、x != null；一个 = 是赋值`;
  }
  const base = `类型不匹配：这里需要 ${wanted}，给的是 ${given}`;
  if (!inferred) {
    if (given === `Optional<${wanted}>`)
      return `${base}。用 orElse(…) 或 orElseThrow() 取出里面的值`;
    if (given === 'String' && /^(?:int|Integer)$/.test(wanted)) {
      return `${base}。字符串转整数用 Integer.parseInt(…)`;
    }
    if (wanted === 'String' && PRIMITIVE.test(given))
      return `${base}。转成字符串用 String.valueOf(…)`;
    if (given === 'int' && wanted === 'Long') return `${base}。Long 的数字后面要写 L，如 0L`;
  }
  if (/\[\]$/.test(wanted) && /^(?:List|Set)</.test(given)) {
    return `${base}。转成数组用 toArray(${wanted.slice(0, -2)}[]::new)`;
  }
  if (/^Stream\b/.test(wanted) && COLLECTION.test(given)) {
    return `${base}。要的是流：在它后面加上 .stream()`;
  }
  const copied = /^(List|Set)\b/.exec(wanted)?.[1];
  if (copied !== undefined && COLLECTION.test(given) && !new RegExp(`${copied}\\b`).test(given)) {
    return `${base}。它们不能直接互换，用 ${copied}.copyOf(…) 复制一份`;
  }
  const generic = /^(\w+)<.+>$/;
  if (
    generic.exec(given)?.[1] !== undefined &&
    generic.exec(given)?.[1] === generic.exec(wanted)?.[1]
  ) {
    return `${base}。尖括号里的类型要完全一样，子类型也不行`;
  }
  return base;
}
