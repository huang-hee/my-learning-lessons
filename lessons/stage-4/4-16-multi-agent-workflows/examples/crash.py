"""发布到一半，进程没了：重新启动之后，从存下来的运行接着处理。不请求模型。"""

import asyncio
import os
import subprocess
import sys
import tempfile
from pathlib import Path

import use_solution  # noqa: F401
from engine import run_graph
from graph import Event, decide, dump_run, load_run, recover, retry, start_run
from show_graph import REPORT, TYPES


def ignore(event: Event) -> None:
    pass


# region before
async def before(store: Path) -> None:
    """第一个进程：每来一个事件就先把整份运行存下来。"""
    run = start_run(REPORT, {"request": {"topic": "差旅报销", "mode": "compare"}})

    def save(event: Event) -> None:
        store.write_text(dump_run(run), encoding="utf-8")
        if event["type"] == "node.started" and event["data"]["node_id"] == "publish":
            print("  公告正要发出去，进程没了", flush=True)
            os._exit(1)

    await run_graph(run, REPORT, TYPES, save)
    print(f"  停在 {run.status}，等人点同意")
    decide(run, "review", True, save)
    await run_graph(run, REPORT, TYPES, save)


# endregion before


# region after
async def after(store: Path) -> None:
    """第二个进程：读出来，先弄清停在哪里。"""
    run = load_run(store.read_text(encoding="utf-8"))
    print(f"  存下来的 {run.status}，publish 是 {run.nodes['publish'].status}")
    recover(run, REPORT, TYPES, ignore)
    print(f"  恢复之后 {run.status}，publish 的错误是 {run.nodes['publish'].error}")
    try:
        retry(run, [])
    except ValueError as error:
        print(f"  直接重试：{error}")

    checked = {"publish": {"receipt": "公告板上查到了"}}  # 人去公告板看过，已经发出去了
    fixed = retry(run, [], checked, workflow=REPORT, types=TYPES)  # 顺便核对填的端口对不对
    again = await run_graph(fixed, REPORT, TYPES, ignore)
    print(f"  核对之后重试：{again.status}，输出 {again.output}")
    print(f"  重试的是同一版定义：{again.workflow_version == run.workflow_version}")


# endregion after


if __name__ == "__main__":
    if len(sys.argv) > 1:
        asyncio.run(before(Path(sys.argv[1])))
    else:
        with tempfile.TemporaryDirectory() as folder:
            store = Path(folder) / "run.json"
            print("第一个进程", flush=True)
            subprocess.run([sys.executable, __file__, str(store)], check=False)
            print("第二个进程")
            asyncio.run(after(store))
