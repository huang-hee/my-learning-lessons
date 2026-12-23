"""平时最常用的 uv 命令，在参考答案的一份副本里依次运行。

运行：uv run python -m examples.daily_uv
"""

from lesson_support.scratch import edit, empty_project, scratch, sh

with scratch("solution") as project:
    pyproject = project / "pyproject.toml"
    sh("uv sync", project, quiet=True)

    print("① 谁带进来的")
    # region tree
    sh("uv tree", project)
    sh("uv tree --invert --package pygments", project)
    # endregion tree

    print("\n② 加一个包，再删掉")
    # region add
    sh("uv add --dev mypy==2.4.1", project)
    # endregion add
    print("".join(line for line in pyproject.open(encoding="utf-8") if "mypy" in line), end="")
    sh("uv remove --dev mypy", project)

    print("\n③ 改了 pyproject.toml，没有重新锁定")
    edit(pyproject, '"ruff==0.17.7"', '"ruff==0.17.7", "mypy==2.4.1"')
    sh("uv lock --check", project)
    sh("uv run --locked pin-check", project)
    sh("uv run --frozen pin-check", project)
    sh("uv run pin-check", project)
    sh("uv lock --check", project)

# region upgrade
OLD = """
[project]
name = "upgrade"
version = "0.1.0"
requires-python = ">=3.12"
dependencies = ["packaging==26.3"]
"""
print("\n④ 放宽要求不等于升级")
with empty_project(OLD) as project:
    sh("uv lock", project, quiet=True)
    edit(project / "pyproject.toml", "==26.3", ">=26.3")
    sh("uv lock", project)
    sh("uv tree --frozen", project)
    sh("uv lock --upgrade-package packaging", project)
    sh("uv tree --frozen", project)
# endregion upgrade
