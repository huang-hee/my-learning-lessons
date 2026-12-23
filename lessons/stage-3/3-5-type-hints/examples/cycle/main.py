"""hub 和 plugins 互相用到对方的类型，运行时只有一个方向的导入。"""

# region source
from typing import get_type_hints

from hub import Hub
from plugins import Plugin

hub = Hub()
hub.install(Plugin("搜索"))
print(hub.names)
try:
    get_type_hints(Plugin.setup)
except NameError as error:
    print("读取标注失败：", error)
# endregion source
