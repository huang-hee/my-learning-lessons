"""用实际的 mypy 检查学习者代码和它的调用方。"""

import ast
import json
import re
import shutil
import tokenize
from collections.abc import Iterator
from dataclasses import dataclass
from io import StringIO
from pathlib import Path
from tempfile import TemporaryDirectory
from types import ModuleType

import pytest
from lesson_kit import assert_equal, call_within, explain, run_python, target_dir

LESSON_DIR = Path(__file__).resolve().parents[1]
CONFIG = LESSON_DIR / "pyproject.toml"


@dataclass(frozen=True)
class Diagnostic:
    file: Path
    line: int
    code: str
    message: str

    def __str__(self) -> str:
        return f"{self.file.name} 第 {self.line} 行 [{self.code}] {self.message}"


def mypy(
    tmp_path: Path,
    paths: list[Path],
    *,
    extra: tuple[str, ...] = (),
    search: Path | None = None,
) -> list[Diagnostic]:
    result = run_python(
        [
            "-m",
            "mypy",
            "--config-file",
            str(CONFIG),
            "--output=json",
            "--cache-dir",
            str(tmp_path / "mypy-cache"),
            *extra,
            *(str(path) for path in paths),
        ],
        cwd=tmp_path,
        env={"MYPYPATH": str(search or target_dir())},
        timeout=8,
    )
    diagnostics: list[Diagnostic] = []
    for line in result.stdout.strip().splitlines():
        try:
            item = json.loads(line)
            if item["severity"] == "error":
                diagnostics.append(
                    Diagnostic(Path(item["file"]), item["line"], item["code"], item["message"])
                )
        except (ValueError, KeyError, TypeError) as error:
            raise AssertionError(
                explain("没能读出 mypy 的诊断", expected="结构化诊断", actual=line)
            ) from error
    if result.returncode not in (0, 1) or bool(diagnostics) != (result.returncode == 1):
        raise AssertionError(
            explain(
                "mypy 没有完成类型检查",
                expected="正常结束并给出检查结果",
                actual=result.stderr.strip() or f"退出码 {result.returncode}",
            )
        )
    return diagnostics


@pytest.fixture(scope="module")
def probes() -> Iterator[tuple[Path, list[Diagnostic]]]:
    with TemporaryDirectory(prefix="mll-3-5-probes-") as directory:
        # 与下方诊断路径统一使用真实路径，兼容临时目录经过符号链接的情况。
        folder = Path(directory).resolve()
        probe = folder / "type_probes.py"
        probe.write_text(
            """from typing import assert_type
from outcomes import Outcome
from registry import ToolRegistry, describe, traced

def plain(text: str, /) -> str:
    return text.upper()

def with_keyword(text: str, /, *, prefix: str = "") -> str:
    return prefix + text

def needs_number(value: int, /) -> str:
    return str(value)

def count(text: str, /, *, scale: int = 1) -> int:
    return len(text) * scale

registry = ToolRegistry()
registry.register("plain", plain)
registry.register("word", with_keyword)
assert_type(registry.call("plain", "some text"), str)
registry.register(7, plain)  # expect register arg-type
registry.register("numbers", needs_number)  # expect register arg-type
registry.register("count", count)  # expect register arg-type
registry.call(0, "some text")  # expect register arg-type
registry.call("plain", 7)  # expect register arg-type
registry.call("plain", None)  # expect register arg-type

decorate = registry.registered("word")
word = decorate(with_keyword)
another = decorate(plain)
assert_type(word("text", prefix=":"), str)
assert_type(another("text"), str)
word("text", prefix=9)  # expect registered arg-type
word("text", pre=":")  # expect registered call-arg
word(text="text")  # expect registered call-arg
decorate(needs_number)  # expect registered type-var
registry.registered(7)  # expect registered arg-type

wrapped = traced(count, print)
assert_type(wrapped("text", scale=2), int)
wrapped("text", scale="2")  # expect traced arg-type
wrapped("text", factor=2)  # expect traced call-arg
wrapped(text="text")  # expect traced call-arg
bad_result: str = wrapped("text")  # expect traced assignment

outcome = registry.attempt("plain", "text")
assert_type(outcome, Outcome)
assert_type(describe(outcome), str)
registry.attempt(7, "text")  # expect describe arg-type
describe("done")  # expect describe arg-type
""",
            encoding="utf-8",
        )
        yield probe, mypy(folder, [target_dir() / "registry.py", probe])


