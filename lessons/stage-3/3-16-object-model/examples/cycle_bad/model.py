import sys

print(f"model 开始执行，已进入缓存：{__name__ in sys.modules}", flush=True)

# region model
from .views import show  # noqa: E402

TITLE = "草稿"


def render() -> str:
    return show()


# endregion model
