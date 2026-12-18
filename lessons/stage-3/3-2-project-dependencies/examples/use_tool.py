"""导入 tool.py。运行：uv run python -m examples.use_tool"""

# region use
from examples import tool

print("导入完成，tool.main 没有自动执行：", tool.main.__name__)
# endregion use
