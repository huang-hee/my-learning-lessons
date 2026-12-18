# region object
def clean(raw: object) -> str:
    if isinstance(raw, str):
        return raw.strip()
    return "（不是文本）"


print(clean("  note  "))
print(clean(42))
# endregion object
