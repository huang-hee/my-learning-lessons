"""模型给的标题当成数据，放进网页、SQL、命令行和文件路径。每处先拼接，再用正确的写法。"""

import html
import sqlite3
import subprocess
import sys
from pathlib import Path
from tempfile import TemporaryDirectory

# region html
MODEL_HTML = "周报<img src=x onerror=alert(1)>"


def to_html() -> None:
    print("网页　拼接：", f"<h1>{MODEL_HTML}</h1>")
    print("网页　转义：", f"<h1>{html.escape(MODEL_HTML)}</h1>")


# endregion html


# region sql
MODEL_NAME = "周报' OR '1'='1"


def to_sql() -> None:
    database = sqlite3.connect(":memory:")
    database.execute("CREATE TABLE notes (title TEXT)")
    database.executemany("INSERT INTO notes VALUES (?)", [("周报",), ("工资表",)])
    joined = database.execute(f"SELECT title FROM notes WHERE title = '{MODEL_NAME}'").fetchall()
    bound = database.execute("SELECT title FROM notes WHERE title = ?", (MODEL_NAME,)).fetchall()
    database.close()
    print("SQL　拼接：", joined)
    print("SQL　参数：", bound)


# endregion sql


# region command
MODEL_TITLE = "周报; echo 第二条命令也执行了"
PRINT_ARGUMENTS = [sys.executable, "-c", "import sys; print(sys.argv[1:])"]


def to_command() -> None:
    joined = subprocess.run(f"echo {MODEL_TITLE}", shell=True, capture_output=True, text=True)
    listed = subprocess.run([*PRINT_ARGUMENTS, MODEL_TITLE], capture_output=True, text=True)
    print("命令　拼接：", joined.stdout.splitlines())
    print("命令　列表：", listed.stdout.strip())


# endregion command


# region path
def inside(folder: Path, name: str) -> bool:
    return (folder / name).resolve().is_relative_to(folder.resolve())


def to_path() -> None:
    with TemporaryDirectory() as root:
        folder = Path(root) / "exports"
        for name in ("周报.md", "../设置.json", "/tmp/设置.json"):
            by_text = str(folder / name).startswith(str(folder))
            print(f"路径　{name}　比较开头 {by_text}　解析后再比 {inside(folder, name)}")


# endregion path


if __name__ == "__main__":
    to_html()
    to_sql()
    to_command()
    to_path()
