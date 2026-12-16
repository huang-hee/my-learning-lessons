[project]
name = "lesson-{{slug}}"
version = "0.0.0"
description = "{{id}} {{title}}（起始代码、参考答案与判题测试）"
requires-python = ">=3.12"
dependencies = []

[dependency-groups]
# lesson-kit：判题共用的工具和 pytest 插件（记录要求、导入被测代码、三段式说明）；
# pytest-timeout 是判题测试卡死时的兜底
dev = [
  "lesson-kit",
  "mypy==2.4.1",
  "pytest==9.2.0",
  "pytest-timeout==2.4.0",
  "ruff==0.17.7",
]

[tool.uv]
# 课程目录只是一组脚本，不打包安装
package = false

[tool.uv.sources]
# 以可编辑方式安装仓库里的 lesson-kit：改了它的代码，课程不用重新锁定、重新安装
lesson-kit = { path = "../../../packages/lesson-kit-py", editable = true }

[tool.pytest.ini_options]
pythonpath = ["."]
# 兜底时限：超时后 POSIX 上只结束这一条用例，Windows 上 pytest-timeout 会直接结束整个测试进程。
# 会卡住的调用用 lesson_kit 的 call_within / await_within 限时，几秒内就给出说明
timeout = 10

# pnpm lint:py 会跑 mypy。起始代码和参考答案的模块同名，不能放进同一次检查，这里只查参考答案和判题测试
[tool.mypy]
strict = true
files = ["solution", "tests"]

[tool.ruff]
line-length = 100
target-version = "py312"

[tool.ruff.lint]
select = ["E", "F", "I", "B", "UP"]
