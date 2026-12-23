"""几个资源一起用时的清理顺序，以及清理代码自己出错会怎样。

运行：uv run python -m examples.cleanup_order
"""

import os
import tempfile
from contextlib import contextmanager
from pathlib import Path


# region order
@contextmanager
def resource(name, *, broken=False):
    print(f"  打开 {name}")
    try:
        yield name
    finally:
        print(f"  关闭 {name}")
        if broken:
            raise OSError(f"{name} 关不上")


print("① 两个资源写在同一个 with 里")
try:
    with resource("数据库"), resource("文件"):
        raise ValueError("查询失败")
except ValueError as error:
    print(f"  外面接到 {error!r}")
# endregion order

# region masked
print("② 关闭时又出错")
try:
    with resource("数据库"), resource("文件", broken=True):
        raise ValueError("查询失败")
except Exception as error:
    print(f"  外面接到 {error!r}，原来的异常在 __context__ 里：{error.__context__!r}")
# endregion masked


# region interrupted
def replace_then_interrupt(unlink):
    """替换刚完成就按下 Ctrl+C：临时文件已经改名，清理时它不存在了。"""
    with tempfile.TemporaryDirectory() as directory:
        target = Path(directory, "summary.json")
        temp = Path(directory, "summary.json.tmp")
        temp.write_text("新内容", encoding="utf-8")
        try:
            os.replace(temp, target)
            raise KeyboardInterrupt  # 代替真的按键，落在 replace 之后、离开 try 之前
        except BaseException:
            unlink(temp)
            raise


print("③ 清理时要删的文件已经不在了")
for name, unlink in (
    ("os.unlink(temp)", os.unlink),
    ("temp.unlink(missing_ok=True)", lambda temp: temp.unlink(missing_ok=True)),
):
    try:
        replace_then_interrupt(unlink)
    except BaseException as error:
        print(f"  {name}：外面接到 {type(error).__name__}")
# endregion interrupted
