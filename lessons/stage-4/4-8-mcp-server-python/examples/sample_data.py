"""演示用的虚构报销单。只有造数据的进程会写库。"""

import sqlite3
from contextlib import closing
from pathlib import Path


# region seed
def seed_reports(db_path: Path) -> None:
    with closing(sqlite3.connect(db_path)) as conn, conn:
        conn.execute(
            """CREATE TABLE reports (
                owner TEXT NOT NULL,
                report_id TEXT NOT NULL,
                status TEXT NOT NULL,
                total_cents INTEGER NOT NULL,
                internal_note TEXT NOT NULL,
                PRIMARY KEY (owner, report_id)
            )"""
        )
        conn.executemany(
            "INSERT INTO reports VALUES (?, ?, ?, ?, ?)",
            [
                ("xiaolin", "BX-07", "待审核", 23500, "练习内部备注"),
                ("xiaolin", "BX'08", "已通过", 8500, "带引号的编号"),
                ("xiaoyu", "BX-07", "已通过", 6100, "另一位使用者"),
                ("xiaoyu", "BX-09", "待支付", 4500, "另一位使用者"),
            ],
        )


# endregion seed