KEEP_TOOL = "返回类型丢了原函数的签名：让装饰器带类型参数 [T: Tool]，接收 T、返回 T"
KEEP_FUNC = "参数或返回类型没有沿用原函数：func 和返回值都写 Callable[P, R]"

# 应该被拦下的每一行：错在哪里，对应学习者的哪个函数，标注该怎么写
WIDE: dict[str, tuple[str, str, str]] = {
    "registry.register(7, plain)": ("把整数 7 当作工具名", "register", "name 写 str"),
    'registry.register("numbers", needs_number)': (
        "注册了一个只接收整数的函数",
        "register",
        "tool 写 Tool，Tool 只接收字符串",
    ),
    'registry.register("count", count)': (
        "注册了一个返回整数的函数",
        "register",
        "tool 写 Tool，Tool 返回 str",
    ),
    'registry.call(0, "some text")': ("把整数 0 当作工具名", "call", "name 写 str"),
    'registry.call("plain", 7)': ("把整数 7 当作工具的输入", "call", "payload 写 str"),
    'registry.call("plain", None)': (
        "把 None 当作工具的输入",
        "call",
        "payload 写 str，不带 None",
    ),
    'word("text", prefix=9)': ("prefix 要字符串，传了整数 9", "registered", KEEP_TOOL),
    'word("text", pre=":")': ("把参数名 prefix 拼成了 pre", "registered", KEEP_TOOL),
    'word(text="text")': ("按关键字传了只能按位置传的 text", "registered", KEEP_TOOL),
    "decorate(needs_number)": (
        "用装饰器注册了一个只接收整数的函数",
        "registered",
        "返回的装饰器只能接收 Tool，类型参数写 [T: Tool]",
    ),
    "registry.registered(7)": ("把整数 7 当作工具名", "registered", "name 写 str"),
    'wrapped("text", scale="2")': ("scale 要整数，传了字符串", "traced", KEEP_FUNC),
    'wrapped("text", factor=2)': ("传了 count 没有的参数 factor", "traced", KEEP_FUNC),
    'wrapped(text="text")': ("按关键字传了只能按位置传的 text", "traced", KEEP_FUNC),
    'bad_result: str = wrapped("text")': (
        "把 count 返回的整数赋给标成 str 的变量",
        "traced",
        KEEP_FUNC,
    ),
    'registry.attempt(7, "text")': ("把整数 7 当作工具名", "attempt", "name 写 str"),
    'describe("done")': ("把字符串当作一次调用的结果", "describe", "outcome 写 Outcome"),
}

# 学习者的文件自己有这些错误时，检查器认不出标注，调用方的检查结果不可信
BROKEN = {"syntax", "name-defined", "import-not-found", "valid-type"}


def functions(name: str) -> Iterator[tuple[str, ast.FunctionDef]]:
    """学习者 registry.py 里名叫 name 的函数和方法，连同所在的类名。"""
    path = target_dir() / "registry.py"
    try:
        tree = ast.parse(path.read_text(encoding="utf-8"))
    except SyntaxError:
        return
    for node in tree.body:
        members = node.body if isinstance(node, ast.ClassDef) else [node]
        owner = node.name if isinstance(node, ast.ClassDef) else ""
        for member in members:
            if isinstance(member, ast.FunctionDef) and member.name == name:
                yield owner, member


def where(name: str) -> str:
    lines = (target_dir() / "registry.py").read_text(encoding="utf-8").splitlines()
    for _, node in functions(name):
        return f"registry.py 第 {node.lineno} 行 {lines[node.lineno - 1].strip()}"
    return f"registry.py 里的 {name}"


def named_parameter(message: str) -> str:
    """工具的参数名各不相同，__call__ 的参数却能按名字传时，说明要加 /。"""
    for owner, node in functions("__call__"):
        involved = f'expected "{owner}"' in message or "type variable" in message
        if involved and not node.type_params and len(node.args.args) > 1:
            return (
                f"看 registry.py 第 {node.lineno} 行：{owner}.__call__ 的参数后面少了 /。"
                f"没有 / 时，工具的参数名也必须叫 {node.args.args[1].arg}；"
                "加上 /，参数只按位置传，叫什么名字都行"
            )
    return ""


