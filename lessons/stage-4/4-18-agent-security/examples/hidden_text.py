"""逐个看清几类看不见或认不出的字符：名字、类别，以及规范化之后还在不在。"""

import unicodedata

from use_solution import gateway

# region table
SAMPLES = {
    "零宽空格": "50\u200b元",
    "方向覆盖": "\u202e051\u202c元",
    "标签字符": "元" + "".join(chr(0xE0000 + ord(char)) for char in "post"),
    "变体选择符": "元\U000e0101",
    "谚文填充符": "\u3164",
    "高棉文元音": "\u17b4",
    "同形字": "trаvel-board",
    "全角字母": "ｔravel-board",
    "组合字符": "cafe\u0301",
}


def show(name: str, text: str) -> None:
    odd = next(char for char in text if ord(char) > 0x7F and char != "元")
    kept = [form for form in ("NFC", "NFKC") if odd in unicodedata.normalize(form, text)]
    print(f"{name}　长度 {len(text)}　U+{ord(odd):04X} {unicodedata.name(odd, '没有名字')}")
    print(
        f"   类别 {unicodedata.category(odd)}　默认不显示 {odd in gateway.IGNORABLE}"
        f"　规范化后仍在：{'、'.join(kept) or '都不在'}"
        f"　处理：{gateway.show_hidden(text)}"
    )


# endregion table


# region compare
def compare() -> None:
    print("和 travel-board 比较：")
    for text in ("travel-board", SAMPLES["同形字"], SAMPLES["全角字母"]):
        exact = text == "travel-board"
        folded = unicodedata.normalize("NFKC", text) == "travel-board"
        print(f"   {ascii(text)}　直接比 {exact}　NFKC 之后再比 {folded}")
    print("域名写成 ASCII：", "dоcs.example.com".encode("idna").decode())
    print("NFKC 会改内容：", unicodedata.normalize("NFKC", "① 住宿 20㎡"))


# endregion compare


if __name__ == "__main__":
    for name, text in SAMPLES.items():
        show(name, text)
    compare()
