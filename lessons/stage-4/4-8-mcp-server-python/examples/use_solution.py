"""让示例能直接用参考答案里的 reports_server，也能导入 examples 包。"""

import sys
from pathlib import Path

LESSON = Path(__file__).resolve().parents[1]
sys.path[:0] = [str(LESSON), str(LESSON / "solution")]
