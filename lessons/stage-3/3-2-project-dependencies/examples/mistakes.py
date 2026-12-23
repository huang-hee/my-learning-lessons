"""「常见错误」里的几种写法：把参考答案的副本逐个改坏，看会报什么。

运行：uv run python -m examples.mistakes
"""

import sys
import tempfile

from lesson_support.scratch import edit, scratch, sh

print("① 靠当前目录导入")
# region cwd-import
with scratch("starter") as project, tempfile.TemporaryDirectory() as elsewhere:
    sh("python scripts/check_pins.py samples/demo-project.toml", project, tail=1)
    script = (project / "scripts/check_pins.py").as_posix()
    sh(f"python {script} pyproject.toml", elsewhere, tail=1)
# endregion cwd-import

print("\n② 漏写运行依赖")
with scratch("solution") as project:
    # region missing-dependency
    edit(project / "pyproject.toml", 'dependencies = ["packaging==26.4"]', "dependencies = []")
    sh("uv run pin-check", project)
    sh("uv sync --no-default-groups", project)
    sh("uv run --no-default-groups pin-check", project, tail=1)
    # endregion missing-dependency

print("\n③ 改了依赖，没有重新锁定")
with scratch("solution") as project:
    # region stale-lock
    edit(project / "pyproject.toml", "packaging==26.4", "packaging>=26")
    sh("uv lock --check", project)
    # endregion stale-lock

print("\n④ 没写 [build-system]")
with scratch("solution") as project:
    # region no-build-system
    edit(
        project / "pyproject.toml",
        '[build-system]\nrequires = ["uv_build>=0.13.8,<0.14.0"]\nbuild-backend = "uv_build"\n',
        "",
    )
    sh("uv sync", project)
    sh("uv run pin-check", project)
    # endregion no-build-system

print("\n⑤ requires-python 的下限写高了")
with scratch("solution") as project:
    # region python-too-high
    minor = sys.version_info.minor
    # 写得比这台机器的 Python 高一个小版本，相当于同事的 Python 比你的低
    edit(project / "pyproject.toml", '">=3.12"', f'">=3.{minor + 1}"')
    sh(f"uv sync --python 3.{minor}", project)
    # endregion python-too-high

print("\n⑥ 测试里没有断言")
with scratch("solution") as project:
    # region empty-test
    (project / "tests/test_rules.py").write_text(
        "from pin_check.rules import is_pinned\n\n\n"
        "def test_is_pinned():\n"
        '    is_pinned("httpx==0.29.0")\n',
        encoding="utf-8",
    )
    edit(project / "src/pin_check/rules.py", "len(specifiers) == 1", "len(specifiers) != 1")
    sh("uv run pytest -q", project, tail=1)
    # endregion empty-test
