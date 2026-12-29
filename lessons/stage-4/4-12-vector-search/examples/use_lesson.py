"""让示例能导入课程目录里的公用模块；检索代码默认用参考答案，LESSON_TARGET 可以换成自己的。"""

import os
import sys
from pathlib import Path

LESSON = Path(__file__).resolve().parents[1]
TARGET = Path(os.environ.get("LESSON_TARGET", LESSON / "solution")).resolve()
sys.path[:0] = [str(LESSON), str(TARGET)]
