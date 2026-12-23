"""同一次请求，缓存命中多少差多少钱；没有上报用量时怎么办。"""

import use_solution  # noqa: F401
from metrics import cost_of, token_split
from tracing import Span

# region compare
for title, usage in (
    ("没有用缓存", {"input_tokens": 10_000, "output_tokens": 200}),
    ("写缓存 9000", {"input_tokens": 10_000, "cache_write_tokens": 9_000, "output_tokens": 200}),
    ("读缓存 9000", {"input_tokens": 10_000, "cached_tokens": 9_000, "output_tokens": 200}),
    ("上报了 0", {"input_tokens": 0, "output_tokens": 0}),
    ("没有上报", {}),
):
    step = Span("r", "t", "s", "p", 1, "request", "chat", 0)
    step.set(**usage)
    split = token_split(step)
    print(f"{title}：{'未知' if split is None else f'{cost_of(split):.6f} 元'}")
# endregion compare