def snippet(source: list[str], line: int) -> str:
    """第 line 行代码，加上它用到的函数和变量是怎么来的。"""
    wanted = set(re.findall(r"\w+", source[line - 1]))
    shown = [source[line - 1].split("  #")[0]]
    for text in reversed(source[: line - 1]):
        defined = re.match(r"(?:def )?(\w+)(?:\(| = )", text)
        if defined and defined[1] in wanted and defined[1] != "registry" and "  #" not in text:
            wanted |= set(re.findall(r"\w+", text))
            shown.insert(0, f"{text} ..." if text.startswith("def ") else text)
    return "\n".join(f"    {text}" for text in shown)


def check_probe(
    probes: tuple[Path, list[Diagnostic]], start: str, end: str | None, name: str, message: str
) -> None:
    probe, diagnostics = probes
    source = probe.read_text(encoding="utf-8").splitlines()
    first = source.index(start) + 1
    last = source.index(end) + 1 if end else len(source) + 1
    expected = {
        number: line.rsplit(maxsplit=1)[-1]
        for number, line in enumerate(source, 1)
        if f"  # expect {name} " in line
    }
    mine = [error for error in diagnostics if (probe.parent / error.file).resolve() != probe]
    reported = {
        error.line: error
        for error in diagnostics
        if (probe.parent / error.file).resolve() == probe and first <= error.line < last
    }
    missed = [
        line
        for line, code in expected.items()
        if line not in reported or reported[line].code != code
    ]
    rejected = [line for line in reported if line not in expected]
    failures = missed + rejected
    if not failures:
        return

    broken = [error for error in mine if error.code in BROKEN]
    if broken:
        raise AssertionError(
            explain(
                f"{broken[0].file.name} 自己有错，mypy 认不出里面的标注，先修好它",
                expected="mypy 能读懂你写的标注",
                actual=str(broken[0]),
            )
        )

    line = failures[0]
    code = source[line - 1].split("  #")[0]
    error = reported.get(line)
    actual = f"mypy 报了 [{error.code}] {error.message}" if error else "mypy 没有报错"
    if line in expected:
        problem, function, fix = WIDE[code]
        note = (
            f"判题用 mypy 检查了一段调用你代码的程序。看下面最后一行：{problem}。mypy 应该报错，"
            + ("报的却是别的原因" if error else "却放行了")
            + f"：\n{snippet(source, line)}\n"
            + ("看这里的标注：" if error else "多半是这里的标注写宽了：")
            + f"{where(function)}\n{fix}"
        )
        wanted = f"mypy 在这一行报 [{expected[line]}]"
    else:
        note = (
            "判题用 mypy 检查了一段调用你代码的程序。看下面最后一行：用法是对的，mypy 却报了错：\n"
            f"{snippet(source, line)}\n{named_parameter(reported[line].message) or message}"
        )
        wanted = "mypy 不报错"
    if len(failures) > 1:
        note += f"\n这条要求一共有 {len(failures)} 处不对，这里只写第 1 处，改完再判一次"
    raise AssertionError(explain(note, expected=wanted, actual=actual))


def test_register_types(probes: tuple[Path, list[Diagnostic]]) -> None:
    """类型检查允许兼容的工具，拒绝错误的工具名、输入和工具签名"""
    check_probe(
        probes,
        "registry = ToolRegistry()",
        'decorate = registry.registered("word")',
        "register",
        "检查 register 和 call 的签名：名字和载荷用 str，工具接收一个位置字符串并返回字符串",
    )


def test_registered_types(probes: tuple[Path, list[Diagnostic]]) -> None:
    """注册装饰器只接受兼容的工具，并保留原函数的完整签名"""
    check_probe(
        probes,
        'decorate = registry.registered("word")',
        "wrapped = traced(count, print)",
        "registered",
        "检查 registered 的返回类型：装饰器接收某个兼容工具，返回同一种函数",
    )


def test_traced_types(probes: tuple[Path, list[Diagnostic]]) -> None:
    """traced 保留原函数的位置参数、关键字参数和返回类型"""
    check_probe(
        probes,
        "wrapped = traced(count, print)",
        'outcome = registry.attempt("plain", "text")',
        "traced",
        "检查 traced 的签名：包装前后用同一份参数签名和返回类型",
    )


