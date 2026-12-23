"""让示例能直接用参考答案里的模块，和 4.4 的模型连接。"""

import sys
from pathlib import Path

LESSON = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(LESSON / "solution"))
sys.path.append(str(LESSON.parent / "4-4-agent-loop" / "solution"))
