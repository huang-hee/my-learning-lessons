from argparse import ArgumentParser
from pathlib import Path
from tempfile import mkdtemp

from orders import clean_orders


def main() -> None:
    parser = ArgumentParser(description="把订单导出到当前目录下一次新的运行目录")
    parser.add_argument("sources", type=Path, nargs="+")
    sources = parser.parse_args().sources

    folder = Path(mkdtemp(prefix="orders-", dir=Path.cwd()))
    accepted = folder / "accepted.csv"
    rejected = folder / "rejected.csv"
    try:
        with (
            accepted.open("w", encoding="utf-8-sig", newline="") as good,
            rejected.open("w", encoding="utf-8-sig", newline="") as bad,
        ):
            written, refused = clean_orders(sources, good, bad)
    except BaseException:
        accepted.unlink(missing_ok=True)
        rejected.unlink(missing_ok=True)
        folder.rmdir()
        raise

    print(f"接收 {written} 条，拒收 {refused} 条")
    print(folder)


if __name__ == "__main__":
    main()
