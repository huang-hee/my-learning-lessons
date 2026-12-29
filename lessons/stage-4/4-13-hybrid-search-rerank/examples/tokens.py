"""同一句话，三种切法各得到哪些词。"""

import use_lesson  # noqa: F401

from retrieval import tokenize

WORDS = {"报销", "住宿", "标准", "住宿标准", "行程", "发票", "交通"}


# region dictionary
def longest_match(text: str, words: set[str]) -> list[str]:
    """从左往右，每次取词典里最长的词，词典里没有就只取一个字。"""
    found, start = [], 0
    while start < len(text):
        longest = max(map(len, words))
        sizes = range(min(longest, len(text) - start), 0, -1)
        size = next((n for n in sizes if text[start : start + n] in words), 1)
        found.append(text[start : start + size])
        start += size
    return found


# endregion dictionary


def show(title: str, words: list[str]) -> None:
    print(f"  {title}：{' / '.join(words)}")


def main() -> None:
    print("第 1 幕 · 这节课的切法")
    for text in ("RECEIPT-03：网约车费用须上传发票。", "单程超过4小时"):
        print(f" {text}")
        show("相邻两字", tokenize(text))
    print("第 2 幕 · 换成词典")
    for text in ("住宿标准", "网约车行程"):
        print(f" {text}")
        show("相邻两字", tokenize(text))
        show("词典最长", longest_match(text, WORDS))
        show("词典里加上「网约车」", longest_match(text, WORDS | {"网约车"}))


if __name__ == "__main__":
    main()
