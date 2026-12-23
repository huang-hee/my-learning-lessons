"""3.2 判题：把散装脚本改成换个地方也能跑的项目。docstring 第一行就是判题输出里的要求。"""

import re
from pathlib import Path
from typing import Any

import pytest
from lesson_kit import explain
from packaging.requirements import InvalidRequirement, Requirement
from packaging.specifiers import SpecifierSet
from packaging.utils import canonicalize_name

from lesson_support.broken import (
    LOOSE_AS_PINNED,
    PINNED_AS_LOOSE,
    RULE,
    Breakage,
    broken,
    find_rule,
)
from lesson_support.checker import Checker, shown
from lesson_support.project import (
    COMMAND,
    PACKAGE,
    TESTS_TIMEOUT,
    python_problem,
    run,
    sys_path_edits,
    venv_command,
)

DEV_TOOLS = ("pytest", "ruff")
# 判题自己准备的 pyproject.toml：范围、通配符、没写版本的都有，只有一个写死了
SAMPLE = """
[project]
name = "sample"
version = "0.1.0"
dependencies = ["packaging==26.4", "httpx>=0.28", "pydantic>=2,<3"]

[dependency-groups]
dev = ["ruff", "mypy==2.*"]
"""
UNPINNED = """
[project]
name = "other-project"
version = "0.1.0"
dependencies = ["anyio>=4"]
"""
PINNED = """
[project]
name = "sample"
version = "0.1.0"
dependencies = ["packaging==26.4"]
"""


def requirements(items: object) -> list[Requirement]:
    """读出一组依赖；{include-group = …} 和写错的跳过。"""
    found: list[Requirement] = []
    for item in items if isinstance(items, list) else []:
        if isinstance(item, str):
            try:
                found.append(Requirement(item))
            except InvalidRequirement:
                continue
    return found


def names(items: object) -> set[str]:
    return {canonicalize_name(item.name) for item in requirements(items)}


def group_names(data: dict[str, Any], group: str, seen: frozenset[str] = frozenset()) -> set[str]:
    """依赖组里的包名，{include-group = "…"} 引用的组也算进去。"""
    groups = data.get("dependency-groups", {})
    items = groups.get(group, []) if isinstance(groups, dict) else []
    found = names(items)
    for item in items if isinstance(items, list) else []:
        if isinstance(item, dict) and isinstance(item.get("include-group"), str):
            included = item["include-group"]
            if included not in seen:
                found |= group_names(data, included, seen | {group})
    return found


def test_declares_python_and_dependency(checker: Checker) -> None:
    """pyproject.toml 写明 Python 版本要求（3.12 起）并把运行依赖 packaging 固定在 26.4"""
    data = checker.pyproject()
    problem = python_problem(data)
    if problem is not None:
        raise AssertionError(problem)
    runtime = requirements(data.get("project", {}).get("dependencies"))
    packaging = [item for item in runtime if canonicalize_name(item.name) == "packaging"]
    pins = (SpecifierSet("==26.4"), SpecifierSet("===26.4"))
    if not any(
        item.marker is None
        and item.url is None
        and len(item.specifier) == 1
        and item.specifier in pins
        for item in packaging
    ):
        raise AssertionError(
            explain(
                "[project] 的 dependencies 要直接写明 packaging，并用一条等号约束固定版本："
                "工具运行时会导入它，锁文件里有这个包也不能代替直接声明",
                expected='dependencies 中有 "packaging==26.4"',
                actual=", ".join(str(item) for item in runtime) or "dependencies 里没有包",
            )
        )


