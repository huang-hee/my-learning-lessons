"""判题和示例共用：把学习者的项目复制到临时目录，用 uv 离线建一个干净的环境来验证。

- 只复制项目文件，不带 .venv、缓存：验证的是「换一台机器、只拿到仓库里的文件」时能不能装起来。
- uv 一律加 --offline：判题不联网，包只从本机 uv 的缓存里取。学习者在练习目录里运行过 uv sync，
  课程自己的环境也装过 packaging、pytest、ruff，缓存没清理过时可以直接复用。
- 清掉会改变 uv 行为的环境变量（VIRTUAL_ENV、UV_LOCKED 等），结果不受运行判题的终端影响。
"""

import ast
import os
import shutil
import subprocess
import sys
import tomllib
from collections import Counter
from collections.abc import Iterator
from dataclasses import dataclass
from pathlib import Path
from typing import Any

from lesson_kit import explain
from packaging.specifiers import InvalidSpecifier, SpecifierSet

# 复制项目时跳过的目录：虚拟环境、各种缓存、构建产物、编辑器配置
SKIPPED = {
    ".venv",
    "venv",
    "__pycache__",
    ".pytest_cache",
    ".ruff_cache",
    ".mypy_cache",
    "build",
    "dist",
    ".git",
}
# 这些环境变量会改变 uv、Python、pytest 的行为，在干净环境里运行前去掉
CLEARED_ENV = (
    "VIRTUAL_ENV",
    "CONDA_PREFIX",
    "PYTHONPATH",
    "PYTHONHOME",
    "PYTHONSTARTUP",
    "UV_PROJECT_ENVIRONMENT",
    "UV_LOCKED",
    "UV_FROZEN",
    "UV_NO_SYNC",
    "UV_OFFLINE",
    "UV_PYTHON",
    "UV_PROJECT",
    "UV_WORKING_DIR",
    "UV_NO_DEV",
    "UV_DEV",
    "UV_NO_DEFAULT_GROUPS",
    "UV_NO_GROUP",
    "UV_NO_EDITABLE",
    "UV_NO_INSTALL_PROJECT",
    "UV_NO_INSTALL_WORKSPACE",
    "UV_NO_INSTALL_LOCAL",
    "UV_NO_CACHE",
    "PYTEST_ADDOPTS",
    "PYTEST_PLUGINS",
    "PYTEST_DISABLE_PLUGIN_AUTOLOAD",
)
# 单个命令的时限。离线安装本机在 1 秒左右，线上慢几倍也够
COMMAND_TIMEOUT = 60.0
# 学习者的测试跑一遍的时限：判题最多跑五遍，加起来不能超过 test_dev_tools_work 的时限
TESTS_TIMEOUT = 15.0
PACKAGE = "pin_check"
COMMAND = "pin-check"
RUNTIME_SYNC_ARGS = ("--no-default-groups", "--no-editable")
CACHE_RECOVERY = "uv sync --locked --no-default-groups --group dev --reinstall"


def clean_env() -> dict[str, str]:
    env = {key: value for key, value in os.environ.items() if key not in CLEARED_ENV}
    env["UV_PYTHON_DOWNLOADS"] = "never"  # 缺 Python 时直接报错，不去下载
    env["PYTHONUTF8"] = "1"
    env["PYTHONDONTWRITEBYTECODE"] = "1"
    return env


def uv_binary() -> str:
    """uv run 会把自己的路径放进环境变量 UV；直接运行时从 PATH 找。"""
    return os.environ.get("UV") or shutil.which("uv") or "uv"


@dataclass(frozen=True)
class Result:
    command: str
    returncode: int
    stdout: str
    stderr: str
    timed_out: bool = False

    @property
    def ok(self) -> bool:
        return self.returncode == 0

    def first_error(self) -> str:
        """uv、Python 报错里最有用的部分：error 开头的那一行（uv 给了原因时换成最后一条原因），
        没有时取最后一行。"""
        lines = [line.strip() for line in (self.stderr + "\n" + self.stdout).splitlines()]
        lines = [line for line in lines if line]
        for index, line in enumerate(lines):
            if line.startswith("error:"):
                causes = [rest for rest in lines[index + 1 :] if rest.startswith("cause:")]
                return causes[-1] if causes else line
        return lines[-1] if lines else f"退出码 {self.returncode}"


