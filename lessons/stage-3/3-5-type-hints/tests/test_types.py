"""用实际的 mypy 检查学习者代码和它的调用方。"""

import ast
import json
import tokenize
from collections.abc import Iterator
from dataclasses import dataclass
from io import StringIO
from pathlib import Path
from tempfile import TemporaryDirectory

import pytest
from lesson_kit import explain, run_python, target_dir

CONFIG = Path(__file__).resolve().parents[1] / "pyproject.toml"


@dataclass(frozen=True)
class Diagnostic:
    file: Path
    line: int
    code: str
    message: str

    def __str__(self) -> str:
        return f"{self.file.name} 第 {self.line} 行 [{self.code}] {self.message}"


def mypy(tmp_path: Path, paths: list[Path], *, extra: tuple[str, ...] = ()) -> list[Diagnostic]:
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
        env={"MYPYPATH": str(target_dir())},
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
from registry import ToolRegistry, traced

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
""",
            encoding="utf-8",
        )
        yield probe, mypy(folder, [target_dir() / "registry.py", probe])


def check_probe(
    probes: tuple[Path, list[Diagnostic]], start: str, end: str | None, name: str, message: str
) -> None:
    probe, diagnostics = probes
    source = probe.read_text(encoding="utf-8").splitlines()
    first = source.index(start) + 1
    last = source.index(end) + 1 if end else len(source) + 1
    expected = {
        (number, line.rsplit(maxsplit=1)[-1])
        for number, line in enumerate(source, 1)
        if f"  # expect {name} " in line
    }
    actual = {
        (error.line, error.code)
        for error in diagnostics
        if (probe.parent / error.file).resolve() == probe and first <= error.line < last
    }
    related = [
        str(error)
        for error in diagnostics
        if (probe.parent / error.file).resolve() != probe or first <= error.line < last
    ]

    if actual != expected:
        details = [
            f"第 {line} 行未得到预期诊断 [{code}]：{source[line - 1].split('  #')[0]}"
            for line, code in sorted(expected - actual)
        ]
        raise AssertionError(
            explain(
                message,
                expected="合法写法通过；错误写法逐行被拦下，诊断原因与该行错误相符",
                actual="\n".join([*details, *related]),
            )
        )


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
        None,
        "traced",
        "检查 traced 的签名：包装前后用同一份参数签名和返回类型",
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
        if alias.name in {"typing", "typing_extensions"}
    }
    for node in ast.walk(tree):
        imports_cast = (
            isinstance(node, ast.ImportFrom)
            and node.module in {"typing", "typing_extensions"}
            and any(alias.name == "cast" for alias in node.names)
        )
        accesses_cast = (
            isinstance(node, ast.Attribute)
            and isinstance(node.value, ast.Name)
            and node.value.id in modules
            and node.attr == "cast"
        )
        if (imports_cast or accesses_cast) and isinstance(node, (ast.ImportFrom, ast.Attribute)):
            found.append(f"{path.name} 第 {node.lineno} 行 cast")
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
        details = "\n".join(str(error) for error in diagnostics)
        raise AssertionError(
            explain(
                "检查注册表本身，修正下列类型错误",
                expected="mypy strict 通过，并且没有显式或隐式的 Any",
                actual=details,
            )
        )
    shortcuts = [
        issue
        for pattern in ("*.py", "*.pyi")
        for path in target_dir().rglob(pattern)
        if not any(part.startswith(".") for part in path.relative_to(target_dir()).parts)
        for issue in escapes(path)
    ]
    if shortcuts:
        raise AssertionError(
            explain(
                "去掉绕过类型检查的指令或转换",
                expected="直接用类型标注表达签名，遇到不确定的数据先收窄",
                actual="\n".join(shortcuts),
            )
        )
