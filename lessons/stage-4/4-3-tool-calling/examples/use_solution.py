"""让示例能直接用参考答案里的 round_tools。"""

import importlib
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "solution"))
round_tools = importlib.import_module("round_tools")