def offline_hint(result: Result) -> str | None:
    text = (result.stderr + result.stdout).lower()
    if "network" in text and ("offline" in text or "disabled" in text):
        return (
            "离线安装时，uv 的缓存里缺了要装的包。恢复联网后，在练习目录运行 "
            f"{CACHE_RECOVERY}，再重试"
        )
    return None


def run(
    args: list[str], *, cwd: Path, shown: str | None = None, seconds: float = COMMAND_TIMEOUT
) -> Result:
    try:
        done = subprocess.run(
            args,
            cwd=cwd,
            env=clean_env(),
            capture_output=True,
            text=True,
            encoding="utf-8",
            errors="replace",
            timeout=seconds,
            stdin=subprocess.DEVNULL,
        )
    except subprocess.TimeoutExpired:
        return Result(
            shown or " ".join(args), -1, "", f"超过 {seconds:g} 秒没有结束", timed_out=True
        )
    except FileNotFoundError as error:
        return Result(shown or " ".join(args), -1, "", f"找不到命令：{error.filename}")
    return Result(shown or " ".join(args), done.returncode, done.stdout, done.stderr)


def uv(args: list[str], *, cwd: Path) -> Result:
    return run([uv_binary(), *args], cwd=cwd, shown="uv " + " ".join(args))


def copy_project(source: Path, destination: Path) -> Path:
    """只复制项目文件；destination 不能已经存在。"""

    def ignore(directory: str, names: list[str]) -> set[str]:
        return {name for name in names if name in SKIPPED or name.endswith(".egg-info")}

    shutil.copytree(source, destination, ignore=ignore, symlinks=True)
    return destination


def read_pyproject(directory: Path) -> dict[str, Any] | None:
    """读 pyproject.toml；没有这个文件时返回 None，格式不对时抛出 tomllib.TOMLDecodeError。"""
    path = directory / "pyproject.toml"
    if not path.is_file():
        return None
    with path.open("rb") as file:
        return tomllib.load(file)


def python_problem(data: dict[str, Any]) -> str | None:
    """requires-python 写得不对时返回三段式说明，没问题时返回 None。"""
    text = data.get("project", {}).get("requires-python")
    expected = 'requires-python = ">=3.12"'
    if not isinstance(text, str) or not text.strip():
        return explain(
            "[project] 里没有写 requires-python：换一台机器，不知道要用哪个版本的 Python",
            expected=expected,
            actual="没有写",
        )
    try:
        allowed = SpecifierSet(text)
    except InvalidSpecifier:
        return explain("requires-python 的写法不对", expected=expected, actual=repr(text))
    current = ".".join(str(part) for part in sys.version_info[:3])
    if any(specifier.operator == "===" for specifier in allowed):
        note = "requires-python 要写支持的 Python 版本范围，=== 只能匹配一个确切版本号"
    elif not allowed.is_subset(SpecifierSet(">=3.12")):
        note = "requires-python 允许低于 3.12 的版本，但代码用了 3.12 才有的 type 语句"
    elif "3.12.0" not in allowed:
        note = "requires-python 不允许 3.12：代码在 3.12 上能运行，下限写高了，3.12 上装不了"
    elif current not in allowed:
        note = f"requires-python 不允许正在判题的 Python {current}"
    else:
        return None
    return explain(note, expected=expected, actual=f"requires-python = {text!r}")


def venv_command(project: Path, name: str) -> Path:
    scripts = project / ".venv" / ("Scripts" if sys.platform == "win32" else "bin")
    suffix = ".exe" if sys.platform == "win32" else ""
    return scripts / f"{name}{suffix}"


@dataclass(frozen=True)
class PathEdit:
    file: Path
    line: int
    code: str


def _nodes_with_parameters(
    node: ast.AST, parameters: frozenset[str] = frozenset()
) -> Iterator[tuple[ast.AST, frozenset[str]]]:
    yield node, parameters
    if isinstance(node, ast.FunctionDef | ast.AsyncFunctionDef | ast.Lambda):
        args = node.args
        names = {arg.arg for arg in (*args.posonlyargs, *args.args, *args.kwonlyargs)}
        names.update(arg.arg for arg in (args.vararg, args.kwarg) if arg is not None)
        body = [node.body] if isinstance(node, ast.Lambda) else node.body
        for child in ast.iter_child_nodes(node):
            # 参数只在函数体内遮住外层名字。默认值和装饰器仍然在外层求值。
            yield from _nodes_with_parameters(
                child, parameters | names if child in body else parameters
            )
    else:
        for child in ast.iter_child_nodes(node):
            yield from _nodes_with_parameters(child, parameters)


