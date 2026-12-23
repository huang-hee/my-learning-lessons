"""里外两层都重试，次数会相乘。不联网。"""

# region multiply
sent = 0


def server() -> str:
    global sent
    sent += 1
    raise ConnectionError("连不上")


def sdk(max_retries: int) -> str:
    """代替官方 SDK：连不上时自己重试 max_retries 次。"""
    for attempt in range(max_retries + 1):
        try:
            return server()
        except ConnectionError:
            if attempt == max_retries:
                raise
    raise AssertionError("不会执行到这里")


def agent(retries: int, max_retries: int) -> None:
    for _ in range(retries + 1):
        try:
            sdk(max_retries)
        except ConnectionError:
            continue


# endregion multiply


if __name__ == "__main__":
    for inner in (2, 0):
        sent = 0
        agent(retries=2, max_retries=inner)
        print(f"循环重试 2 次，SDK 重试 {inner} 次：账本 3 行，实际发出 {sent} 次请求")
