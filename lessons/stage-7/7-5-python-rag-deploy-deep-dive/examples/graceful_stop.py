"""给自己起的子进程发 SIGTERM，看它按什么顺序退出。Windows 没有等价的信号，跑不了这个例子。"""

import asyncio
import signal
import subprocess
import sys


# region worker
async def worker() -> None:
    stopping = asyncio.Event()
    asyncio.get_running_loop().add_signal_handler(signal.SIGTERM, stopping.set)
    log = lambda text: print(text, flush=True)  # noqa: E731

    async def stream() -> None:
        for number in range(1, 100):
            if stopping.is_set():
                log("流：补一条「服务正在重启，请重连」，然后结束")
                return
            log(f"流：第 {number} 片")
            await asyncio.sleep(0.1)

    async def jobs() -> None:
        while not stopping.is_set():
            log("作业：领到一件")
            await asyncio.sleep(0.25)  # 写索引
            log("作业：写完了，确认")
        log("作业：不再领新的")

    log("就绪")
    async with asyncio.timeout(5):  # 比平台给的宽限期短，留时间关连接
        await asyncio.gather(stream(), jobs())
    log("都收尾了，退出")


# endregion worker


def main() -> None:
    command = [sys.executable, __file__, "worker"]
    with subprocess.Popen(command, stdout=subprocess.PIPE, text=True, encoding="utf-8") as child:
        assert child.stdout is not None
        for line in child.stdout:
            print(line, end="")
            if line.startswith("流：第 2 片"):
                print("--- 发 SIGTERM ---")
                child.send_signal(signal.SIGTERM)
    print("退出码", child.returncode)


if __name__ == "__main__":
    if sys.platform == "win32":
        print("Windows 上没有 SIGTERM 处理函数，这个例子跑不了")
    elif "worker" in sys.argv:
        asyncio.run(worker())
    else:
        main()
