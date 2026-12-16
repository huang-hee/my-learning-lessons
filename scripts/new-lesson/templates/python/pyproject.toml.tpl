[project]
name = "lesson-{{slug}}"
version = "0.0.0"
description = "{{id}} {{title}}（起始代码、参考答案与判题测试）"
requires-python = ">=3.12"
dependencies = []

[dependency-groups]
# pytest-timeout 是判题测试卡死时的兜底
dev = ["pytest==9.2.0", "pytest-timeout==2.4.0", "ruff==0.17.7"]

[tool.uv]
# 课程目录只是一组脚本，不打包安装
package = false

[tool.pytest.ini_options]
pythonpath = ["."]
# 兜底时限：超时后 POSIX 上只结束这一条用例，Windows 上 pytest-timeout 会直接结束整个测试进程
timeout = 10

[tool.ruff]
line-length = 100
target-version = "py312"

[tool.ruff.lint]
select = ["E", "F", "I", "B", "UP"]
