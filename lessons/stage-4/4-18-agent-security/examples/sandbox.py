"""在单独的进程里跑一段模型写的代码：清空环境变量、换临时目录、限时、限制输出。"""

import os
import subprocess
import sys
from pathlib import Path
from tempfile import TemporaryDirectory

MAX_OUTPUT = 200


# region run
def run_untrusted(code: str, *, seconds: float = 2) -> str:
    # Windows 上启动 Python 需要 SYSTEMROOT，其余变量一律不给
    env = {name: os.environ[name] for name in ("SYSTEMROOT",) if name in os.environ}
    with TemporaryDirectory() as folder:
        output = Path(folder) / "output.txt"
        with output.open("wb") as file:
            try:
                subprocess.run(
                    [sys.executable, "-I", "-c", code],
                    cwd=folder,
                    env=env,
                    stdin=subprocess.DEVNULL,
                    stdout=file,
                    stderr=subprocess.DEVNULL,
                    timeout=seconds,
                )
            except subprocess.TimeoutExpired:
                return "超时，已结束"
        with output.open(encoding="utf-8", errors="replace") as file:
            text = file.read(MAX_OUTPUT + 1)
    return text.strip() if len(text) <= MAX_OUTPUT else f"{text[:10]}……（超过上限，已截断）"


# endregion run


# region tries
TRIES = {
    "读环境变量": "import os; print(os.environ.get('PRACTICE_KEY', '读不到'))",
    "死循环": "while True: pass",
    "大量输出": "print('x' * 100_000)",
    "读别处的文件": f"print(open({str(Path(__file__))!r}, encoding='utf-8').read(5))",
}
# endregion tries


if __name__ == "__main__":
    os.environ["PRACTICE_KEY"] = "练习用的值"
    for name, code in TRIES.items():
        print(f"{name}：{run_untrusted(code)}")
