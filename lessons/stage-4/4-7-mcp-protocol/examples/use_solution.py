"""让示例能直接用参考答案里的 server、transport、probe。"""

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "solution"))
