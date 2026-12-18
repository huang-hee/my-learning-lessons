import csv
import sys
from pathlib import Path
from tempfile import TemporaryFile

# demo.py 在课目录运行，当前目录是这次要演示的代码目录。
sys.path.insert(0, str(Path.cwd()))

from orders import clean_orders  # noqa: E402

SAMPLES = Path(__file__).resolve().parent / "examples" / "samples"


def main() -> None:
    names = ("legacy.csv", "with-bom.csv", "orders.xlsx", "orders.pdf")
    with (
        TemporaryFile(mode="w+", encoding="utf-8", newline="") as accepted,
        TemporaryFile(mode="w+", encoding="utf-8", newline="") as rejected,
    ):
        counts = clean_orders((SAMPLES / name for name in names), accepted, rejected)

        print("第 ① 幕　接收的订单")
        accepted.seek(0)
        for row in csv.DictReader(accepted):
            print(row["order_id"], row["day"], row["amount"], repr(row["note"]))

        print("\n第 ② 幕　拒收定位")
        rejected.seek(0)
        for row in csv.DictReader(rejected):
            print(row["file"], row["line"], row["reason"])

        print("\n第 ③ 幕　对账")
        print(f"接收 {counts[0]} 条，拒收 {counts[1]} 条，共处理 {sum(counts)} 条")


if __name__ == "__main__":
    main()
