/**
 * go test 在运行测试之前先做一部分 go vet 检查（go help test 里列出的那几类），查出问题就不运行测试。
 * 这时代码能编译，要和编译错误分开说。
 */

type Explainer = (match: RegExpExecArray, line: string) => string;

const EXPLAIN: readonly [RegExp, Explainer][] = [
  // errorsas
  [
    /^second argument to errors\.As must be a non-nil pointer/,
    (_, line) =>
      /errors\.As\(.*,\s*&/.test(line)
        ? 'errors.As 的第二个参数类型不对：Error 方法写在指针上时，目标变量要声明成指针类型，如 var target *MyError，再传 &target'
        : 'errors.As 的第二个参数少了 &：要传变量的地址，它才能把找到的错误放进去，如 errors.As(err, &target)。少了 & 运行时会 panic',
  ],
  [
    /^second argument to errors\.As should not be \*error/,
    () =>
      '目标变量的类型是 error，什么错误都能装进去，等于没有检查：声明成具体的错误类型，如 var target *MyError',
  ],
  // printf
  [
    /causes recursive (?:call to )?\(.+\)\.(\w+) method(?: call)?/,
    (m) =>
      `${m[1]} 方法里又把自己整个打印了一遍，打印时会再次调用 ${m[1]}，一直递归到栈溢出：改成打印它的字段`,
  ],
  [
    /format %w has arg (.+) of wrong type (\S+)/,
    (m) => `%w 只接受 error，${m[1]} 是 ${m[2]}：不是错误就用 %v`,
  ],
  [
    /format (%\S+) has arg (.+) of wrong type (\S+)/,
    (m) => `${m[1]} 和参数 ${m[2]} 的类型 ${m[3]} 对不上：整数用 %d，字符串用 %s，拿不准就用 %v`,
  ],
  [
    /format \S+ reads arg #(\d+), but call has (\d+)/,
    (m) => `占位符比参数多：要用第 ${m[1]} 个参数，只给了 ${m[2]} 个`,
  ],
  [
    /call needs (\d+) args? but has (\d+)/,
    (m) => `参数比占位符多：格式里只用到 ${m[1]} 个，给了 ${m[2]} 个`,
  ],
  [
    /^(\S+) call has arguments but no formatting directives/,
    () => '格式字符串里没有占位符，后面的参数打印不出来：加上 %v 这样的占位符',
  ],
  [/format %\s*has unknown verb/, () => '要打印百分号本身，写两个：%%'],
  [
    /format (\S+) has unknown verb (\S)/,
    (m) => `没有 %${m[2]} 这个占位符：常用的有 %v、%d、%s、%q、%w。要打印百分号本身写 %%`,
  ],
  [/format (\S+) has unrecognized flag (\S)/, (m) => `${m[1]} 里的 ${m[2]} 用错了，去掉它`],
  [
    /^(\S*?)ln call has possible Printf formatting directive (\S+)/,
    (m) => `${m[1]}ln 不认 ${m[2]} 这种占位符，会原样打印：改用 ${m[1]}f`,
  ],
  [/^(\S+) arg list ends with redundant newline/, (m) => `${m[1]} 自己会换行，去掉末尾的 \\n`],
  [
    /^(\S+) does not support error-wrapping directive %w/,
    () => '%w 只能用在 fmt.Errorf 里，这里用 %v',
  ],
  [/ arg (\S+) is a func value, not called/, (m) => `${m[1]} 是函数，少了括号：写 ${m[1]}()`],
  [
    /^non-constant format string in call to (\S+)/,
    (m) => `格式字符串是变量，里面有 % 就会打印错：写成 ${m[1]}("%s", x)`,
  ],
  // atomic
  [
    /^direct assignment to atomic value/,
    () =>
      'atomic.AddInt64(&x, 1) 已经改好了 x，不用再赋值给它：这次赋值不是原子的，会丢掉别人的修改',
  ],
  // bools
  [/^suspect or: (.+)/, (m) => `${m[1]} 永远成立：多半要写 &&`],
  [/^suspect and: (.+)/, (m) => `${m[1]} 永远不成立：多半要写 ||`],
  [/^redundant (?:or|and): (.+)/, (m) => `${m[1]} 两边一样：有一边写错了，或者多写了`],
  // ifaceassert
  [
    /^impossible type assertion: no type can implement both (\S+) and (\S+)(?: \(conflicting types for (\w+) method\))?/,
    (m) =>
      `这个类型断言不可能成功：${m[1]} 和 ${m[2]} 都有${m[3] === undefined ? '同名的方法' : ` ${m[3]} 方法`}，参数或返回值却不一样`,
  ],
  // nilfunc
  [
    /^comparison of function (\S+) (?:==|!=) nil is always (\w+)/,
    (m) =>
      `${m[1]} 是函数，永远不等于 nil，这个比较总是 ${m[2]}：多半是少了调用的括号，写 ${m[1]}()`,
  ],
  // stringintconv
  [
    /^conversion from (\S+) to string yields a string of one rune/,
    () =>
      'string(整数) 得到的是编号为这个数的字符，如 string(65) 是 "A"：数字转成字符串用 strconv.Itoa',
  ],
  // tests
  [
    /^(\S+) has malformed name: first letter after '(\w+)' must not be lowercase/,
    (m) => `${m[1]} 不会运行：${m[2]} 后面的第一个字母要大写`,
  ],
  [
    /^(\S+) refers to unknown (?:identifier|field or method): (\S+)/,
    (m) => `示例函数名 ${m[1]} 指的是 ${m[2]}，代码里却没有 ${m[2]}`,
  ],
  [/^(\S+) should (?:be niladic|return nothing)/, (m) => `示例函数 ${m[1]} 不能有参数和返回值`],
  // stdversion
  [
    /^(\S+) requires (go\S+) or later \(\w+ is (go\S+)\)/,
    (m) => `${m[1]} 从 ${m[2]} 才有，而 go.mod 里写的是 ${m[3]}：换一种写法`,
  ],
  // slog
  [
    /^call to (\S+) (?:missing a final value|has a missing or misplaced value)|^slog\.\S+ arg /,
    () => 'slog 消息后面的参数要成对：一个名字、一个值，如 slog.Info("保存", "id", id)',
  ],
  // buildtag、directive
  [
    /^(?:\/\/go:|malformed \/\/|\+build)/,
    () => '//go: 开头的注释位置或写法不对：不是故意写的就删掉',
  ],
];

/** 一条 go vet 报告的中文说明；line 是出错的那一行源码。不认识时返回 undefined */
export function explainVet(text: string, line: string): string | undefined {
  for (const [pattern, describe] of EXPLAIN) {
    const match = pattern.exec(text);
    if (match !== null) return describe(match, line);
  }
  return undefined;
}
