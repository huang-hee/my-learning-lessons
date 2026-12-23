import csv
from pathlib import Path

SAMPLES = Path(__file__).with_name("samples")


# region compare
def notes(path: Path, encoding: str) -> str:
    try:
        with path.open(encoding=encoding, newline="") as source:
            return "、".join(row["note"] for row in csv.DictReader(source))
    except UnicodeDecodeError as error:
        return f"解码失败，{error.reason}"


for name in ("no-bom.csv", "legacy.csv", "coal.csv"):
    for encoding in ("utf-8", "gb18030"):
        print(name, encoding, "→", repr(notes(SAMPLES / name, encoding)))
# endregion compare
