"""同一个环境里一个包只能有一个版本：要求冲突时，uv 在锁定时就报错；怎样强制覆盖某个要求。

运行：uv run python -m examples.conflict
"""

from lesson_support.scratch import empty_project, sh

# region conflict
PYPROJECT = """
[project]
name = "conflict"
version = "0.1.0"
requires-python = ">=3.12"
dependencies = ["pytest==9.2.0", "pluggy<1.0"]
"""
# endregion conflict

# region override
OVERRIDE = """
[tool.uv]
override-dependencies = ["pluggy==1.7.0"]
"""
# endregion override

print("① 两个要求没有交集")
with empty_project(PYPROJECT) as project:
    sh("uv lock", project)

print("\n② 加上 override-dependencies")
with empty_project(PYPROJECT + OVERRIDE) as project:
    sh("uv lock", project)
    sh("uv tree --package pytest", project)
