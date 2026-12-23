import sys
import tomllib

from .rules import find_unpinned


def main():
    path = "pyproject.toml" if len(sys.argv) == 1 else sys.argv[1]
    with open(path, "rb") as file:
        found = list(find_unpinned(tomllib.load(file)))
    for where, item in found:
        print(where, item)
    return 1 if found else 0
