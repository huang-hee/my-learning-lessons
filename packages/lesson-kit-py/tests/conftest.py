"""lesson-kit 自己的测试。

判题插件随本包自动加载；这里的测试不是课程，被测代码目录指向 tests/fixtures/learner。
"""

import os
from pathlib import Path

LEARNER = Path(__file__).resolve().parent / "fixtures" / "learner"
os.environ["LESSON_TARGET"] = str(LEARNER)
