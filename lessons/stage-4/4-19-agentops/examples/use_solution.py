"""让示例能导入参考答案里的模块。demo.py 看学习者的代码时，由 LESSON_TARGET 指到练习目录。"""

import os
import sys
from pathlib import Path

SOLUTION = Path(__file__).resolve().parents[1] / "solution"
sys.path.insert(0, os.environ.get("LESSON_TARGET") or str(SOLUTION))
