import type { LearnerSources } from './judge-tools.ts';
import { explainVet } from './go-vet.ts';
import type { CaseResult } from './reporters/types.ts';

/** 读懂 Go 编译器的错误，写成给学习者看的说明，并指到该改的那个文件。 */

/** 练习所在的位置和源码，用来把 Go 输出里的文件换成学习者能打开的路径。 */
export interface GoSource extends LearnerSources {
  /** go.mod 里的模块路径；判题以 -trimpath 编译，调用栈里的文件写成「模块路径/相对路径」 */
  module: string;
  /** 显示时的前缀，如 workspace/10.4/ */
  display: string;
}

interface Diagnostic {
  file: string;
  line: number;
  /** 第一行是错误，后面是编译器的补充（have、want、other declaration …） */
  text: string;
  /** go vet 的报告：代码能编译，go test 却不肯运行 */
  vet: boolean;
}

const BASIC_TYPE = /^(?:u?int(?:8|16|32|64)?|float(?:32|64)|string|bool|byte|rune|error|any)$/;

/** 去掉包名和前面的 *、&，如 *notes.MemoryStore → MemoryStore */
export function bare(name: string): string {
  return name.replace(/^[*&(]+/, '').replace(/^.*\./, '');
}

const OTHER_DECLARATION = /^(?:\.[\\/])?(\S+\.go):(\d+)(?::\d+)?: other declaration of/m;

const LEXICAL =
  /^(?:syntax error: |invalid character |more than one character in rune|newline in string|(?:string|rune|raw string|comment).* not terminated|empty rune literal)/;

const NO_TRY = 'Go 没有 try / catch：出错时函数返回 error，调用处用 if err != nil 判断';
const NO_FINALLY = 'Go 没有 finally：一定要执行的收尾写成 defer，放在资源打开之后';

/** 语法错误：编译器的原文说的是「遇到了什么」，这里按写错的那一行说「该怎么写」。 */
/** near 看出错的那一行和它前面两行（空行、注释不算），其余只看出错的那一行 */
const SYNTAX: readonly { line?: RegExp; text?: RegExp; near?: RegExp; note: string }[] = [
  {
    line: /^\s*while\b/,
    note: 'Go 没有 while，循环都用 for：条件循环写 for x < 3 { … }，无限循环写 for { … }',
  },
  { line: /\belif\b/, note: 'Go 没有 elif，写 } else if 条件 {' },
  {
    line: /^\s*(?:function|def|fn|fun)\b/,
    note: 'Go 用 func 定义函数：func 名字(参数 类型) 返回类型 { … }',
  },
  {
    line: /^\s*(?:let|const)\s+\w+\s*:?=/,
    text: /unexpected name|unexpected :=/,
    note: '声明局部变量写 x := 1 或 var x = 1；const 后面用 =，不用 :=',
  },
  {
    line: /\bcatch\b|^\s*try\b/,
    note: NO_TRY,
  },
  {
    // try { 会被当成结构体字面量，错误报在花括号里的第一句
    near: /^\s*try\s*\{/,
    text: /composite literal|expected expression/,
    note: NO_TRY,
  },
  {
    line: /^\s*\}?\s*finally\b/,
    note: NO_FINALLY,
  },
  {
    line: /^\s*(?:throw|raise)\b/,
    note: 'Go 没有 throw：让函数返回 error，如 return errors.New("…")，由调用方判断',
  },
  {
    line: /\b(?:await|async)\b/,
    note: 'Go 没有 async / await：函数直接调用就会等它返回，要同时进行才用 go 启动 goroutine',
  },
  {
    line: /^\s*for\b.*\s(?:in|of)\s/,
    note: '遍历写 for i, x := range xs { … }，Go 没有 for … in 和 for … of',
  },
  {
    line: /^\s*for\b.*:=/,
    text: /cannot use .*:=.* as value/,
    note: '遍历时少了 range：for i, x := range xs { … }',
  },
  { line: /[!=]==/, text: /unexpected =/, note: 'Go 没有 ===、!==，写 ==、!=' },
  { line: /^\s*for\s*\(/, note: 'for 后面的条件不加圆括号：for i := 0; i < 3; i++ { … }' },
  { line: /=>/, note: 'Go 没有箭头函数，写 func(x int) int { return x }' },
  { text: /U\+003F/, note: 'Go 没有三元运算符 ? :，用 if / else 写' },
  { text: /^invalid character U\+(?:FF|30|20)/, note: '这里有中文标点或全角符号，换成英文的' },
  { text: /unexpected (?:keyword )?else/, note: 'else 要和上一个 } 写在同一行：} else {' },
  {
    text: /unexpected (?:semicolon or )?newline(?: before \{|, expected \{ after)/,
    note: '左花括号 { 要和 func、if、for 写在同一行，放在末尾，不能换到下一行',
  },
  {
    text: /unexpected newline in .*possibly missing comma/,
    note: '一行写一项时，最后一项后面也要有逗号',
  },
  {
    text: /cannot use .*:=.* as value/,
    note: 'if 里先赋值再判断，中间用分号隔开：if x, err := f(); err != nil {',
  },
  { text: /unexpected (?:\+\+|--)/, note: 'i++ 单独成一行，不能放进表达式，也没有 ++i 的写法' },
  { text: /unexpected :=, expected =/, note: 'var 和 const 后面用 =，不用 :=' },
  {
    text: /unexpected : after top level declaration/,
    note: '返回类型直接写在参数后面，不加冒号：func f(x int) int {',
  },
  {
    line: /:=/,
    text: /non-declaration statement outside function body/,
    note: '函数外面不能用 :=，写 var x = 1',
  },
  {
    line: /^\s*\}\s*$/,
    text: /non-declaration statement outside function body/,
    note: '这个 } 多了：前面的函数已经结束',
  },
  {
    text: /non-declaration statement outside function body/,
    note: '函数外面只能写 import、var、const、type、func。这一行本来在函数里的话，是前面多了一个 }',
  },
  {
    text: /more than one character in rune literal|empty rune literal/,
    note: "字符串用双引号；单引号里只能放一个字符，如 'a'",
  },
  {
    text: /newline in string|not terminated/,
    note: '字符串或注释没有结束：少了右边的引号，或者 */',
  },
  { text: /unexpected EOF/, note: '文件到结尾了还缺少右花括号 }' },
];

type Explainer = (match: RegExpExecArray, lines: string[]) => string;

/** 编译器补充的 have、want 两行，如 have (int, error) */
function haveWant(lines: string[]): string {
  const find = (word: string) =>
    lines.find((line) => line.startsWith(`${word} `))?.slice(word.length + 1);
  const have = find('have');
  const want = find('want');
  if (have === undefined || want === undefined) return '';
  return `。${have === '()' ? '现在不带值' : `现在是 ${have}`}，${want === '()' ? '应当不带值' : `需要 ${want}`}`;
}

const EXPLAIN: readonly [RegExp, Explainer][] = [
  [
    /^declared and not used: (.+)$|^(.+) declared and not used$/,
    (m) => `变量 ${m[1] ?? m[2]} 声明了但没有用到。Go 不允许留着没用的局部变量：用上它，或者删掉`,
  ],
  [
    /^("[^"]+") imported (?:as \S+ )?and not used$/,
    (m) => `导入了 ${m[1]} 但没有用到：删掉这行 import，或者用上它`,
  ],
  [/^missing return$/, () => '函数声明了返回值，但有的分支走到结尾也没有 return'],
  [
    /^cannot use .+ value in .+: \*?(\S+) does not implement (\S+) \(method (\w+) has pointer receiver\)$/,
    (m) => {
      const type = bare(m[1]!);
      return `${type} 的方法 ${m[3]} 定义在指针上（func (x *${type}) ${m[3]}…），所以只有 *${type} 才能当作 ${m[2]} 用，${type} 值不行。让函数返回 *${type}（return &${type}{…}），或者传 &变量`;
    },
  ],
  [
    /^cannot use .+ value in .+: (\*?\S+) does not implement (\S+) \(missing method (\w+)\)$/,
    (m, lines) => {
      const near = /^have (\w+)\(/.exec(lines.find((line) => line.startsWith('have ')) ?? '')?.[1];
      if (m[2] === 'error')
        return `这里需要 error，给的是 ${m[1]}：用 errors.New 或 fmt.Errorf 创建错误`;
      if (BASIC_TYPE.test(m[1]!)) return `类型不匹配：这里需要 ${m[2]}，给的是 ${m[1]}`;
      return near === undefined
        ? `${m[1]} 还没有实现 ${m[2]}：缺少方法 ${m[3]}`
        : `${m[1]} 还没有实现 ${m[2]}：缺少方法 ${m[3]}，但有 ${near}。Go 区分大小写`;
    },
  ],
  [
    /^cannot use .+ value in .+: (\*?\S+) does not implement (\S+) \(wrong type for method (\w+)\)$/,
    (m, lines) => `${m[1]} 有方法 ${m[3]}，但参数或返回值和 ${m[2]} 要求的不一样${haveWant(lines)}`,
  ],
  [
    /^cannot use nil as (.+?) value in /,
    (m) => {
      const zero = /^(?:string|bool)$/.test(m[1]!)
        ? { string: '""', bool: 'false' }[m[1]!]
        : BASIC_TYPE.test(m[1]!)
          ? '0'
          : `${m[1]}{}`;
      return `${m[1]} 不能是 nil：只有指针、切片、map、channel、函数和接口才能是 nil。没有值时用零值 ${zero}`;
    },
  ],
  [
    /^cannot use .+ as (\S+) value in .+ \((?:overflows|truncated)\)$/,
    (m) => `这个数放不进 ${m[1]}：超出了范围，或带有小数`,
  ],
  [
    /^cannot use (.+?) \((?:variable|value|constant).* of (?:struct |interface |\w+ )?type (\S+?)\) as (\S+) value in ([^:]+)$/,
    (m) => {
      if (m[3] === `*${m[2]}`) return `类型不匹配：这里需要指针 ${m[3]}，给的是值，写 &${m[1]}`;
      if (m[2] === `*${m[3]}`)
        return `类型不匹配：这里需要值 ${m[3]}，给的是指针，写 *${m[1]} 取出它指向的值`;
      return `类型不匹配：这里需要 ${m[3]}，给的 ${m[1]} 是 ${m[2]}`;
    },
  ],
  [
    /^cannot use (.+?) \((.*?)\) as (.+?) value in ([^:]+?)(?:: (.*))?$/,
    (m) => `类型不匹配：这里需要 ${m[3]}，给的是 ${m[1]}（${m[2]}）`,
  ],
  [
    /^append\(.*\) \(value of type .+\) is not used$/,
    () => 'append 不改动原来的切片，它返回新的切片，要赋值回去：xs = append(xs, x)',
  ],
  [/^(.+ == .+) \(.*\) is not used$/, (m) => `${m[1]} 是比较，结果没有用到。要赋值就写一个 =`],
  [
    /^(.+) \(.+\) is not used$/,
    (m) => `算出了 ${m[1]}，但没有用它的结果：赋给变量、传给函数，或者删掉`,
  ],
  [
    /^unknown field (\w+) in struct literal of type (.+?)(?:, but does have (?:unexported )?(?:field )?(\w+))?$/,
    (m) =>
      m[3] !== undefined
        ? `${m[2]} 没有字段 ${m[1]}，但有 ${m[3]}：Go 区分大小写`
        : /^"/.test(m[2]!)
          ? `${m[2]} 没有字段 ${m[1]}，或者它是小写开头、别的包用不到`
          : `${m[2]} 没有字段 ${m[1]}：名字拼错了，或者结构体里还没有写`,
  ],
  [
    /^invalid operation: .*\(mismatched types (.+) and (.+)\)$/,
    (m) => {
      const string = [m[1], m[2]].some((type) => /string$/.test(type!));
      return string
        ? `字符串不能直接和 ${/string$/.test(m[1]!) ? m[2] : m[1]} 相加或比较：用 strconv.Itoa、fmt.Sprintf 或 fmt.Sprint 转成字符串`
        : `类型不匹配：运算符两边分别是 ${m[1]} 和 ${m[2]}，Go 不会自动转换，要显式写转换，如 float64(x)`;
    },
  ],
  [
    /^undefined: ((?:\w+\.)?(\w+))(?: \(but have (.+)\))?$/,
    (m) => {
      if (m[3] !== undefined)
        return `没有找到 ${m[1]}，但有 ${m[3]}：Go 区分大小写，别的包只能用大写开头的名字`;
      if (/\.[a-z]/.test(m[1]!))
        return `没有找到 ${m[1]}：名字拼错了，或者要大写开头。别的包只能用大写开头的名字`;
      return m[1] === m[2]
        ? `没有找到 ${m[1]}：名字拼错了、还没有写，或者忘了导入对应的包`
        : `没有找到 ${m[1]}：名字拼错了，或者包里还没有写`;
    },
  ],
  [
    /^(.+)\.(\w+) undefined \(type \*(\S+) is pointer to interface, not interface\)$/,
    (m) => `${m[1]} 是指向接口的指针。接口不用再取指针，类型直接写 ${m[3]}`,
  ],
  [
    /^(.+)\.(\w+) undefined \(type (\S+) has no field or method \w+, but does have (?:unexported )?(?:field |method )?(\w+)\)$/,
    (m) => `${m[3]} 没有 ${m[2]}，但有 ${m[4]}：Go 区分大小写`,
  ],
  [
    /^(.+)\.(\w+) undefined \(type (\S+) has no field or method .*\)$/,
    (m) => `${m[3]} 没有 ${m[2]} 这个字段或方法：名字拼错了，或者还没有写`,
  ],
  [/^(.+)\.(\w+) undefined \((.*)\)$/, (m) => `${m[1]} 上没有 ${m[2]} 这个字段或方法`],
  [
    /^assignment mismatch: (\d+) variables? but (.+) returns? (\d+) values?$/,
    (m) =>
      `${m[2]} 返回 ${m[3]} 个值，这里写了 ${m[1]} 个变量来接${Number(m[1]) < Number(m[3]) ? '。不用的值也要接，写成 _' : ''}`,
  ],
  [/^assignment mismatch: /, () => '= 两边的个数不一样'],
  [
    /^not enough arguments in call to (.+)$/,
    (m, lines) => `调用 ${m[1]} 时少给了参数${haveWant(lines)}`,
  ],
  [
    /^too many arguments in call to (.+)$/,
    (m, lines) => `调用 ${m[1]} 时多给了参数${haveWant(lines)}`,
  ],
  [
    /^not enough return values/,
    (_, lines) => `return 后面的值比函数声明的返回值少${haveWant(lines)}`,
  ],
  [
    /^too many return values/,
    (_, lines) => `return 后面的值比函数声明的返回值多${haveWant(lines)}`,
  ],
  [/^(.+) \(no value\) used as value/, (m) => `${m[1]} 没有返回值，不能赋给变量或放进表达式`],
  [/^multiple-value (.+) in single-value context/, (m) => `${m[1]} 返回多个值，先用变量分别接住`],
  [/^no new variables on left side of :=/, () => '左边的变量都已经声明过：再次赋值用 =，不用 :='],
  [
    /^(\S+) redeclared in this block/,
    (m, lines) => {
      if (BASIC_TYPE.test(m[1]!)) return 'Go 先写名字再写类型：var x int、func f(x int)';
      const other = OTHER_DECLARATION.exec(lines.join('\n'));
      const where = other === null ? '' : `，${other[1]} 第 ${other[2]} 行已经有一个`;
      return `${m[1]} 重复声明了${where}：换一个名字，或者删掉一处`;
    },
  ],
  [/^method (\S+) already declared at/, (m) => `方法 ${m[1]} 写了两次，删掉一个`],
  [/^field and method with the same name (\w+)/, (m) => `字段和方法都叫 ${m[1]}，换掉一个名字`],
  [
    /^cannot assign to struct field .* in map/,
    () => 'map 里的结构体不能直接改字段：先取出来，改完再放回去',
  ],
  [
    /^cannot assign to (\S+\[.+\]) \(neither addressable/,
    (m) => `${m[1]} 不能赋值：字符串不能改动，先转成 []byte 或 []rune，改完再转回来`,
  ],
  [
    /^cannot call pointer method (\w+) on (\S+)/,
    (m) =>
      `${m[1]} 定义在 *${bare(m[2]!)} 上，而这里的值取不到地址（如 map 里的元素）：先赋给变量，或在 map 里存指针`,
  ],
  [
    /^non-boolean condition in (\w+) statement/,
    (m) =>
      `${m[1]} 的条件要是 bool。Go 不会把 0、""、nil 当作 false，要写出比较，如 err != nil、x != 0`,
  ],
  [
    /^invalid operation: operator ! not defined on (.+?) \(.* type (.+)\)/,
    (m) => `! 只能用在 bool 上，${m[1]} 是 ${m[2]}：写出比较，如 x == 0、x == nil`,
  ],
  [
    /^invalid operation: .+ \((?:slice|map|func) can only be compared to nil\)/,
    () => '切片、map、函数不能用 == 比较：切片用 slices.Equal，map 用 maps.Equal',
  ],
  [
    /^invalid operation: .+ \(struct containing (.+) cannot be compared\)/,
    (m) => `这个结构体里有 ${m[1]}，不能用 == 比较：逐个字段比较`,
  ],
  [
    /^invalid map key type (.+)/,
    (m) => `${m[1]} 不能作为 map 的键：键要能用 == 比较，切片、map、函数不行`,
  ],
  [
    /^invalid operation: (\S+) \(.+\) is not an interface/,
    (m) => `${m[1]} 不是接口类型，不能用 x.(T) 断言；要转换类型写 T(x)`,
  ],
  [
    /^(?:invalid operation: )?cannot index (\S+) \(variable of type \*(.+)\)/,
    (m) => `${m[1]} 是指针，先取出它指向的值：(*${m[1]})[i]`,
  ],
  [
    /^(?:invalid operation: )?cannot call (?:non-function )?(\S+)/,
    (m) => `${m[1]} 不是函数，不能调用`,
  ],
  [
    /^(?:first argument to append must be a slice|invalid append)/,
    () => 'append 的第一个参数要是切片',
  ],
  [
    /^range over (.+?) \(.*\) permits only one iteration variable/,
    (m) =>
      /^maps\.(?:Keys|Values)\(/.test(m[1]!)
        ? `${m[1]} 每次只给一个值：写 for x := range ${m[1]}。键和值都要就直接遍历 map：for k, v := range m`
        : `${m[1]} 每次只给一个值，没有下标：写 for x := range ${m[1]}`,
  ],
  [
    /^(.+?) \(.*\) is not constant$/,
    (m) => `const 只能是写代码时就定下来的数字、字符串和布尔值，${m[1]} 不行：改用 var`,
  ],
  [
    /^select case must be /,
    () =>
      'select 的 case 后面只能是 channel 的发送或接收：发送写 case out <- x:，接收写 case x := <-in:。看看是不是漏了 <-',
  ],
  [/^misplaced compiler directive/, () => '//go: 开头的注释位置不对：不是故意写的就删掉'],
  [
    /^invalid operation: cannot close non-channel (\S+)/,
    (m) => `close 只能关闭 channel，${m[1]} 不是`,
  ],
  [
    /^invalid operation: cannot close receive-only channel/,
    () => '这个 channel 只能接收（<-chan），不能由接收方关闭',
  ],
  [
    /^cannot range over (\S+)/,
    (m) => `${m[1]} 不能用 range 遍历：只能遍历切片、数组、map、字符串、channel 和整数`,
  ],
  [
    /^invalid argument: index (\S+) out of bounds/,
    (m) => `下标 ${m[1]} 超出了数组的长度，下标从 0 开始`,
  ],
  [
    /^cannot convert (.+?) \((.*)\) to type (.+)$/,
    (m) =>
      /string/.test(m[2]!)
        ? `字符串不能用 ${m[3]}(…) 转换：转整数用 strconv.Atoi，转小数用 strconv.ParseFloat`
        : `${m[1]} 不能转换成 ${m[3]}`,
  ],
  [
    /^in call to (\S+), cannot infer (\w+)/,
    (m) => `推断不出类型参数 ${m[2]}：调用时写出来，如 ${m[1]}[int](…)`,
  ],
  [
    /^cannot use generic (?:type|function) (\S+?)\[.*without instantiation/,
    (m) => `${m[1]} 是泛型，用的时候要写出类型参数，如 ${m[1]}[int]`,
  ],
  [/^(\S+) does not satisfy (.+?) \(/, (m) => `${m[1]} 不满足类型参数的约束 ${m[2]}`],
  [/^use of untyped nil in/, () => '只写 nil 推断不出类型：写 var x 类型，它的零值就是 nil'],
  [/^(\S+) (?:\(.+\) )?is not a type$/, (m) => `${m[1]} 不是类型`],
  [
    /^(\S+) \(type\) is not an expression$/,
    (m) => `${m[1]} 是类型，不是值：创建值写 ${m[1]}{}，取指针写 &${m[1]}{}`,
  ],
  [
    /^expression in (defer|go) must be function call/,
    (m) => `${m[1]} 后面要是一次调用，别忘了最后的括号：${m[1]} f()、${m[1]} func() { … }()`,
  ],
  [
    /^invalid operation: cannot send to receive-only channel/,
    () => '这个 channel 只能接收（<-chan），不能往里发送',
  ],
  [
    /^invalid operation: cannot receive from send-only channel/,
    () => '这个 channel 只能发送（chan<-），不能从里面接收',
  ],
  [
    /^invalid operation: cannot take address of/,
    () => '常量和函数的返回值取不到地址：先赋给变量，再对变量取 &',
  ],
  [
    /^invalid argument: cannot make (\S+?)[;:] /,
    (m) => `make 只能创建切片、map 和 channel，${bare(m[1]!)} 写成 ${bare(m[1]!)}{}`,
  ],
  [/^label (\S+) defined and not used/, (m) => `标签 ${m[1]} 没有用到，删掉它`],
  [/^(break|continue) is not in a loop/, (m) => `${m[1]} 要写在循环里`],
  [/^duplicate case (\S+)/, (m) => `case ${m[1]} 写了两次`],
  [
    /^invalid recursive type:? ?(\S*)/,
    () => '类型里直接包含了自己，大小无限：改成指针，如 next *Node',
  ],
  [/^initialization cycle/, () => '几个包级变量初始化时互相依赖，形成了循环'],
  [
    /^package (\S+) is not in std/,
    (m) => `标准库里没有 ${m[1]} 这个包：检查 import 的路径有没有拼错`,
  ],
  [
    /^no required module provides package ([^\s;]+)/,
    (m) => `go.mod 里没有 ${m[1]} 所在的模块：这节课用不到它就删掉 import`,
  ],
  [/^import cycle not allowed/, () => '两个包互相导入了对方，Go 不允许循环导入'],
  [
    /^use of internal package (\S+) not allowed/,
    (m) => `${m[1]} 在 internal 目录里，只有它上一级目录里的包能导入`,
  ],
  [
    /^import "(\S+)" is a program, not an importable package/,
    (m) => `${m[1]} 是 package main，不能被导入：要共用的代码放进别的包`,
  ],
];

const NO_THROW = '让函数返回 error，如 return errors.New("…")，由调用方判断';
const RECEIVER = '方法里用接收者的名字，如 func (s *Store) Get() 里写 s.notes';

/** 其他语言里有、Go 里没有的名字 */
const OTHER_LANGUAGE: Record<string, string> = {
  throw: `Go 没有 throw：${NO_THROW}`,
  raise: `Go 没有 raise：${NO_THROW}`,
  null: 'Go 里的空值写 nil，没有 null',
  None: 'Go 里的空值写 nil，没有 None',
  undefined: 'Go 里的空值写 nil，没有 undefined',
  try: NO_TRY,
  catch: NO_TRY,
  finally: NO_FINALLY,
  console: 'Go 打印用 fmt.Println(…)',
  this: `Go 没有 this：${RECEIVER}`,
  self: `Go 没有 self：${RECEIVER}`,
};

function explain(item: Diagnostic, source: GoSource): string | undefined {
  const [text = '', ...rest] = item.text.split('\n');
  const line = source.files.get(item.file)?.split('\n')[item.line - 1] ?? '';
  if (item.vet) return explainVet(item.text, line);
  if (LEXICAL.test(text)) {
    const near = (source.files.get(item.file)?.split('\n').slice(0, item.line) ?? [])
      .filter((row) => !/^\s*(?:\/\/.*)?$/.test(row))
      .slice(-3);
    return (
      SYNTAX.find(
        (rule) =>
          (rule.line?.test(line) ?? true) &&
          (rule.text?.test(text) ?? true) &&
          (rule.near === undefined || near.some((row) => rule.near!.test(row))),
      )?.note ?? '语法错误：看看这一行和上一行有没有少括号、花括号，或多写了符号'
    );
  }
  const missing = /^undefined: (\w+)$/.exec(text)?.[1];
  if (missing !== undefined) {
    if (Object.hasOwn(OTHER_LANGUAGE, missing)) return OTHER_LANGUAGE[missing];
    const before = new RegExp(String.raw`([\w\]\[]+)\s+${missing}\b`).exec(line)?.[1];
    if (before !== undefined && BASIC_TYPE.test(before.replace(/^\[\d*\]/, ''))) {
      return `Go 先写名字再写类型：${missing} ${before}`;
    }
    if (new RegExp(String.raw`^\s*${missing}\s*=[^=]`).test(line)) {
      return `${missing} 还没有声明：第一次赋值写 ${missing} := …`;
    }
    if (new RegExp(String.raw`(?<![\w.])${missing}\.`).test(line)) {
      return `没有找到 ${missing}：忘了 import 这个包，或者变量名写错了`;
    }
  }
  const imported = /^package (\S+) is not in std/.exec(text)?.[1];
  if (imported?.split('/')[0] === source.module.split('/')[0]) {
    return `没有 ${imported} 这个包：自己模块里的包以 go.mod 的 module（${source.module}）开头，后面接目录`;
  }
  for (const [pattern, describe] of EXPLAIN) {
    const match = pattern.exec(text);
    if (match !== null) return describe(match, rest);
  }
  return undefined;
}

/** 临时目录是符号链接时，go 命令写出的路径会带上一串 ../，换成练习里的相对路径 */
function relativeTo(source: GoSource, file: string): string {
  if (source.files.has(file)) return file;
  const known = [...source.files.keys()].filter((name) => file.endsWith(`/${name}`));
  return known.sort((a, b) => b.length - a.length)[0] ?? file;
}

/** 重名报在没改过的文件里时，换成学习者写的那一处：要改的是它 */
function blameChanged(item: Diagnostic, source: GoSource): void {
  const other = OTHER_DECLARATION.exec(item.text);
  if (other === null || !source.untouched.has(item.file)) return;
  const file = relativeTo(source, other[1]!.replaceAll('\\', '/'));
  if (source.untouched.has(file) || !source.files.has(file)) return;
  item.text = item.text.replace(
    OTHER_DECLARATION,
    `./${item.file}:${item.line}: other declaration of`,
  );
  item.file = file;
  item.line = Number(other[2]);
}

/** 从编译输出里取出「文件:行:列: 说明」，缩进的行接在上一条后面，重复的只留一条。 */
function parseDiagnostics(output: string, source: GoSource): Diagnostic[] {
  const found: Diagnostic[] = [];
  // 编译的输出以「# 包名」开头，go vet 的再多一行「# [包名]」
  let vetting = false;
  for (const line of output.split(/\r?\n/)) {
    if (line.startsWith('# ')) vetting = line.startsWith('# [');
    const match = /^(?:vet: )?(?:\.[\\/])?([^\s:][^:]*\.go):(\d+)(?::\d+)?: (.*)$/.exec(line);
    if (match !== null) {
      found.push({
        file: relativeTo(source, match[1]!.replaceAll('\\', '/')),
        line: Number(match[2]),
        text: match[3]!,
        // 类型检查不过时 go vet 也会转述编译错误，前面带 vet:
        vet: vetting && !line.startsWith('vet: '),
      });
    } else if (/^\s+\S/.test(line) && found.length > 0) {
      found.at(-1)!.text += `\n${line.trim()}`;
    }
  }
  for (const item of found) blameChanged(item, source);
  const seen = new Set<string>();
  const broken = new Set<string>();
  return found.filter((item) => {
    const key = JSON.stringify(item);
    if (seen.has(key)) return false;
    seen.add(key);
    // 有语法错误时，编译器从那一行往后都可能读错，同一个文件只留第一条
    if (!LEXICAL.test(item.text)) return true;
    if (broken.has(item.file)) return false;
    broken.add(item.file);
    return true;
  });
}

const isTest = (file: string) => file.endsWith('_test.go');

/** 名字在练习的哪一行声明。没有改过的文件不算：学习者要改的不是它 */
export function findDeclaration(source: GoSource, pattern: RegExp): string | undefined {
  for (const [file, text] of source.files) {
    if (source.untouched.has(file)) continue;
    const index = text.split('\n').findIndex((line) => pattern.test(line));
    if (index !== -1) return `${source.display}${file} 第 ${index + 1} 行`;
  }
  return undefined;
}

/** 错误报在判题代码或没改过的文件里时，从错误里提到的函数和类型找到学习者该看的那一行 */
function findCause(text: string, source: GoSource): string | undefined {
  const [head = ''] = text.split('\n');
  const word = (name: string) => bare(name).replace(/\W.*$/, '');
  const pointer = /: (\S+) does not implement .+ has pointer receiver/.exec(head)?.[1];
  if (pointer !== undefined) {
    // 返回了值而不是指针的那个函数
    const made = findDeclaration(
      source,
      new RegExp(String.raw`^func \w+\([^)]*\)\s*\(?\s*${word(pointer)}\b`),
    );
    if (made !== undefined) return made;
  }
  const names = [
    /does have (?:unexported )?(?:field |method )?(\w+)\)?$/,
    /^cannot use ([\w.]+)\(/,
    /(?:arguments in call|value in argument) to ([^\s:]+)/,
    /but ([\w.]+)\S* returns? /,
    /^([\w.]+)\(.*\) \(no value\) used as value/,
    /type (\S+) has no field or method/,
    /in struct literal of type ([\w.]+)/,
    /: (\S+) does not implement /,
    /^cannot use .+ of (?:struct |interface )?type (\S+?)\) as /,
  ].flatMap((pattern) => {
    const name = pattern.exec(head)?.[1];
    return name === undefined || word(name) === '' ? [] : [word(name)];
  });
  for (const name of names) {
    const found = findDeclaration(
      source,
      new RegExp(String.raw`^(?:func (?:\([^)]*\) ?)?${name}[[(]|type ${name}\b|var ${name}\b)`),
    );
    if (found !== undefined) return found;
  }
  return undefined;
}

/** 没有用到的变量和 import：别处写错时常常跟着出现，改好那一处就没有了 */
const UNUSED =
  /^declared and not used: |\bdeclared and not used$|^"[^"]+" imported (?:as \S+ )?and not used$/;

/** 编译器按位置列错误，没有用到的往往在前面。排到最后，免得照着它先把变量删掉 */
function unusedLast(items: readonly Diagnostic[]): Diagnostic[] {
  const unused = (item: Diagnostic) => !item.vet && UNUSED.test(item.text);
  return [...items.filter((item) => !unused(item)), ...items.filter(unused)];
}

/** 变量没有用到，而同一个函数里还有别的错误：返回那处错误 */
function causeOfUnused(
  item: Diagnostic,
  all: readonly Diagnostic[],
  source: GoSource,
): Diagnostic | undefined {
  if (!UNUSED.test(item.text) || /imported/.test(item.text)) return undefined;
  const rows = source.files.get(item.file)?.split('\n') ?? [];
  const functionAt = (line: number) =>
    rows.slice(0, line).findLastIndex((row) => /^func\b/.test(row));
  return all.find(
    (other) =>
      other.file === item.file &&
      !UNUSED.test(other.text) &&
      functionAt(other.line) === functionAt(item.line),
  );
}

type Failure = Pick<CaseResult, 'message' | 'expected' | 'actual' | 'stack'>;

const MAX_DIAGNOSTICS = 5;

/** 错误报在练习代码里，但和它重名的是判题代码 */
function clashesWithTest(item: Diagnostic, source: GoSource): boolean {
  return source.ownTests !== true && isTest(OTHER_DECLARATION.exec(item.text)?.[1] ?? '');
}

/** 学习者起的名字和判题代码的名字相同。这时其他错误都是它连带出来的，不显示 */
function describeClash(all: readonly Diagnostic[], source: GoSource): Failure | undefined {
  const places = all.flatMap((item) => {
    const name =
      /^(\S+) (?:redeclared in this block|already declared through import of package)/.exec(
        item.text,
      )?.[1];
    const other = OTHER_DECLARATION.exec(item.text);
    if (name === undefined || other === null) return [];
    const sides = [
      { file: item.file, line: item.line },
      { file: other[1]!.replaceAll('\\', '/'), line: Number(other[2]) },
    ];
    const mine = sides.find((side) => !isTest(side.file));
    if (mine === undefined || !sides.some((side) => isTest(side.file))) return [];
    return [`${source.display}${mine.file} 第 ${mine.line} 行：${name} 这个名字判题代码也在用`];
  });
  if (places.length === 0) return undefined;
  return {
    message: '你起的名字和判题代码里的重复了，判题没法编译。你的写法没有错，换一个名字就能判',
    expected: '自己加的函数、类型和变量不和判题代码重名',
    actual: [...new Set(places)].join('\n'),
  };
}

/** 编译没通过时的说明；看不出是代码的问题时返回 undefined。 */
export function describeCompileFailure(output: string, source: GoSource): Failure | undefined {
  const found = parseDiagnostics(output, source);
  const compiling = found.filter((item) => !item.vet);
  const vetOnly = compiling.length === 0 && found.length > 0;
  const all = unusedLast(vetOnly ? found : compiling);
  const judging = (file: string) => source.ownTests !== true && isTest(file);
  const own = all.filter((item) => !judging(item.file) && !clashesWithTest(item, source));
  const stack = output.trim();
  const format = (item: Diagnostic): string => {
    const raw = item.text.replaceAll('\n', ' ');
    const first = causeOfUnused(item, all, source);
    const note =
      first === undefined
        ? explain(item, source)
        : `变量没有用到，多半是第 ${first.line} 行的错误引起的：先改那一处，再看这条还在不在`;
    const here = `${source.display}${item.file} 第 ${item.line} 行`;
    const indirect = judging(item.file) || source.untouched.has(item.file);
    const cause = indirect ? findCause(item.text, source) : undefined;
    // 判题代码不在学习者的目录里，写出位置也打不开
    const where = cause ?? (judging(item.file) ? undefined : here);
    const head = [where, note ?? raw].filter((part) => part !== undefined).join('：');
    return [
      head,
      ...(indirect && !judging(item.file)
        ? [
            `  ${cause === undefined ? '' : `报错的位置是 ${here}，`}这个文件和起始代码一样，不用改它`,
          ]
        : []),
      ...(note === undefined ? [] : [`  ${item.vet ? 'go vet ' : '编译器'}原文：${raw}`]),
    ].join('\n');
  };

  if (vetOnly) {
    return {
      message: `代码能编译，但 go vet 查出 ${all.length} 处多半会出错的写法。go test 先做这项检查，不通过就不运行测试，判题也一样`,
      expected: 'go vet 没有报告（在练习目录运行 go vet ./...）',
      actual: list(all, format),
      stack,
    };
  }
  if (own.length > 0) {
    const changed = own.filter((item) => !source.untouched.has(item.file));
    const rest = own.filter((item) => source.untouched.has(item.file));
    return {
      message:
        changed.length > 0
          ? `编译没通过：你的代码有 ${changed.length} 处错误，先从第一处改起`
          : '编译没通过：报错的文件你没有改过，原因在它用到的你写的代码里',
      expected: '代码能通过编译（在练习目录运行 go build ./...）',
      actual:
        changed.length === 0 || rest.length === 0
          ? list(own, format)
          : `${list(changed, format)}\n没改过的文件里还有 ${rest.length} 处，是上面的错误连带出来的，改完再看`,
      stack,
    };
  }
  if (all.length > 0) {
    const clash = describeClash(all, source);
    if (clash !== undefined) return { ...clash, stack };
    return {
      message:
        '编译没通过：你的代码自己能编译，但判题要用到的名字或类型和它对不上。按课文「练习」里的名字、参数和返回值来写',
      expected: '判题用到的函数、类型、方法都存在，参数和返回值的类型与要求一致',
      actual: list(all, format),
      stack,
    };
  }
  const packages = /^found packages (\S+) \(([^)]+)\) and (\S+) \(([^)]+)\)/m.exec(output);
  if (packages !== null) {
    return {
      message: '编译没通过：同一个目录里的文件写了不同的包名',
      expected: '同一个目录里的 .go 文件，第一行的 package 名都一样，并和起始代码的包名相同',
      actual: `${packages[2]} 是 package ${packages[1]}，${packages[4]} 是 package ${packages[3]}`,
      stack,
    };
  }
  const mod = /errors parsing (?:\S*[\\/])?go\.mod:\n([\s\S]*)$/.exec(output);
  if (mod !== null) {
    return {
      message: '编译没通过：go.mod 写错了，Go 读不懂它',
      expected: 'go.mod 和起始代码一样能被解析',
      actual: mod[1]!.trim().split('\n').slice(0, 3).join('\n'),
      stack,
    };
  }
  return undefined;
}

function list(items: Diagnostic[], format: (item: Diagnostic) => string): string {
  // 判题里同一个名字用了几次，就有几条相同的错误，只显示一次
  const lines = [...new Set(items.map(format))];
  const rest = lines.length - MAX_DIAGNOSTICS;
  if (rest > 0) lines.splice(MAX_DIAGNOSTICS, rest, `……还有 ${rest} 处，改完前面的再看`);
  return lines.join('\n');
}

/**
 * go vet -copylocks 的结果：锁跟着值被复制，每个副本锁的是自己的那一把，等于没有锁。
 * 返回练习代码里的位置和说明。
 */
export function describeCopiedLocks(output: string, source: GoSource): string[] {
  return parseDiagnostics(output, source).flatMap((item) => {
    if (isTest(item.file)) return [];
    const where = `${source.display}${item.file} 第 ${item.line} 行`;
    const receiver = /^(\S+) passes lock by value: (\S+) contains/.exec(item.text);
    if (receiver !== null) {
      const type = bare(receiver[2]!);
      if (type === 'WaitGroup') {
        return [
          `${where}：${receiver[1]} 收到的是 WaitGroup 的副本，它的 Done 不会让外面的 Wait 放行，要写成 *sync.WaitGroup`,
        ];
      }
      return [
        `${where}：${receiver[1]} 收到的是 ${type} 的副本，里面的锁也是副本，要写成 *${type}`,
      ];
    }
    return /(?:copies lock value|passes lock by value|returns copies lock)/.test(item.text)
      ? [`${where}：这里把带锁的值复制了一份，改用指针（${item.text}）`]
      : [];
  });
}
