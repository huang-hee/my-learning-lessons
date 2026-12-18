import pickle
from collections.abc import Callable
from pathlib import Path


# region experiment
def double(value: int) -> int:
    return value * 2


def describe(action: Callable[[], bytes]) -> str:
    try:
        action()
    except (TypeError, pickle.PicklingError) as error:
        return type(error).__name__
    return "成功"


def main() -> None:
    print("第 1 幕：顶层函数和整数参数", describe(lambda: pickle.dumps((double, 2))))
    print("第 2 幕：lambda", describe(lambda: pickle.dumps(lambda value: value * 2)))
    with Path(__file__).open(encoding="utf-8") as file:
        print("第 3 幕：已打开的文件", describe(lambda: pickle.dumps(file)))


if __name__ == "__main__":
    main()


# endregion experiment
