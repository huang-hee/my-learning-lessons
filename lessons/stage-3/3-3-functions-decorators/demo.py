"""3.3 示例：用 timed、retry 包住一个时好时坏的「模型接口」，看每一层做了什么。

pnpm lesson demo 3.3 运行参考答案；加 --mine 运行 workspace 里自己的代码。
第 ① 幕用真实时钟，其余几幕用假时钟和假的等待：演示里不真等，「等 0.5 秒」只打印出来。
"""

import importlib
import inspect
import os
import sys
import time
import traceback
from collections.abc import Callable
from pathlib import Path
from types import ModuleType

LESSON_DIR = Path(__file__).resolve().parent
TARGET = Path(os.environ.get("LESSON_TARGET") or LESSON_DIR / "solution").resolve()


def load_decorators() -> ModuleType:
    sys.path.insert(0, str(TARGET))
    try:
        return importlib.import_module("decorators")
    finally:
        sys.path.remove(str(TARGET))


class FakeClock:
    """假时钟：sleep 不真等，只把时间往后拨，并打印出来。"""

    def __init__(self) -> None:
        self.now = 0.0

    def __call__(self) -> float:
        return self.now

    def sleep(self, seconds: float) -> None:
        print(f"    sleep({seconds:g})：等 {seconds:g} 秒再试（假时钟往后拨，不真等）")
        self.now += seconds


def flaky_model(clock: FakeClock, failures: int) -> Callable[[str], str]:
    """前 failures 次发送抛出 ConnectionError，之后返回回复；每次发送花 0.2 秒。"""
    sent: list[str] = []

    def send(prompt: str) -> str:
        sent.append(prompt)
        clock.now += 0.2
        if len(sent) <= failures:
            print(f"    第 {len(sent)} 次发送：ConnectionError")
            raise ConnectionError(f"第 {len(sent)} 次连接被重置")
        print(f"    第 {len(sent)} 次发送：成功")
        return f"（对「{prompt}」的回复）"

    return send


def report(name: str, seconds: float) -> None:
    print(f"    report：{name} 用时 {seconds:.2f} 秒")


def scene_timed(decorators: ModuleType) -> None:
    print("\n① timed：给一个要 0.1 秒的函数计时（真实时钟，数字取决于机器）")

    @decorators.timed(report)
    def summarize(text: str) -> str:
        time.sleep(0.1)
        return text[:4]

    print(f"    返回 {summarize('今天的会话记录')!r}")


def scene_retry(decorators: ModuleType) -> None:
    print("\n② retry：前 2 次连接失败，times=3、delays=(0.5, 1.0)")
    clock = FakeClock()
    send = flaky_model(clock, failures=2)
    call = decorators.retry(times=3, on=(ConnectionError,), delays=(0.5, 1.0), sleep=clock.sleep)(
        send
    )
    print(f"    返回 {call('你好')!r}")


def scene_give_up(decorators: ModuleType) -> None:
    print("\n③ 次数用完：一直失败，times=3")
    clock = FakeClock()
    send = flaky_model(clock, failures=99)
    call = decorators.retry(times=3, on=(ConnectionError,), delays=(0.5,), sleep=clock.sleep)(send)
    try:
        call("你好")
        print("    没有抛出异常")
    except ConnectionError as error:
        print(f"    抛给调用方：ConnectionError({error})")
        notes = getattr(error, "__notes__", [])
        print(f"    附注：{notes if notes else '（没有）'}")


def scene_stacked(decorators: ModuleType) -> None:
    print("\n④ 叠加：make_model_caller 里的 call_model，前 2 次连接失败")
    clock = FakeClock()
    call_model = decorators.make_model_caller(
        flaky_model(clock, failures=2), report=report, clock=clock, sleep=clock.sleep
    )
    print(f"    返回 {call_model('你好')!r}")
    print("    期望：只上报 1 次，耗时 2.10 秒（3 次发送各 0.2 秒，加上等待 0.5 秒和 1 秒）")
    print(f"    call_model 的名字和签名：{call_model.__name__}{inspect.signature(call_model)}")


def main() -> None:
    print(f"运行 {TARGET} 里的 decorators.py")
    decorators = load_decorators()
    for scene in (scene_timed, scene_retry, scene_give_up, scene_stacked):
        try:
            scene(decorators)
        except Exception as error:  # 自己的代码出错时，打印原因，接着演示下一幕
            frame = traceback.extract_tb(error.__traceback__)[-1]
            where = f"{Path(frame.filename).name} 第 {frame.lineno} 行"
            print(f"    这一幕出错了：{type(error).__name__}: {error}（{where}）")
    print("\n演示结束。")


if __name__ == "__main__":
    main()
