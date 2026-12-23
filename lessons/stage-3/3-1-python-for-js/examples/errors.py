"""try / except / else / finally。运行：uv run python examples/errors.py"""


# region errors
def read_limit(config: dict[str, str]) -> int:
    try:
        limit = int(config["limit"])
    except KeyError:
        print("  except KeyError：没写 limit，用默认值")
        limit = 10
    except (TypeError, ValueError) as error:  # 几种一起接，写成元组
        print("  except ValueError：", error)
        raise RuntimeError("limit 要写整数") from error
    else:
        print("  else：没有出错")
    finally:
        print("  finally：不管怎样都执行")
    return limit


for config in ({"limit": "5"}, {}, {"limit": "五"}):
    print("read_limit(", config, ")", sep="")
    try:
        print("  返回", read_limit(config))
    except RuntimeError as error:
        print("  外面接到 RuntimeError：", error)
# endregion errors
