"""哪些错误值得重试，每次等多久。不联网，也不真的等。"""

import random

import use_solution  # noqa: F401
from agent import retry_delay
from chat import translate
from state import Limits

LIMITS = Limits(retries=3)
# Anthropic 的写法：type 和请求太快时一样，区别在 details 里
SPEND_CAP = (
    b'{"error":{"type":"rate_limit_error","details":{"error_code":"enforced_spend_limit_reached"}}}'
)

if __name__ == "__main__":
    random.seed(1)
    # region samples
    samples: list[tuple[str, int, dict[str, str], bytes]] = [
        ("请求写错了", 400, {}, b""),
        ("密钥不对", 401, {}, b""),
        ("限流", 429, {}, b'{"error":{"type":"rate_limit_error"}}'),
        ("限流，说了等 4 秒", 429, {"retry-after": "4"}, b""),
        ("额度用完", 429, {}, b'{"error":{"type":"insufficient_quota"}}'),
        ("月度上限到了", 429, {}, SPEND_CAP),
        ("服务端出错", 503, {}, b""),
    ]
    for title, status, headers, body in samples:
        error = translate(status, headers, body)
        waits = [retry_delay(error, used, LIMITS, remaining=60) for used in range(4)]
        shown = "、".join("不重试" if wait is None else f"{wait:.2f} 秒" for wait in waits)
        print(f"{title}（{status}，{error.code}）：{shown}")
    # endregion samples
