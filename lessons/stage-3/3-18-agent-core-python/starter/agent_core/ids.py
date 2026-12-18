import secrets
from typing import Literal

type IdPrefix = Literal["run", "ses", "msg", "call", "note"]


def new_id(prefix: IdPrefix) -> str:
    """带前缀的随机 id：看到 id 就知道是什么东西，排查日志时很有用。

    token_urlsafe 用 base64url 编码，只含字母、数字、`-`、`_`，符合规格对 id 字符的要求。
    """
    return f"{prefix}_{secrets.token_urlsafe(12)}"
