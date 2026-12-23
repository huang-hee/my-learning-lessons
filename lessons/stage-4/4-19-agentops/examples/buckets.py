"""灰度分流：hash() 每次启动都不一样，sha256 不会。"""

import os
import subprocess
import sys

import use_solution  # noqa: F401
from ops import pick_version

USERS = [f"user-{number}" for number in range(10_000)]

# region hash
CODE = "print([n for n in range(1, 9) if hash(f'user-{n}') % 100 < 50])"
for seed in ("1", "2"):  # 不设这个变量时，Python 每次启动自己随机选一个
    env = {**os.environ, "PYTHONHASHSEED": seed}
    done = subprocess.run([sys.executable, "-c", CODE], env=env, capture_output=True, text=True)
    print(f"hash()，第 {seed} 次启动，分到新版的用户：{done.stdout.strip()}")
# endregion hash


# region stable
def chosen(experiment: str, percent: float) -> set[str]:
    return {user for user in USERS if pick_version(user, experiment, percent) == "new"}


ten, half = chosen("prompt-v3", 10), chosen("prompt-v3", 50)
print(f"sha256，放 10%：{len(ten)} 人，放到 50%：{len(half)} 人")
print(f"原来那 10% 里，还在新版的：{len(ten & half)} 人")
print(f"换一个实验，又被选中的：{len(ten & chosen('new-tools', 10))} 人")
# endregion stable