def test_dev_tools_in_group(checker: Checker) -> None:
    """pytest、ruff 写在开发依赖组 dev 里，不在运行依赖里"""
    data = checker.pyproject()
    runtime = names(data.get("project", {}).get("dependencies"))
    leaked = [tool for tool in DEV_TOOLS if tool in runtime]
    if leaked:
        raise AssertionError(
            explain(
                f"{'、'.join(leaked)} 写进了 [project] 的 dependencies：别人安装 pin-check 时"
                "也会被装上，它们只是开发时用的工具",
                expected='[dependency-groups] 里 dev = ["pytest==…", "ruff==…"]',
                actual=f"dependencies 里有 {'、'.join(leaked)}",
            )
        )
    dev = group_names(data, "dev")
    missing = [tool for tool in DEV_TOOLS if tool not in dev]
    if missing:
        raise AssertionError(
            explain(
                f"开发依赖组 dev 里没有 {'、'.join(missing)}：用 --group dev 安装开发工具时，"
                "写在别的组或没写，环境里就没有这些工具",
                expected='[dependency-groups] 里 dev = ["pytest==…", "ruff==…"]',
                actual=f"dev 组里有：{', '.join(sorted(dev)) or '（没有 dev 组）'}",
            )
        )


def test_src_layout(checker: Checker) -> None:
    """代码放在 src/pin_check 包里，导入不靠改 sys.path"""
    package = checker.target / "src" / PACKAGE
    if not (package / "__init__.py").is_file():
        existing = sorted(
            path.relative_to(checker.target).as_posix()
            for path in checker.target.glob("**/*.py")
            if ".venv" not in path.parts
        )
        raise AssertionError(
            explain(
                f"{shown(checker.target)} 里还没有 src/{PACKAGE}/__init__.py："
                f"代码要放进 src 目录下的 {PACKAGE} 包",
                expected=f"src/{PACKAGE}/__init__.py、src/{PACKAGE}/cli.py 等",
                actual=f"现有的 .py 文件：{', '.join(existing[:6]) or '（没有）'}",
            )
        )
    edits = sys_path_edits(checker.target)
    if edits:
        first = edits[0]
        raise AssertionError(
            explain(
                "代码里还在改 sys.path：导入能不能成功取决于从哪个目录运行。"
                "装好的包不需要改 sys.path，同一个包里的模块写成 from pin_check.rules import …",
                expected="不改 sys.path",
                actual=f"{shown(first.file)} 第 {first.line} 行：{first.code}",
            )
        )


def test_lock_matches(checker: Checker) -> None:
    """uv.lock 和 pyproject.toml 一致"""
    checker.lock()


def test_clean_install(checker: Checker) -> None:
    """换一个目录、只按 uv.lock 装运行依赖，能装好"""
    checker.installed(dev=False)


def raised_at(stderr: str) -> str:
    """Traceback 里最后一处学习者自己的代码，写成项目里的路径和行号；没有时返回空字符串。"""
    frames = re.findall(rf'File "[^"]*[/\\]{PACKAGE}[/\\]([^"]+)", line (\d+)', stderr)
    if not frames:
        return ""
    file, line = frames[-1]
    return f"（src/{PACKAGE}/{file.replace(chr(92), '/')} 第 {line} 行）"


def run_command(command: Path, args: list[str], cwd: Path) -> tuple[int, str]:
    result = run([str(command), *args], cwd=cwd, shown=" ".join([COMMAND, *args]))
    if "SyntaxError" in result.stderr and "Traceback" not in result.stderr:
        # 出错的是 uv 按 [project.scripts] 生成的入口文件，学习者的代码还没开始运行
        lines = [line.strip() for line in result.stderr.splitlines()]
        code = next((line for line in lines if line.startswith(("from ", "import "))), "")
        raise AssertionError(
            explain(
                "[project.scripts] 的入口写错了，按它生成的命令有语法错误。等号右边写的是导入名，"
                f'不是项目名：- 要换成 _，写成 {COMMAND} = "{PACKAGE}.cli:main"',
                expected=f"入口文件里是 from {PACKAGE}.cli import main",
                actual=code or result.first_error(),
            )
        )
    if result.returncode not in (0, 1) or "Traceback" in result.stderr:
        error = result.first_error()
        hint = ""
        if "No module named" in error:
            hint = (
                "：干净的环境里缺这个模块，运行依赖没写全，或者导入写成了只在项目根目录才成立的形式"
            )
        raise AssertionError(
            explain(
                f"在另一个目录里运行 {result.command} 出错了{hint}",
                expected="正常输出检查结果，退出码 0 或 1",
                actual=error + raised_at(result.stderr),
            )
        )
    return result.returncode, "\n".join((result.stdout, result.stderr))


