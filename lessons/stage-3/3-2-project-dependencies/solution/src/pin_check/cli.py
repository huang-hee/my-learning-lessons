"""命令行入口：pin-check [pyproject.toml 的路径]"""

import sys

from pin_check.rules import find_unpinned, load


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


if __name__ == "__main__":
    sys.exit(main())
