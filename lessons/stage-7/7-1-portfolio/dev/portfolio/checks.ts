import { createHash } from 'node:crypto';
import { existsSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, join, normalize } from 'node:path';
import type { CleanCopy } from './clean-copy.ts';
import { codeLines, courseFiles, lessonDirs, type CourseFile } from './course-files.ts';
import { chosenNames, decisionOptions } from './decision.ts';
import type { Claim, Portfolio } from './manifest.ts';
import { fail, isMeaningful } from './report.ts';
import { runCommand, tail, type RunResult } from './run.ts';
import { shellOf } from './shells.ts';

const LEAST_CLAIMS = 3;
const LEAST_NEW_LINES = 5;
/** 弄坏代码后，同一条命令超时过一次，再换一种弄坏的办法时只等这么久 */
const AGAIN_LIMIT_MS = 3_000;

export class PortfolioChecker {
  readonly #copy: CleanCopy;
  readonly #portfolio: () => Portfolio;
  readonly #runs = new Map<string, Promise<RunResult>>();
  /** 弄坏代码后超时过的命令 */
  readonly #slow = new Set<string>();

  constructor(copy: CleanCopy, portfolio: () => Portfolio) {
    this.#copy = copy;
    this.#portfolio = portfolio;
  }

  #has(file: string): boolean {
    return this.#copy.files.includes(normalize(file).replaceAll('\\', '/'));
  }

  #read(file: string): string {
    return readFileSync(join(this.#copy.dir, file), 'utf8').replaceAll('\r\n', '\n');
  }

  #readme(): string {
    if (!this.#has('README.md')) fail('仓库里没有 README.md', '根目录有一页项目说明', '文件不存在');
    return this.#read('README.md');
  }

  #claims(): Claim[] {
    const { claims } = this.#portfolio();
    if (claims.length < LEAST_CLAIMS) {
      fail('主张太少，撑不起一次追问', `至少 ${LEAST_CLAIMS} 条`, `${claims.length} 条`);
    }
    return claims;
  }

  /** 同一条命令只跑一次，几条要求共用结果 */
  #run(command: string): Promise<RunResult> {
    let run = this.#runs.get(command);
    if (run === undefined) {
      run = runCommand(command, this.#copy.dir);
      this.#runs.set(command, run);
    }
    return run;
  }

  async startsFromClone(): Promise<void> {
    const readme = this.#readme();
    const { command, ready } = this.#portfolio().start;
    if (!isMeaningful(ready, 2)) {
      fail('portfolio.json 没有写怎样算启动成功', 'start.ready 是启动后会打印的一段文字', ready);
    }
    if (!readme.includes(command)) {
      fail('README 里找不到启动命令', `README 原样写着「${command}」`, '没有这段文字');
    }
    const run = await runCommand(command, this.#copy.dir, { until: ready });
    if (!run.matched) {
      fail(
        `别人克隆下来以后，「${command}」没有跑起来`,
        `${run.timedOut ? `${run.limitMs / 1000} 秒内` : ''}打印出「${ready}」`,
        tail(run.output),
      );
    }
    const links = [
      ...readme.matchAll(/\]\(\s*<?([^)\s>]+)/g),
      ...readme.matchAll(/(?:src|href)="([^"]+)"/g),
    ].map((match) => match[1]!);
    for (const link of links) {
      if (/^(?:[a-z][a-z+.-]*:|#|\/\/)/i.test(link)) continue;
      const file = decodeURI(link.replace(/[#?].*$/, ''));
      if (!existsSync(join(this.#copy.dir, file))) {
        fail(`README 里的链接 ${link} 打不开`, '指向仓库里会提交的文件', '克隆出来的仓库里没有它');
      }
    }
  }

  claimsPointToFiles(): void {
    const readme = this.#readme();
    const claims = this.#claims();
    const texts = claims.map(({ text }) => text);
    if (new Set(texts).size < texts.length) {
      fail('有两条主张写得一样', '每条主张说一件不同的事', texts.join('；'));
    }
    for (const { text, command, covers } of claims) {
      if (!isMeaningful(text)) {
        fail(`主张「${text}」没有说出能检查的事`, '写清在什么条件下会发生什么', text || '空的');
      }
      if (!readme.includes(text)) {
        fail(`README 里找不到主张「${text}」`, 'README 和清单里的写法一样', '没有这段文字');
      }
      if (covers.length === 0) {
        fail(`主张「${text}」没有写依据哪些代码`, 'covers 里至少有一个文件', '空列表');
      }
      for (const file of covers) {
        if (!this.#has(file)) {
          fail(`主张「${text}」依据的 ${file} 找不到`, '仓库里会提交的文件', '克隆出来没有它');
        }
        if (runsFile(command, file)) {
          fail(
            `主张「${text}」拿验证脚本给自己作证`,
            'covers 写实现这件事的代码',
            `${file} 就是命令运行的脚本`,
          );
        }
      }
    }
  }

  async claimsRunAgain(): Promise<void> {
    for (const { text, command } of this.#claims()) {
      const run = await this.#run(command);
      if (run.code !== 0) {
        fail(
          `重跑「${text}」的命令没有成功`,
          `在克隆出来的仓库里运行 ${command}，以 0 退出`,
          run.timedOut
            ? `${run.limitMs / 1000} 秒还没有结束。结果已经打印却没有退出时，看看服务和定时器关了没有。\n${tail(run.output)}`
            : `退出码 ${run.code}。${tail(run.output)}`,
        );
      }
      for (const number of numbersIn(text)) {
        if (!numbersIn(run.output).includes(number)) {
          fail(
            `「${text}」里的 ${number} 没有出处`,
            `${command} 的输出里有 ${number}`,
            tail(run.output),
          );
        }
      }
    }
  }

  /** 临时换掉几个文件，跑完命令再放回去 */
  async #runWith(command: string, changes: ReadonlyMap<string, string>): Promise<RunResult> {
    // 没弄坏时就没有结束的命令，再跑也看不出什么
    const normal = await this.#runs.get(command);
    if (normal?.timedOut) return normal;
    const originals = [...changes.keys()].map((file) => {
      const path = join(this.#copy.dir, file);
      return [path, readFileSync(path)] as const;
    });
    try {
      for (const [file, text] of changes) writeFileSync(join(this.#copy.dir, file), text);
      const run = await runCommand(command, this.#copy.dir, {
        timeoutMs: this.#slow.has(command) ? AGAIN_LIMIT_MS : undefined,
      });
      if (run.timedOut) this.#slow.add(command);
      return run;
    } finally {
      for (const [path, original] of originals) writeFileSync(path, original);
    }
  }

  async evidenceCanFail(): Promise<void> {
    const claims = this.#claims();
    for (const claim of claims) {
      const { text, command, covers } = claim;
      if (covers.length === 0) {
        fail(`主张「${text}」没有写依据哪些代码`, 'covers 里至少有一个文件', '空列表');
      }
      for (const file of covers) {
        if (!this.#has(file)) {
          fail(`主张「${text}」依据的 ${file} 找不到`, '仓库里会提交的文件', '克隆出来没有它');
        }
        const run = await this.#runWith(command, new Map([[file, '']]));
        if (run.code === 0) {
          fail(
            `把 ${file} 清空以后，「${text}」的命令照样成功`,
            `代码没了，${command} 应当失败`,
            `退出码 0。${tail(run.output)}`,
          );
        }
      }
      await this.#noticesShells(claim);
    }
    await this.#noticesStarter(claims);
  }

  /**
   * 清空以后命令失败，可能只是导入时找不到名字，脚本并没有看结果。
   * 再换成名字都在、什么都不做的空壳。两种空壳都发现不了，才算没有检查
   */
  async #noticesShells({ text, command, covers }: Claim): Promise<void> {
    let last: RunResult | undefined;
    for (const style of ['nothing', 'anything'] as const) {
      const shells = new Map<string, string>();
      for (const file of covers) {
        const shell = shellOf(file, this.#read(file), style);
        if (shell !== undefined) shells.set(file, shell);
      }
      if (shells.size === 0) return;
      last = await this.#runWith(command, shells);
      if (last.code !== 0) return;
    }
    fail(
      `${covers.join('、')} 换成什么都不做的空壳，「${text}」的命令照样成功`,
      `${command} 检查真实的结果，对不上就以非 0 退出`,
      `退出码 0。${tail(last?.output ?? '')}`,
    );
  }

  /** 从本课开始的仓库：换回起始代码，至少有一条主张不再成立，不然等于没改过什么 */
  async #noticesStarter(claims: readonly Claim[]): Promise<void> {
    const starter = lessonDirs('7.1')?.starter;
    if (starter === undefined) return;
    const passed: string[] = [];
    for (const { command, covers } of claims) {
      const given = covers.filter((file) => existsSync(join(starter, file)));
      if (given.length === 0) continue;
      const run = await this.#runWith(
        command,
        new Map(given.map((file) => [file, readFileSync(join(starter, file), 'utf8')])),
      );
      if (run.code !== 0) return;
      passed.push(command);
    }
    if (passed.length === 0) return;
    fail(
      '把实现换回起始代码，每条主张的命令照样成功',
      '至少一条命令能发现起始代码的问题，以非 0 退出',
      `${passed.join('、')} 的退出码都是 0`,
    );
  }

  contributionIsMine(): void {
    const { mine, sources } = this.#portfolio();
    const readme = this.#readme();
    const known: CourseFile[] = [];
    for (const { lesson, what } of sources) {
      const files = courseFiles(lesson);
      if (files === undefined) {
        fail(`sources 里的 ${lesson} 不是课程编号`, '写成 2.20 这样的编号', lesson);
      }
      if (!isMeaningful(what, 4) || !readme.includes(lesson)) {
        fail(
          `用了 ${lesson} 的代码，README 没有写明`,
          `README 里提到 ${lesson}，清单里写清用了哪些部分`,
          `用途写着「${what}」，README ${readme.includes(lesson) ? '提到了' : '没有提到'} ${lesson}`,
        );
      }
      known.push(...files);
    }
    // 从本课开始的仓库，没改过的文件都来自 7.1，漏写时也能认出来
    const starter = courseFiles('7.1') ?? [];
    const undeclared = sources.some(({ lesson }) => lesson === '7.1')
      ? undefined
      : this.#copy.files.find((file) => {
          const same = starter.find(({ path }) => basename(path) === basename(file));
          return (
            same !== undefined &&
            same.lines.length > 5 &&
            codeLines(file, this.#read(file)).join('\n') === same.lines.join('\n')
          );
        });
    if (undeclared !== undefined) {
      fail(
        `${undeclared} 和课程给的一模一样，却没有写出处`,
        'sources 里写上 7.1，README 里也提到',
        `sources：${sources.map(({ lesson }) => lesson).join('、') || '空的'}`,
      );
    }
    if (mine.length === 0) fail('没有写哪些是自己做的', 'mine 里至少有一个文件', '空列表');
    const courseLines = new Set([...known, ...starter].flatMap(({ lines }) => lines));
    for (const { file, what } of mine) {
      if (!this.#has(file)) {
        fail(`「我负责」的 ${file} 找不到`, '仓库里会提交的文件', '克隆出来没有它');
      }
      if (!isMeaningful(what)) {
        fail(`没有说清在 ${file} 里做了什么`, '一句话说出改了什么', what || '空的');
      }
      const added = codeLines(file, this.#read(file)).filter(
        (line) => !courseLines.has(line),
      ).length;
      if (added < LEAST_NEW_LINES) {
        fail(
          `${file} 写在「我负责」里，内容却和课程给的一样`,
          `至少有 ${LEAST_NEW_LINES} 行是课程代码里没有的`,
          `${added} 行`,
        );
      }
    }
  }

  boundariesAreWritten(): void {
    const { claims, limits } = this.#portfolio();
    const readme = this.#readme();
    if (!claims.some(({ kind }) => kind === 'failure')) {
      fail(
        '所有主张说的都是一切正常的时候',
        '至少一条说出错、过载或被拒绝时会怎样，kind 写 failure',
        claims.map(({ text }) => text).join('；') || '没有主张',
      );
    }
    if (limits.length === 0) {
      fail('没有写还有什么没验证', 'limits 里至少有一条', '空列表');
    }
    for (const { text, next } of limits) {
      if (!isMeaningful(text) || !isMeaningful(next)) {
        fail('没验证的内容写得太空', '说出缺什么，以及打算怎样验证', `「${text}」「${next}」`);
      }
      if (!readme.includes(text)) {
        fail(`README 里找不到「${text}」`, '没验证的内容也写在 README 里', '没有这段文字');
      }
    }
  }

  decisionHasAlternatives(): void {
    const file = this.#portfolio().decision;
    if (!this.#has(file)) fail(`找不到取舍记录 ${file}`, '仓库里会提交的文件', '文件不存在');
    const sections = markdownSections(this.#read(file));
    const section = (keyword: string): string => {
      const body = sections.find(({ title }) => title.includes(keyword))?.body.trim() ?? '';
      if (!isMeaningful(body)) {
        fail(
          `取舍记录的「${keyword}」没有内容`,
          `一个二级标题「${keyword}」，下面写清楚`,
          body || '没有这个标题，或者下面是空的',
        );
      }
      return body;
    };
    const options = decisionOptions(section('备选'));
    if (options.length < 2) {
      fail(
        '备选只有一种，看不出做过取舍',
        '至少两种做法，写成列表、三级标题或表格，各写明理由',
        `认出 ${options.length} 种`,
      );
    }
    for (const { name, reason } of options) {
      if (!isMeaningful(reason, 10)) {
        fail(
          `备选「${name}」没有写理由，或者写得太短`,
          '名字后面用冒号、破折号或下一层列表，说出它的好处，以及为什么选或者没选，至少 10 个字',
          reason || '空的',
        );
      }
    }
    if (new Set(options.map(({ reason }) => reason)).size < options.length) {
      fail(
        '几种备选的理由写得一样',
        '各写各的好处和问题',
        options.map(({ reason }) => reason).join('；'),
      );
    }
    const decision = section('决定');
    const names = options.map(({ name }) => name);
    const chosen = chosenNames(decision, options);
    if (chosen.length === 0) {
      fail(
        '「决定」里没有出现备选的名字，看不出选了哪一种',
        `照备选里的写法写出选中的名字：${names.join('、')}`,
        decision,
      );
    }
    if (chosen.length > 1) {
      fail(
        '「决定」里提到几种备选，判题认不出选的是哪一种',
        '把选中的名字单独写清楚，比如第一句写「选」加上它的名字。判题按「选」「采用」后面跟的名字认，写着「不用」「没选」的不算',
        `提到了 ${chosen.join('、')}`,
      );
    }
    section('代价');
    section('推翻');
  }

  offlineIsCurrent(): void {
    const { offline } = this.#portfolio();
    if (!this.#has(offline)) {
      fail(`找不到离线材料 ${offline}`, '录制以后和代码一起提交', '文件不存在');
    }
    const page = unescapeHtml(this.#read(offline));
    const remote = /(?:src|href)=["']?((?:https?:)?\/\/[^"'\s>]+)/i.exec(page)?.[1];
    if (remote !== undefined) {
      fail('离线材料要联网才能看全', '图片、样式和脚本都写在文件里', `引用了 ${remote}`);
    }
    for (const claim of this.#claims()) {
      if (!page.includes(claim.text) || !page.includes(claim.command)) {
        fail(
          `离线材料里没有「${claim.text}」`,
          '每条主张都有命令和录下来的输出',
          '找不到这条主张或它的命令',
        );
      }
      const print = this.#fingerprint(claim);
      if (!page.includes(print)) {
        fail(
          `「${claim.text}」录制以后，代码又改过`,
          `改完代码重新录一次，指纹应为 ${print}`,
          '离线材料里是旧的指纹',
        );
      }
    }
  }

  nothingPrivate(): void {
    const { files, notIgnored } = this.#copy;
    if (notIgnored.length > 0) {
      fail(
        `.gitignore 没有挡住 ${notIgnored.join('、')}`,
        '依赖目录和本地密钥都不会被提交',
        this.#has('.gitignore') ? '.gitignore 里没有对应的规则' : '没有 .gitignore',
      );
    }
    for (const file of files) {
      if (
        /(?:^|\/)(?:\.env(?!\.example$)(?:\.[^/]*)?|id_(?:rsa|ed25519)|[^/]*\.(?:pem|p12|key))$/.test(
          file,
        )
      ) {
        fail(`${file} 会被提交`, '密钥文件写进 .gitignore', '它在克隆出来的仓库里');
      }
      if (statSync(join(this.#copy.dir, file)).size > 1024 * 1024) continue;
      this.#read(file)
        .split('\n')
        .forEach((line, index) => {
          const kind = privateText(line);
          if (kind !== undefined) {
            fail(
              `${file} 第 ${index + 1} 行有${kind}`,
              '换成别人也能用的写法',
              `只报位置，不显示内容`,
            );
          }
        });
    }
  }

  /** 和 tools/record.ts 的算法一样：依据的代码、命令里提到的脚本 */
  #fingerprint({ command, covers }: Claim): string {
    const scripts = command.split(/\s+/).filter((word) => /\.\w+$/.test(word));
    const files = [...new Set([...covers, ...scripts])]
      .filter((file) => existsSync(join(this.#copy.dir, file)))
      .sort();
    const hash = createHash('sha256');
    for (const file of files) hash.update(`${file}\n${this.#read(file)}\n`);
    return hash.digest('hex').slice(0, 12);
  }
}

/** 数字按整个数比：「200 条」不能拿输出里的 1200 充数 */
export function numbersIn(text: string): string[] {
  return [...text.matchAll(/\d+(?:[.,]\d+)*/g)].map((match) => match[0].replaceAll(',', ''));
}

/**
 * Linux 的 /home/… 只认当前用户的主目录：/home/node 是容器里常见的目录，/home/index 可能是网址。
 * 前面紧挨着域名、端口或变量的是网址的一部分，不算
 */
const BEFORE_PATH = String.raw`(?<![\w.\-}\])])`;
const LOCAL_PATHS = [
  new RegExp(String.raw`${BEFORE_PATH}\/Users\/[\w.-]+\/`),
  /[A-Za-z]:(?:\\+|\/)Users(?:\\+|\/)[^\\/\s]+/,
  // Git Bash 和 WSL 里的 Windows 目录
  new RegExp(String.raw`${BEFORE_PATH}(?:\/mnt)?\/[A-Za-z]\/Users\/[\w.-]+`),
];
const home = homedir();
if (/^\/(?:home\/(?!node$)|Users\/)[^/]+$/.test(home)) {
  const literal = home.replaceAll(/[.*+?^${}()|[\]\\]/g, String.raw`\$&`);
  LOCAL_PATHS.push(new RegExp(String.raw`${BEFORE_PATH}${literal}(?![\w.-])`));
}

export function privateText(line: string): string | undefined {
  if (LOCAL_PATHS.some((pattern) => pattern.test(line))) return '自己电脑上的路径';
  if (/-----BEGIN [A-Z ]*PRIVATE KEY-----/.test(line)) return '私钥';
  if (/\b(?:sk-[\w-]{20,}|gh[pousr]_\w{30,}|github_pat_\w{20,}|AKIA[0-9A-Z]{16})/.test(line)) {
    return '像密钥的内容';
  }
  return undefined;
}

/** 命令运行的就是这个文件。按整个路径比：verify/slow-relay.ts 不是 relay.ts */
function runsFile(command: string, file: string): boolean {
  const pathOf = (word: string) =>
    normalize(word.replaceAll('\\', '/').replace(/^\$\{?PWD\}?\//, '')).replaceAll('\\', '/');
  return command
    .split(/[\s"'=;&|()]+/)
    .filter(Boolean)
    .some((word) => pathOf(word) === pathOf(file));
}

function unescapeHtml(text: string): string {
  return text
    .replaceAll('&lt;', '<')
    .replaceAll('&gt;', '>')
    .replaceAll('&quot;', '"')
    .replaceAll('&amp;', '&');
}

function markdownSections(text: string): { title: string; body: string }[] {
  return text
    .split(/^## +/m)
    .slice(1)
    .map((part) => {
      const [title = '', ...body] = part.split('\n');
      return { title: title.trim(), body: body.join('\n') };
    });
}

export const REQUIREMENTS: readonly [
  string,
  (checker: PortfolioChecker) => Promise<void> | void,
][] = [
  ['别人克隆下来，照 README 的命令能跑起来，页面里的链接都打得开', (c) => c.startsFromClone()],
  ['至少三条主张，和 README 写得一样，各自指向实现它的代码', (c) => c.claimsPointToFiles()],
  ['每条主张的命令重跑一遍都成功，主张里的数字都在输出里', (c) => c.claimsRunAgain()],
  ['把主张依据的代码弄坏，验证命令就会失败', (c) => c.evidenceCanFail()],
  [
    '「我负责」的文件至少有 5 行和课程给的不一样，来自课程的部分写明出处',
    (c) => c.contributionIsMine(),
  ],
  ['至少一条主张说出错时会怎样，也写明还有什么没验证', (c) => c.boundariesAreWritten()],
  [
    '取舍记录有两种以上做法和各自的理由，写了代价和什么情况下推翻',
    (c) => c.decisionHasAlternatives(),
  ],
  ['离线材料不联网也能看，覆盖每条主张，和现在的代码一致', (c) => c.offlineIsCurrent()],
  ['会提交的文件里没有密钥、本机路径和依赖目录', (c) => c.nothingPrivate()],
];
