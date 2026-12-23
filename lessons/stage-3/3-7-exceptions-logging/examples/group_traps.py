# region source
def batch() -> None:
    raise ExceptionGroup("批次失败", [ValueError("A"), OSError("B")])


try:
    batch()
except ValueError:
    print("except ValueError 接住了")
except ExceptionGroup as group:
    print("except ValueError 接不住组，组里有", len(group.exceptions), "个")

try:
    raise ValueError("单独一个")
except* ValueError as wrapped:
    print("except* 也接普通异常，拿到的是", type(wrapped).__name__)

try:
    batch()
except ExceptionGroup as group:
    matched, rest = group.split(ValueError)
    print("匹配的：", matched and matched.exceptions, "剩下的：", rest and rest.exceptions)
# endregion source
