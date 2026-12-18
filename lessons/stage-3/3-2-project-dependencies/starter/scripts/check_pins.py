"""检查 pyproject.toml 里的依赖有没有写死版本。

用法：在项目根目录运行 python scripts/check_pins.py [pyproject.toml 的路径]
"""

import sys

sys.path.insert(0, ".")  # 让脚本找到项目根目录下的 pin_rules.py

from pin_rules import find_unpinned, load


def main() -> int:
    path = sys.argv[1] if len(sys.argv) > 1 else "pyproject.toml"
    found = find_unpinned(load(path))
    if not found:
        print(f"{path}：依赖都写死了版本")
        return 0
    print(f"{path}：{len(found)} 个依赖没有写死版本")
    for where, requirement in found:
        print(f"  {requirement:<28}（{where}）")
    return 1


sys.exit(main())
