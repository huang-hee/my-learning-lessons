# region source
import logging
import sys
import warnings


def old_search(query: str) -> str:
    warnings.warn("old_search 已弃用，改用 search", DeprecationWarning, stacklevel=2)
    return f"结果：{query}"


if __name__ == "__main__":
    logging.basicConfig(stream=sys.stdout, format="%(levelname)s %(name)s | %(message)s")
    logging.captureWarnings(True)
    print(old_search("天气"))
    print(old_search("新闻"))
# endregion source
