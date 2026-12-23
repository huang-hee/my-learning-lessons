"""让示例能直接用参考答案里的 gateway 和 office。"""

import importlib
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "solution"))
gateway = importlib.import_module("gateway")
office = importlib.import_module("office")