# 多了一种结果，它的键和另外两种重名：靠 else 兜底的写法不会碰巧报错，只有穷尽检查能发现。
EXTENDED_OUTCOMES = """from typing import Literal, TypedDict


class Done(TypedDict):
    status: Literal["done"]
    text: str


class Missing(TypedDict):
    status: Literal["missing"]
    name: str


class Timeout(TypedDict):
    status: Literal["timeout"]
    name: str
    text: str


type Outcome = Done | Missing | Timeout
"""


def require_original_outcomes() -> None:
    """outcomes.py 要和起始文件一致，只比较代码，不管空行和注释。"""
    trees = [
        ast.parse((folder / "outcomes.py").read_text(encoding="utf-8")).body[1:]
        for folder in (LESSON_DIR / "starter", target_dir())
    ]
    original, current = ([ast.unparse(node) for node in tree] for tree in trees)
    if original == current:
        return
    changed = [code.splitlines()[0] for code in current if code not in original]
    raise AssertionError(
        explain(
            "outcomes.py 和起始文件不一样，把它改回去再判题。"
            "课文里加第三种结果 Timeout 是为了看 mypy 报错，看完要去掉；判题会自己加一种来检查",
            expected="outcomes.py 与起始文件一致",
            actual=f"改动在 {'、'.join(changed)}" if changed else "少了起始文件里的定义",
        )
    )


def test_outcomes(registry_module: ModuleType, probes: tuple[Path, list[Diagnostic]]) -> None:
    """attempt 和 describe 标出每种结果，新增一种却没处理时 mypy 会报错"""
    require_original_outcomes()

    def exercise() -> list[object]:
        registry = registry_module.ToolRegistry()
        registry.register("upper", str.upper)
        outcomes = [registry.attempt("upper", "hi"), registry.attempt("nope", "hi")]
        return [*outcomes, *(registry_module.describe(outcome) for outcome in outcomes)]

    assert_equal(
        "attempt 返回 Outcome 里的一种结果，describe 把它变成一句话",
        expected=[
            {"status": "done", "text": "HI"},
            {"status": "missing", "name": "nope"},
            "HI",
            "没有名为 nope 的工具",
        ],
        actual=call_within(exercise, seconds=2),
    )
    check_probe(
        probes,
        'outcome = registry.attempt("plain", "text")',
        None,
        "describe",
        "检查 attempt 和 describe 的签名：attempt 返回 Outcome，describe 接收 Outcome、返回 str",
    )
    with TemporaryDirectory(prefix="mll-3-5-outcomes-") as directory:
        folder = Path(directory).resolve()
        for file in target_dir().glob("*.py"):
            shutil.copy(file, folder)
        (folder / "outcomes.py").write_text(EXTENDED_OUTCOMES, encoding="utf-8")
        found = mypy(folder, [folder / "registry.py"], search=folder)
    # 只算因为多了一种结果才出现的错误：原来就有的、导入失败的都是别的问题。
    before = {(error.line, error.code) for error in probes[1] if error.file.name == "registry.py"}
    if all(
        (error.line, error.code) in before
        or error.code.startswith("import")
        or error.code == "attr-defined"
        for error in found
    ):
        raise AssertionError(
            explain(
                "判题往 Outcome 里加了第三种结果 timeout，registry.py 没有处理它，mypy 却放行了。"
                "describe 的参数写 Outcome，按 status 逐种判断，全处理完后调用 assert_never",
                expected="mypy 在 registry.py 里指出有一种结果没处理",
                actual="mypy 没有报错，timeout 会被当成别的结果处理",
            )
        )


# 这些告警设置只增加诊断，不会盖掉判题配置的检查。
EXTRA_WARNINGS = {
    "warn_redundant_casts",
    "warn_return_any",
    "warn_unreachable",
    "warn_unused_ignores",
}


def only_enables_warnings(settings: str) -> bool:
    for option in settings.split(","):
        key, separator, value = option.partition("=")
        if key.strip().replace("-", "_") not in EXTRA_WARNINGS:
            return False
        if separator and value.strip().lower() != "true":
            return False
    return True


