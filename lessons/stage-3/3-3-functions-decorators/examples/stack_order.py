"""叠加的装饰器：写在下面的先套上，写在上面的在最外层、调用时最先执行。

运行：uv run python -m examples.stack_order
"""

from solution.decorators import retry, timed


# region order
def tag(label):
    def decorate(func):
        print(f"  套上 {label}")

        def wrapper(*args, **kwargs):
            print(f"  进入 {label}")
            result = func(*args, **kwargs)
            print(f"  离开 {label}")
            return result

        return wrapper

    return decorate


print("① 定义：")


@tag("上面的")
@tag("下面的")  # 等价于 greet = tag("上面的")(tag("下面的")(greet))
def greet():
    print("  执行 greet")


print("② 调用：")
greet()
# endregion order


# region timed-retry
class FakeClock:
    def __init__(self):
        self.now = 0.0

    def __call__(self):
        return self.now

    def sleep(self, seconds):
        self.now += seconds


def flaky_send(clock):
    calls = []

    def send(prompt):
        calls.append(prompt)
        clock.now += 0.2  # 每次发送 0.2 秒
        if len(calls) <= 2:
            raise ConnectionError("连接被重置")
        return "你好"

    return send


def run(timed_outside):
    clock = FakeClock()
    reports = []
    send = flaky_send(clock)
    by_timed = timed(lambda name, seconds: reports.append(round(seconds, 2)), clock=clock)
    by_retry = retry(times=3, on=(ConnectionError,), delays=(0.5, 1.0), sleep=clock.sleep)
    # 和写成两行 @ 一样：外层(里层(send))
    call_model = by_timed(by_retry(send)) if timed_outside else by_retry(by_timed(send))
    call_model("在吗")
    return reports


for title, timed_outside in (("timed 在外层", True), ("timed 在里层", False)):
    reports = run(timed_outside)
    print(f"③ {title}：上报 {len(reports)} 次，耗时 {reports}")
# endregion timed-retry
