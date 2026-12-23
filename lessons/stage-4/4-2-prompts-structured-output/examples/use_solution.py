"""让示例能直接用参考答案里的 ticket_router。"""

import importlib
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "solution"))
ticket_router = importlib.import_module("ticket_router")
