import sys
from pathlib import Path

from pin_check.rules import Report


def main() -> None:
    path = [*sys.argv[1:], "pyproject.toml"][0]
    lines = Report(Path(path)).lines()
    print(*lines, sep="\n")
    sys.exit(1 if lines else 0)
