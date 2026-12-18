"""模块只在第一次 import 时执行。运行：uv run python examples/import_once.py"""

# region import
print("第一次 import noisy")
import noisy  # noqa: E402

print("第二次 import noisy")
import noisy as again  # noqa: E402

noisy.CALLS.append("a")
print("两次拿到的是同一个模块对象：", noisy is again, again.CALLS)
# endregion import