def test_command_runs_anywhere(checker: Checker) -> None:
    """装好后 pin-check 命令在任意目录都能运行，结果正确"""
    project = checker.installed(dev=False)
    command = venv_command(project, COMMAND)
    if not command.exists():
        skipped = "Skipping installation of entry points" in checker.sync_results[False].stderr
        raise AssertionError(
            explain(
                (
                    "项目没有被打包安装，[project.scripts] 不会生效：pyproject.toml 里还要写 "
                    "[build-system]"
                )
                if skipped
                else f"装好的环境里没有 {COMMAND} 命令：pyproject.toml 的 [project.scripts] 里要写 "
                f'{COMMAND} = "{PACKAGE}.cli:main"',
                expected=f"环境里有 {COMMAND} 命令",
                actual="没有",
            )
        )
    elsewhere = checker.workdir / "elsewhere"
    (elsewhere / "pinned").mkdir(parents=True)
    (elsewhere / "sample.toml").write_text(SAMPLE, encoding="utf-8")
    (elsewhere / "pyproject.toml").write_text(UNPINNED, encoding="utf-8")
    (elsewhere / "pinned" / "pyproject.toml").write_text(PINNED, encoding="utf-8")

    code, output = run_command(command, ["sample.toml"], elsewhere)
    loose = ("httpx>=0.28", "pydantic", "ruff", "mypy")
    missing = [text for text in loose if text not in output]
    if code != 1 or missing or "packaging==26.4" in output:
        raise AssertionError(
            explain(
                f"在另一个目录里运行 {COMMAND} sample.toml：httpx>=0.28、pydantic>=2,<3、ruff、"
                "mypy==2.* 都没写死版本，要列出来并以退出码 1 结束；"
                "packaging==26.4 写死了，不该列出",
                expected="列出 httpx>=0.28、pydantic>=2,<3、ruff、mypy==2.*，退出码 1",
                actual=(f"漏了 {'、'.join(missing)}；" if missing else "")
                + f"退出码 {code}，输出：{output.strip()[:200]}",
            )
        )
    code, output = run_command(command, [], elsewhere)
    if code != 1 or "anyio>=4" not in output:
        raise AssertionError(
            explain(
                f"在另一个目录里运行 {COMMAND}（不带参数）："
                "应当检查当前目录的 pyproject.toml，里面的 anyio>=4 没写死版本",
                expected="列出 anyio>=4，退出码 1",
                actual=f"退出码 {code}，输出：{output.strip()[:200]}",
            )
        )
    code, output = run_command(command, [], elsewhere / "pinned")
    if code != 0:
        raise AssertionError(
            explain(
                f"在一个依赖都写死了版本的项目目录里运行 {COMMAND}（不带参数，检查当前目录的 "
                "pyproject.toml）",
                expected="退出码 0",
                actual=f"退出码 {code}，输出：{output.strip()[:200]}",
            )
        )


