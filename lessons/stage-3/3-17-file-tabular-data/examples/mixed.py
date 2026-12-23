BEIJING = "北京仓库发货"
SHANGHAI = "上海仓库退货"


# region mixed
def attempt(data: bytes, encoding: str) -> str:
    try:
        return data.decode(encoding)
    except UnicodeDecodeError as error:
        return f"解码失败，{error.reason}"


mixed = f"{BEIJING}\n".encode() + SHANGHAI.encode("gb18030")
cut = BEIJING.encode()[:-2]
for title, data in (("两种编码拼在一起", mixed), ("末尾少了两个字节", cut)):
    for encoding in ("utf-8", "gb18030"):
        print(title, encoding, "→", repr(attempt(data, encoding)))
# endregion mixed
