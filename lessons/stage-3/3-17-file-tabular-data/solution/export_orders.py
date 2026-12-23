from argparse import ArgumentParser
from pathlib import Path
from tempfile import mkdtemp

from orders import clean_orders


def main() -> None:
    parser = ArgumentParser(description="把订单导出到当前目录下一次新的运行目录")
    parser.add_argument("sources", type=Path, nargs="+")
    parser.add_argument(
        "--encoding",
        action="append",
        default=[],
        metavar="文件名=编码",
        help="给某份 CSV 指定编码，例如 --encoding shop.csv=utf-8，可以写多次",
    )
    options = parser.parse_args()
    if any("=" not in item for item in options.encoding):
        parser.error("--encoding 要写成 文件名=编码，例如 shop.csv=utf-8")
    encodings = dict(item.split("=", 1) for item in options.encoding)
    unknown = encodings.keys() - {source.name for source in options.sources}
    if unknown:
        parser.error(f"--encoding 里的 {'、'.join(sorted(unknown))} 不在这批文件里，请核对文件名")

    folder = Path(mkdtemp(prefix="orders-", dir=Path.cwd()))
    accepted = folder / "accepted.csv"
    rejected = folder / "rejected.csv"
    try:
        with (
            accepted.open("w", encoding="utf-8-sig", newline="") as good,
            rejected.open("w", encoding="utf-8-sig", newline="") as bad,
        ):
            written, refused = clean_orders(options.sources, good, bad, encodings=encodings)
    except BaseException as error:
        accepted.unlink(missing_ok=True)
        rejected.unlink(missing_ok=True)
        folder.rmdir()
        if isinstance(error, ValueError):
            raise SystemExit(f"这批没有导出。{error}") from error
        raise

    print(f"接收 {written} 条，拒收 {refused} 条")
    print(folder)


if __name__ == "__main__":
    main()
