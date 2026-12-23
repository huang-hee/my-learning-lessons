"""让示例能直接用参考答案里的 workflow、graph、engine，和课程目录里的几个角色。"""

import sys
from pathlib import Path

LESSON = Path(__file__).resolve().parents[1]
sys.path[:0] = [str(LESSON / "solution"), str(LESSON)]
