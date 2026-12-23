"""让示例能直接用参考答案里的 compact 和它用到的模块。"""

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "solution"))
