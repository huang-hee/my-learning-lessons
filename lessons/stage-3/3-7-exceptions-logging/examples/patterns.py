# region eafp
def read_mode(settings: dict[str, str]) -> str:
    try:
        mode = settings["mode"]
    except KeyError:
        return "default"
    else:
        print("读到了配置")
        return mode
    finally:
        print("结束读取")


print(read_mode({"mode": "fast"}))
print(read_mode({}))
# endregion eafp


# region swallow
def bad_cleanup() -> str:
    try:
        raise ValueError("解析失败")
    finally:
        return "ok"  # noqa: B012


print("调用方收到：", bad_cleanup())
# endregion swallow