def _edits_sys_path(
    node: ast.AST,
    modules: dict[str, set[str]],
    imports: dict[tuple[str, str], set[str]],
    parameters: frozenset[str],
) -> bool:
    """改 sys.path 的写法：sys.path.insert(...)、sys.path = …、site.addsitedir(...) 等"""

    def is_sys_path(expr: ast.AST) -> bool:
        return imported_name(expr, "sys", "path")

    def imported_name(expr: ast.AST, module: str, name: str) -> bool:
        if isinstance(expr, ast.Name):
            return expr.id not in parameters and expr.id in imports.get((module, name), set())
        return (
            isinstance(expr, ast.Attribute)
            and expr.attr == name
            and isinstance(expr.value, ast.Name)
            and expr.value.id not in parameters
            and expr.value.id in modules[module]
        )

    if isinstance(node, ast.Call) and isinstance(node.func, ast.Attribute):
        if is_sys_path(node.func.value) and node.func.attr in {
            "insert",
            "append",
            "extend",
            "remove",
            "pop",
            "clear",
            "reverse",
            "sort",
        }:
            return True
    if isinstance(node, ast.Call) and imported_name(node.func, "site", "addsitedir"):
        return True
    if isinstance(node, ast.AugAssign) and is_sys_path(node.target):
        return True
    if isinstance(node, ast.Assign | ast.AnnAssign | ast.AugAssign | ast.Delete):
        targets = node.targets if isinstance(node, ast.Assign | ast.Delete) else [node.target]
        for target in targets:
            if (isinstance(target, ast.Attribute) and is_sys_path(target)) or (
                isinstance(target, ast.Subscript) and is_sys_path(target.value)
            ):
                return True
    return False


def _aliases(tree: ast.Module, sys_names: set[str], path_names: set[str]) -> set[str]:
    """path = sys.path 这样给它起的别名；同一个名字在别处还赋过别的值时不算。"""
    values: dict[str, list[ast.expr]] = {}
    stores: Counter[str] = Counter()
    for node in ast.walk(tree):
        if isinstance(node, ast.Assign):
            for target in node.targets:
                if isinstance(target, ast.Name):
                    values.setdefault(target.id, []).append(node.value)
        elif isinstance(node, ast.Name) and isinstance(node.ctx, ast.Store):
            stores[node.id] += 1

    def is_sys_path(value: ast.expr) -> bool:
        if isinstance(value, ast.Name):
            return value.id in path_names
        return (
            isinstance(value, ast.Attribute)
            and value.attr == "path"
            and isinstance(value.value, ast.Name)
            and value.value.id in sys_names
        )

    return {
        name
        for name, found in values.items()
        if len(found) == stores[name] and all(map(is_sys_path, found))
    }


def python_files(root: Path) -> list[Path]:
    files = []
    for path in sorted(root.rglob("*.py")):
        relative = path.relative_to(root).parts
        if any(part in SKIPPED or part.startswith(".") for part in relative[:-1]):
            continue
        files.append(path)
    return files


def sys_path_edits(root: Path) -> list[PathEdit]:
    """项目里改 sys.path 的地方。有语法错误的文件跳过：它们的问题由别的要求报出。"""
    found = []
    for path in python_files(root):
        try:
            source = path.read_text(encoding="utf-8")
            tree = ast.parse(source, filename=str(path))
        except (SyntaxError, UnicodeDecodeError, ValueError):
            continue
        lines = source.splitlines()
        modules: dict[str, set[str]] = {"sys": {"sys"}, "site": {"site"}}
        imports: dict[tuple[str, str], set[str]] = {
            ("sys", "path"): set(),
            ("site", "addsitedir"): set(),
        }
        for node in ast.walk(tree):
            if isinstance(node, ast.Import):
                for alias in node.names:
                    if alias.name in modules:
                        modules[alias.name].add(alias.asname or alias.name)
            elif isinstance(node, ast.ImportFrom) and node.level == 0 and node.module:
                for alias in node.names:
                    key = (node.module, alias.name)
                    if key in imports:
                        imports[key].add(alias.asname or alias.name)
        imports["sys", "path"] |= _aliases(tree, modules["sys"], imports["sys", "path"])
        for node, parameters in _nodes_with_parameters(tree):
            if _edits_sys_path(node, modules, imports, parameters):
                line = getattr(node, "lineno", 1)
                found.append(PathEdit(path, line, lines[line - 1].strip()))
    return sorted(found, key=lambda edit: (str(edit.file), edit.line))