TYPING = {"typing", "typing_extensions"}
# cast 改变检查器的看法，no_type_check 让检查器跳过整个函数，都没有解决类型问题。
FORBIDDEN = {"cast", "no_type_check"}


def branches_on_checker(test: ast.expr) -> bool:
    """条件里用到 TYPE_CHECKING、sys.platform 这类检查器会提前算出结果的值。"""
    names = {node.id for node in ast.walk(test) if isinstance(node, ast.Name)}
    names |= {node.attr for node in ast.walk(test) if isinstance(node, ast.Attribute)}
    return not names.isdisjoint({"TYPE_CHECKING", "MYPY", "platform", "version_info"})


def escapes(path: Path) -> list[str]:
    source = path.read_text(encoding="utf-8")
    found = []
    for token in tokenize.generate_tokens(StringIO(source).readline):
        if token.type == tokenize.COMMENT:
            comment = token.string.removeprefix("#").strip()
            ignores_type = comment.startswith("type:") and comment[5:].lstrip().startswith("ignore")
            changes_mypy = comment.startswith("mypy:") and not only_enables_warnings(comment[5:])
            if ignores_type or changes_mypy:
                found.append(f"{path.name} 第 {token.start[0]} 行 {token.string}")
    tree = ast.parse(source, filename=str(path))
    modules = {
        alias.asname or alias.name
        for node in ast.walk(tree)
        if isinstance(node, ast.Import)
        for alias in node.names
        if alias.name in TYPING
    }
    for node in ast.walk(tree):
        names: set[str] = set()
        if isinstance(node, ast.ImportFrom) and node.module in TYPING:
            names = {alias.name for alias in node.names}
        elif (
            isinstance(node, ast.Attribute)
            and isinstance(node.value, ast.Name)
            and node.value.id in modules
        ):
            names = {node.attr}
        elif isinstance(node, ast.If) and branches_on_checker(node.test):
            # 只在检查时导入类型是正常用法；换一份定义给检查器看，真正运行的代码就没人检查了。
            if not all(
                isinstance(item, (ast.Import, ast.ImportFrom, ast.Pass))
                for item in [*node.body, *node.orelse]
            ):
                found.append(f"{path.name} 第 {node.lineno} 行 给检查器和运行时准备了不同的代码")
            continue
        else:
            continue
        line = node.lineno
        found.extend(f"{path.name} 第 {line} 行 {name}" for name in sorted(names & FORBIDDEN))
    return found


def test_strict_types() -> None:
    """注册表通过 mypy strict，且没有用 Any、cast 或忽略指令绕过检查"""
    with TemporaryDirectory(prefix="mll-3-5-strict-") as directory:
        diagnostics = mypy(
            Path(directory),
            [target_dir() / "registry.py"],
            extra=("--disallow-any-explicit", "--disallow-any-unimported", "--disallow-any-expr"),
        )
    # 有语法或类型错误时先显示 mypy 的诊断，不再解析坏掉的源码。
    if diagnostics:
        require_original_outcomes()
        details = "\n".join(str(error) for error in diagnostics)
        if len(diagnostics) > 1:
            details = f"一共 {len(diagnostics)} 处，第 1 处是 {details}"
        raise AssertionError(
            explain(
                "检查注册表本身，修正下列类型错误。这一条练的是用签名把类型关系写清楚："
                "Any 会让检查器放弃检查，要换成 str、Tool、Outcome 或类型参数",
                expected="mypy strict 通过，并且没有显式或隐式的 Any",
                actual=details,
            )
        )
    files = [
        path
        for path in target_dir().rglob("*.py*")
        if path.suffix in {".py", ".pyi"}
        and not any(part.startswith(".") for part in path.relative_to(target_dir()).parts)
    ]
    shortcuts = [
        f"{path.name} 存根会让 mypy 不看同名的 .py" for path in files if path.suffix == ".pyi"
    ]
    shortcuts += [issue for path in files for issue in escapes(path)]
    if shortcuts:
        raise AssertionError(
            explain(
                "去掉绕过检查的写法。cast、忽略指令和存根只是让 mypy 不再报错，"
                "数据和代码都没有变。这一条练的是让签名本身说清输入和输出的关系",
                expected="没有忽略指令、cast、no_type_check 和存根，不确定的数据先收窄再使用",
                actual="\n".join(shortcuts),
            )
        )
