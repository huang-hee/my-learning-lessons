"""让示例能直接用参考答案里的模块和两份 Skill。"""

import sys
from pathlib import Path

SOLUTION = Path(__file__).resolve().parents[1] / "solution"
SKILLS = SOLUTION / "skills"
sys.path.insert(0, str(SOLUTION))
