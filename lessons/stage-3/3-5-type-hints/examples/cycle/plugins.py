"""插件：只在标注里用到 Hub，运行时不导入它。"""

from typing import TYPE_CHECKING

if TYPE_CHECKING:
    from hub import Hub


class Plugin:
    def __init__(self, name: str) -> None:
        self.name = name

    def setup(self, hub: "Hub") -> None:
        hub.names.append(self.name)
