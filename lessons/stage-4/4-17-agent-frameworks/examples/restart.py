"""等人批准时重启一次，发送到一半再重启一次：手写版和框架版各怎么接着做。不请求模型。"""

import json
import os
import subprocess
import sys
import tempfile
from pathlib import Path

import use_solution  # noqa: F401
from file_saver import FileSaver
from graph_notice import build_notice_graph
from graph_notice import resume_notice as resume_graph
from graph_notice import start_notice as start_graph
from manual_notice import resume_notice, start_notice


def read(topic: str) -> str:
    print("    查制度")
    return "每晚 450 元"


# region outbox
class Outbox:
    """收信的一方：认幂等键，同一个键只收一次。"""

    def __init__(self, path: Path, crash: bool) -> None:
        self.path, self.crash = path, crash

    def send(self, text: str, key: str) -> str:
        letters = json.loads(self.path.read_text("utf-8")) if self.path.exists() else {}
        print("    发送" + ("，这个键收过了" if key in letters else ""), flush=True)
        letters.setdefault(key, text)
        self.path.write_text(json.dumps(letters, ensure_ascii=False), "utf-8")
        if self.crash:
            print("    对方收到了，回执还没拿到，进程没了", flush=True)
            os._exit(1)
        return f"收到 {len(letters)} 封"


# endregion outbox


# region play
def play(kind: str, step: str, folder: Path) -> None:
    outbox = Outbox(folder / "outbox.json", crash=step == "批准")
    if kind == "手写":
        path = folder / "notice.json"
        if step == "开始":
            notice = start_notice(path, "住宿", read)
        else:
            notice = resume_notice(path, "approve", outbox.send)
    else:
        graph = build_notice_graph(read, outbox.send, FileSaver(folder / "checkpoints.pickle"))
        if step == "开始":
            notice = start_graph(graph, "notice-1", "住宿")
        else:
            notice = resume_graph(graph, "notice-1", "approve")
    print(f"    回执：{notice['receipt']}")


# endregion play


if __name__ == "__main__":
    if len(sys.argv) > 1:
        play(sys.argv[1], sys.argv[2], Path(sys.argv[3]))
    else:
        for kind in ("手写", "框架"):
            print(kind)
            with tempfile.TemporaryDirectory() as folder:
                for step in ("开始", "批准", "重启后接着做", "再点一次"):
                    print(f"  {step}", flush=True)
                    subprocess.run([sys.executable, __file__, kind, step, folder], check=False)