@pytest.mark.timeout(110)
def test_dev_tools_work(checker: Checker) -> None:
    """项目自带的测试能跑通，能发现 is_pinned 把写死和没写死的判反；ruff check 没有报错"""
    project = checker.installed(dev=True)
    python = venv_command(project, "python")
    pytest_command = [str(python), "-m", "pytest", "-q", "-p", "no:cacheprovider"]
    tests = run(pytest_command, cwd=project, seconds=TESTS_TIMEOUT)
    if tests.timed_out:
        raise AssertionError(
            explain(
                f"项目自带的测试跑了 {TESTS_TIMEOUT:g} 秒还没结束：检查测试里有没有很长的 sleep、"
                "死循环，或者在等输入。判断版本写法的测试不用等待",
                expected=f"全部测试在 {TESTS_TIMEOUT:g} 秒内跑完",
                actual="没有跑完",
            )
        )
    lines = [line for line in tests.stdout.strip().splitlines() if line.strip()]
    if tests.returncode == 5:
        raise AssertionError(
            explain(
                "pytest 没有找到测试：在 tests 目录里写 test_ 开头的文件和函数",
                expected="至少一条测试，全部通过",
                actual=lines[-1] if lines else "no tests ran",
            )
        )
    if tests.returncode != 0:
        output = lines + tests.stderr.strip().splitlines()
        missing = [line for line in output if "No module named" in line]
        failed = [line for line in lines if line.startswith(("FAILED ", "ERROR "))]
        note = "在干净的环境里运行项目自带的测试，没有全部通过"
        if any("No module named pytest" in line for line in missing):
            note = "装上 dev 组之后环境里还是没有 pytest：它要写在 [dependency-groups] 的 dev 里"
            missing = ["No module named pytest"]
        elif any(PACKAGE in line for line in missing):
            note += f"：测试导入不了 {PACKAGE}，项目本身没有装进环境，检查 [build-system]"
        elif missing:
            note += "：缺模块，检查依赖写进了哪一组"
        reasons = missing or failed or lines or [tests.first_error()]
        raise AssertionError(
            explain(
                note,
                expected="全部通过",
                actual=reasons[-1].removeprefix("E   "),
            )
        )
    if not venv_command(project, "ruff").exists():
        raise AssertionError(
            explain(
                "装上 dev 组之后环境里没有 ruff：它要写在 [dependency-groups] 的 dev 里",
                expected="环境里有 ruff 命令",
                actual="没有",
            )
        )
    ruff = run([str(venv_command(project, "ruff")), "check", "."], cwd=project, shown="ruff check")
    if not ruff.ok:
        found = [line for line in ruff.stdout.splitlines() if line.strip()]
        raise AssertionError(
            explain(
                "ruff check 报了问题：在练习目录里运行 uv run ruff check 查看，"
                "uv run ruff check --fix 能自动修一部分",
                expected="ruff check 没有报错",
                actual=found[0] if found else ruff.first_error(),
            )
        )
    check_tests_notice(project, pytest_command)


def check_tests_notice(project: Path, pytest_command: list[str]) -> None:
    """把 is_pinned 换成有错的版本，重跑学习者的测试：写死的、没写死的各判错一次，都要被发现。"""
    path = find_rule(project / "src" / PACKAGE)
    if path is None:
        raise AssertionError(
            explain(
                f"src/{PACKAGE} 的模块顶层找不到 {RULE} 函数。判题要把它换成几种有错的版本，看你的"
                f"测试能不能发现，所以要保留 {RULE}(text) 这个函数，不要改名，也不要改成类的方法",
                expected=f"src/{PACKAGE}/rules.py 里有 def {RULE}(text: str) -> bool",
                actual="没有",
            )
        )

    def noticed(breakage: Breakage) -> bool:
        with broken(path, breakage):
            return not run([*pytest_command, "-x"], cwd=project, seconds=TESTS_TIMEOUT).ok

    if not noticed(PINNED_AS_LOOSE):
        raise AssertionError(
            explain(
                f"{RULE} 把写死版本的依赖判成没写死时，项目自带的测试还是全部通过。"
                f'补上断言，如 assert {RULE}("{PINNED_AS_LOOSE.example}")',
                expected="这时至少一条测试不通过",
                actual="全部通过",
            )
        )
    if not any(map(noticed, LOOSE_AS_PINNED)):
        cases = "、".join(f'{RULE}("{item.example}")' for item in LOOSE_AS_PINNED)
        raise AssertionError(
            explain(
                f"{RULE} 把没写死版本的依赖也判成写死时，项目自带的测试还是全部通过。"
                f"补上断言，这些都应当是 False：{cases}",
                expected="这时至少一条测试不通过",
                actual="全部通过",
            )
        )
