"""编号拼进 SQL，和编号作为参数传进去，差别有多大。"""

import sqlite3
from pathlib import Path
from tempfile import TemporaryDirectory

import use_solution  # noqa: F401
from reports_server import open_reports_db

from examples.sample_data import seed_reports


# region sql
def joined(conn: sqlite3.Connection, owner: str, report_id: str) -> list[tuple[object, ...]]:
    where = f"owner = '{owner}' AND report_id = '{report_id}'"
    sql = f"SELECT owner, report_id FROM reports WHERE {where}"
    return conn.execute(sql).fetchall()


def bound(conn: sqlite3.Connection, owner: str, report_id: str) -> list[tuple[object, ...]]:
    sql = "SELECT owner, report_id FROM reports WHERE owner = ? AND report_id = ?"
    return conn.execute(sql, (owner, report_id)).fetchall()


# endregion sql


def main() -> None:
    with TemporaryDirectory() as scratch:
        path = Path(scratch) / "demo.sqlite"
        seed_reports(path)
        conn = open_reports_db(path)
        for report_id in ("BX'08", "x' OR '1'='1"):
            print(f"编号是 {report_id}")
            for title, query in (("拼接", joined), ("绑定", bound)):
                try:
                    print(f"  {title}：{query(conn, 'xiaolin', report_id)}")
                except sqlite3.Error as error:
                    print(f"  {title}：{error}")
        conn.close()


if __name__ == "__main__":
    main()
