"""__name__ 和 if __name__ == "__main__"。运行：uv run python examples/tool.py"""

# region tool
print(f"tool.py 的顶层代码在执行，__name__ = {__name__!r}")


def main() -> None:
    print("执行 main()")


if __name__ == "__main__":
    main()
# endregion tool
