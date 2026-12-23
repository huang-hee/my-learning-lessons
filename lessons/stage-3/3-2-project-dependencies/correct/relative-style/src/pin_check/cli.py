import argparse
import sys

from .rules import find_unpinned, load


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(prog="pin-check", description="列出没写死版本的依赖")
    parser.add_argument("path", nargs="?", default="pyproject.toml")
    path = parser.parse_args(argv).path
    found = find_unpinned(load(path))
    for where, requirement in found:
        print(f"{where}: {requirement}", file=sys.stderr)
    print("全部写死" if not found else f"{len(found)} 个没写死")
    return int(bool(found))
